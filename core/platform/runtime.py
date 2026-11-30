"""Application-owned services shared by HTTP, CLI and background execution."""
from copy import deepcopy
import os

from .access import Access, Principal
from .home_assistant import HomeAssistantClient, DeviceUnavailable
from .tasks import SkillService
from .store import ConflictError


class SimulatedHouse:
    """Explicit persistent simulation, never reported as a physical device."""
    initial = [
        {'id': 'light.desk', 'name': '书桌灯', 'room': '书房', 'type': 'light', 'state': {'status': '关', 'brightness': 50}},
        {'id': 'light.bed', 'name': '床头灯', 'room': '卧室', 'type': 'light', 'state': {'status': '关', 'brightness': 20}},
        {'id': 'climate.living', 'name': '客厅空调', 'room': '客厅', 'type': 'climate', 'state': {'status': '关', 'temperature': 26}},
        {'id': 'cover.living', 'name': '客厅窗帘', 'room': '客厅', 'type': 'cover', 'state': {'status': '关', 'current_position': 0}},
    ]

    def __init__(self, store, scope):
        self.store, self.scope = store, scope

    def devices(self):
        stored = {d['id']: d['value'] for d in self.store.list(self.scope, 'simulated-devices')}
        combined = {d['id']: deepcopy(d) for d in self.initial}
        combined.update(stored)
        return [{**d, 'available': True, 'provider': 'simulated'} for d in combined.values()]

    def read(self, device):
        for row in self.devices():
            if row['id'] == device:
                return row
        raise LookupError('device not found')

    def apply(self, device, desired):
        row = self.read(device)
        updates = dict(desired)
        if 'position' in updates:
            updates['current_position'] = updates.pop('position')
        value = {**row, 'state': {**row['state'], **updates}}
        previous = self.store.get(self.scope, 'simulated-devices', device)
        self.store.put(self.scope, 'simulated-devices', device, value, previous['revision'] if previous else 0)
        return {'status': 'succeeded', 'provider': 'simulated', 'device': device, 'expected': desired, 'observed': self.read(device)}


class Runtime:
    def __init__(self, store, backend=None, mode='simulated'):
        from core.evolution import Evolution
        from core.household import HouseholdService
        from core.intelligence import IntelligenceService
        self.store, self.mode = store, mode
        self.access = Access(store)
        self._backend = backend
        if mode not in ('real', 'simulated'):
            raise ValueError('mode must be real or simulated')
        identity = {'mode': mode}
        if mode == 'real':
            identity.update(gateway=os.getenv('HOME_ASSISTANT_URL', '').rstrip('/'),
                            household=os.getenv('HOMEMIND_HOUSEHOLD', 'local'))
        binding = store.get('installation', 'runtime', 'backend')
        if binding is None:
            try:
                binding = store.put('installation', 'runtime', 'backend', identity, 0)
            except ConflictError:
                binding = store.get('installation', 'runtime', 'backend')
        if binding['value'] != identity:
            raise ValueError('backend identity differs from this database; select a separate --store for this installation')
        self.evolution = Evolution(store)
        self.household = HouseholdService(store)
        self.intelligence = IntelligenceService(store)
        from .automation import Automation
        self.automation = Automation(self)
        from .chat_model import ChatModel
        self.chat_model = ChatModel(store)

    def local_principal(self):
        household = os.getenv('HOMEMIND_HOUSEHOLD', 'local')
        doc = self.store.get('auth/' + household, 'members', 'owner')
        if doc is None:
            return self.access.issue(household, 'owner', 'owner', ['*'])['principal']
        return self.access.require(Principal(household, 'owner', 'owner', ('*',)))

    def backend(self, principal):
        if self._backend is not None:
            return self._backend
        if self.mode == 'simulated':
            return SimulatedHouse(self.store, principal.shared_scope)
        url, token = os.getenv('HOME_ASSISTANT_URL'), os.getenv('HOME_ASSISTANT_TOKEN')
        if not url or not token:
            raise DeviceUnavailable('configure HOME_ASSISTANT_URL and HOME_ASSISTANT_TOKEN for real devices')
        # A physical installation belongs to one explicitly configured household.
        if principal.household != os.getenv('HOMEMIND_HOUSEHOLD', 'local'):
            raise DeviceUnavailable('no physical gateway configured for this household')
        return HomeAssistantClient(url, token)

    def skills(self, principal):
        return SkillService(self.store, self.access, self.backend(principal))

    def devices(self, principal):
        principal = self.access.require(principal)
        devices = [d for d in self.backend(principal).devices()
                   if '*' in principal.devices or d['id'] in principal.devices]
        layout = self.store.get(principal.shared_scope, 'layout', 'floorplan')
        if layout:
            names = {r['id']: r['name'] for r in layout['value']['rooms']}
            for device in devices:
                binding = layout['value']['devices'].get(device['id'])
                if binding:
                    device.update(room=names[binding['room']], room_id=binding['room'],
                                  map_position={'x': binding['x'], 'y': binding['y']})
        return devices

    def run_task(self, principal, task_id, revision):
        service = self.skills(principal)
        task = service._task(principal, task_id, revision)
        for _ in range(32):
            if task['value']['status'] not in ('ready', 'running'):
                break
            task = service.advance(principal, task_id, task['revision'])
        return task

    def reminder(self, principal, data):
        engine = data.get('engine', 'bandit')
        context, actions = data.get('context', {}), data.get('actions', [])
        if engine == 'bandit':
            return self.evolution.recommend(principal.scope, principal.member, context, actions)
        if engine not in ('code', 'prompt'):
            raise ValueError('unknown reminder engine')
        kind = 'reminder-code' if engine == 'code' else 'reminder-prompt'
        choice = self.evolution.choose_candidate(principal.scope, kind, context, actions)
        return self.evolution.reminders.record_choice(principal.scope, principal.member, context, actions,
                                                      choice['action'], choice['candidate_id'], engine)

    def configured_providers(self):
        values = {name: bool(os.getenv(variable)) for name, variable in {
            'laya': 'HOMEMIND_LAYA_MODEL', 'jev': 'TYPESAFE_API_KEY', 'audio': 'HOMEMIND_CLAP_MODEL',
            'vision': 'HOMEMIND_QWEN_MODEL', 'speech': 'HOMEMIND_SHERPA_CONFIG',
            'home_assistant': 'HOME_ASSISTANT_URL'}.items()}
        values['home_assistant'] = values['home_assistant'] and bool(os.getenv('HOME_ASSISTANT_TOKEN'))
        values['jev'] = values['jev'] and bool(os.getenv('HOMEMIND_JEV_COST_CEILING_USD'))
        values['chat_model'] = self.chat_model.configured
        return values
