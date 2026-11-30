"""Learned skills and durable steps (A2AB-01/06/08/10/11, v1.0)."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import re
import uuid

from .home_assistant import HomeAssistantClient
from .store import ConflictError


def _now():
    return datetime.now(timezone.utc)


def _substitute(value, parameters):
    if isinstance(value, dict):
        return {k: _substitute(v, parameters) for k, v in value.items()}
    if isinstance(value, list):
        return [_substitute(v, parameters) for v in value]
    if isinstance(value, str) and value.startswith('${') and value.endswith('}'):
        name = value[2:-1]
        if name not in parameters:
            raise ValueError('missing skill parameter: ' + name)
        return deepcopy(parameters[name])
    return value


class SkillService:
    def __init__(self, store, access, backend, clock=None):
        self.store, self.access, self.backend = store, access, backend
        self.clock = clock or _now

    @staticmethod
    def _id(value):
        if not isinstance(value, str) or not re.fullmatch(r'[\w.-]{1,100}', value):
            raise ValueError('identifier must contain 1–100 letters, numbers, dots, underscores or hyphens')
        return value

    def _expand(self, principal, skill, chain=(), overrides=None):
        if skill['id'] in chain or len(chain) >= 8:
            raise ValueError('skill composition cycle or depth limit exceeded')
        steps = skill.get('steps')
        if not isinstance(steps, list) or not 1 <= len(steps) <= 32:
            raise ValueError('a skill needs 1–32 steps')
        result = []
        for step in steps:
            if not isinstance(step, dict):
                raise ValueError('each skill step must be an object')
            if 'skill' in step:
                key = self._id(step['skill'])
                child = (overrides or {}).get(key)
                if child is None:
                    doc = self.store.get(principal.scope, 'skills', key)
                    if doc is None:
                        raise ValueError('referenced skill does not exist: ' + key)
                    child = doc['value']
                expanded = self._expand(principal, child, (*chain, skill['id']), overrides)
                values = {**child.get('parameters', {}), **step.get('parameters', {})}
                result.extend(_substitute(expanded, values))
            else:
                device, desired = step.get('device'), step.get('desired')
                if not isinstance(device, str) or not isinstance(desired, dict) or not desired:
                    raise ValueError('each device step requires a device and desired state')
                self.access.require(principal, device, write=True)
                result.append(deepcopy(step))
            if len(result) > 32:
                raise ValueError('composed skill exceeds 32 device effects')
        return result

    def teach(self, principal, payload):
        self.access.require(principal, write=True)
        key = self._id(payload.get('id') or uuid.uuid4().hex)
        skill = {'id': key, 'name': str(payload.get('name', key))[:200],
                 'parameters': deepcopy(payload.get('parameters', {})),
                 'steps': deepcopy(payload.get('steps')), 'source': payload.get('source', 'member-demonstration')}
        if not isinstance(skill['parameters'], dict):
            raise ValueError('parameters must be an object')
        skill['expanded_steps'] = self._expand(principal, skill, overrides={key: skill})
        doc = self.store.put(principal.scope, 'skills', key, skill, payload.get('expected_revision', 0))
        self.store.append_event(principal.scope, 'skill.learned', {'skill': key, 'name': skill['name'], 'revision': doc['revision']})
        return doc

    def teach_from_events(self, principal, name, event_ids, skill_id=None):
        self.access.require(principal, write=True)
        requested = set(event_ids)
        events = []
        cursor = 0
        while requested:
            batch = self.store.events(principal.scope, cursor, 1000)
            if not batch:
                break
            for event in batch:
                if event['id'] in requested and event['kind'] == 'device.completed':
                    events.append(event)
                    requested.remove(event['id'])
            cursor = batch[-1]['id']
        if requested or not events:
            raise ValueError('demonstration must reference completed effects in your own timeline')
        return self.teach(principal, {'id': skill_id or uuid.uuid4().hex, 'name': name,
                        'source': {'event_ids': event_ids},
                        'steps': [{'device': e['payload']['device'], 'desired': e['payload']['desired']} for e in events]})

    def start(self, principal, skill_id, parameters=None, request_id=None, expected_revision=None):
        self.access.require(principal, write=True)
        skill = self.store.get(principal.scope, 'skills', self._id(skill_id))
        if skill is None:
            raise LookupError('skill not found')
        if expected_revision != skill['revision']:
            raise ConflictError('review the current skill revision before starting')
        supplied = parameters or {}
        if not isinstance(supplied, dict):
            raise ValueError('parameters must be an object')
        values = {**skill['value'].get('parameters', {}), **supplied}
        snapshot = skill['value'].get('expanded_steps')
        steps = _substitute(snapshot if snapshot is not None else self._expand(principal, skill['value']), values)
        for step in steps:
            self._validate_step(principal, step['device'], step['desired'])
        key = self._id(request_id or uuid.uuid4().hex)
        identity = {'skill': skill_id, 'skill_revision': skill['revision'], 'parameters': values, 'steps': steps}
        prior = self.store.get(principal.scope, 'tasks', key)
        if prior:
            if prior['value']['definition'] != identity:
                raise ConflictError('request identifier already belongs to a different task')
            return prior
        task = {'definition': identity, 'status': 'ready', 'next_step': 0, 'receipts': [],
                'expires_at': (self.clock() + timedelta(hours=24)).isoformat(), 'lease_until': None,
                'execution_prefix': uuid.uuid4().hex}
        return self.store.put(principal.scope, 'tasks', key, task, 0)

    def _validate_step(self, principal, device, desired):
        self.access.require(principal, device, write=True)
        HomeAssistantClient.entity_id(device)
        # Building service operations validates all fields without sending a request.
        validator = HomeAssistantClient('http://127.0.0.1', '')
        try:
            validator.commands(device, desired)
        finally:
            validator.session.close()

    def _task(self, principal, task_id, revision):
        self.access.require(principal, write=True)
        task = self.store.get(principal.scope, 'tasks', self._id(task_id))
        if task is None:
            raise LookupError('task not found')
        if task['revision'] != revision:
            raise ConflictError('task changed; reload it before continuing')
        return task

    def advance(self, principal, task_id, expected_revision):
        task = self._task(principal, task_id, expected_revision)
        data = task['value']
        if data['status'] not in ('ready', 'running'):
            raise ConflictError('task is not ready to execute')
        if datetime.fromisoformat(data['expires_at']) <= self.clock():
            return self.store.put(principal.scope, 'tasks', task_id, {**data, 'status': 'expired'}, task['revision'])
        if data['status'] == 'running' and data['lease_until'] and datetime.fromisoformat(data['lease_until']) > self.clock():
            raise ConflictError('another executor holds this task lease')
        step = data['definition']['steps'][data['next_step']]
        self._validate_step(principal, step['device'], step['desired'])
        for entity, expected in step.get('requires', {}).items():
            self.access.require(principal, entity)
            state = self.backend.read(entity)['state']
            if any(state.get(k) != v for k, v in expected.items()):
                return self.store.put(principal.scope, 'tasks', task_id,
                                      {**data, 'status': 'paused', 'reason': 'precondition_changed'}, task['revision'])
        claim_id = uuid.uuid4().hex
        claimed = self.store.put(principal.scope, 'tasks', task_id,
                                 {**data, 'status': 'running', 'claim_id': claim_id,
                                  'lease_until': (self.clock() + timedelta(seconds=60)).isoformat()},
                                 task['revision'])
        effect_key = f'{data.get("execution_prefix", task_id)}.{data["next_step"]}'
        receipt = self.execute(principal, effect_key, step['device'], step['desired'])
        current = self.store.get(principal.scope, 'tasks', task_id)
        if current['value'].get('claim_id') != claim_id or current['value']['next_step'] != data['next_step']:
            return current
        finished = deepcopy(current['value'])
        finished['lease_until'] = None
        finished['receipts'].append(receipt)
        if receipt['status'] == 'succeeded':
            finished['next_step'] += 1
            if finished['status'] == 'running':
                finished['status'] = 'succeeded' if finished['next_step'] == len(finished['definition']['steps']) else 'ready'
        elif finished['status'] == 'running':
            finished['status'] = 'paused'
            finished['reason'] = receipt['status']
        result = self.store.put(principal.scope, 'tasks', task_id, finished, current['revision'])
        self.store.append_event(principal.scope, 'task.progress', {'task': task_id, 'status': finished['status'],
                                'completed_steps': finished['next_step'], 'claim_revision': claimed['revision']})
        return result

    def transition(self, principal, task_id, action, expected_revision):
        task = self._task(principal, task_id, expected_revision)
        data = task['value']
        transitions = {'pause': ({'ready', 'running'}, 'paused'),
                       'resume': ({'paused'}, 'ready'), 'cancel': ({'ready', 'paused', 'running'}, 'cancelled')}
        if action not in transitions or data['status'] not in transitions[action][0]:
            raise ConflictError('task transition is not available')
        if action == 'resume' and data.get('lease_until') and datetime.fromisoformat(data['lease_until']) > self.clock():
            raise ConflictError('wait for the in-flight step to settle before resuming')
        result = self.store.put(principal.scope, 'tasks', task_id,
                                {**data, 'status': transitions[action][1]}, task['revision'])
        self.store.append_event(principal.scope, 'task.' + action, {'task': task_id, 'revision': result['revision']})
        return result

    def execute(self, principal, request_id, device, desired):
        self._validate_step(principal, device, desired)
        key = self._id(request_id)
        identity = {'device': device, 'desired': desired}
        prior = self.store.get(principal.scope, 'executions', key)
        if prior:
            if prior['value']['command'] != identity:
                raise ConflictError('request identifier already used for a different action')
            if prior['value']['status'] == 'succeeded':
                return prior['value']['receipt']
            lease = prior['value'].get('lease_until')
            if prior['value']['status'] == 'pending' and lease and datetime.fromisoformat(lease) > self.clock():
                raise ConflictError('this action is still in flight; retry after its lease settles')
            observed = self.backend.read(device)
            complete = HomeAssistantClient.matches(observed, desired)
            receipt = {'status': 'succeeded' if complete else 'unconfirmed', 'device': device,
                       'observed': observed, 'reconciled': True}
            kind = 'device.completed' if complete else 'device.failed'
            self.store.put(principal.scope, 'executions', key,
                           {**prior['value'], 'status': receipt['status'], 'receipt': receipt}, prior['revision'],
                           event=(kind, {'request_id': key, **identity, 'receipt': receipt}))
            return receipt
        pending = self.store.put(principal.scope, 'executions', key,
                                 {'command': identity, 'status': 'pending',
                                  'lease_until': (self.clock() + timedelta(seconds=60)).isoformat()}, 0)
        try:
            self.access.require(principal, device, write=True)
            receipt = self.backend.apply(device, desired)
            if not isinstance(receipt, dict) or receipt.get('status') not in ('succeeded', 'unconfirmed', 'failed'):
                raise ValueError('device backend returned an invalid receipt')
        except Exception as exc:
            receipt = {'status': 'failed', 'device': device, 'error': str(exc)}
        try:
            self.store.put(principal.scope, 'executions', key,
                           {'command': identity, 'status': receipt['status'], 'receipt': receipt}, pending['revision'],
                           event=('device.completed' if receipt['status'] == 'succeeded' else 'device.failed',
                                  {'request_id': key, **identity, 'receipt': receipt}))
        except ConflictError:
            current = self.store.get(principal.scope, 'executions', key)
            if current['value'].get('receipt'):
                return current['value']['receipt']
            raise
        return receipt
