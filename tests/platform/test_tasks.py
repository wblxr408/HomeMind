from datetime import datetime, timezone

import pytest

from core.platform.access import Access, AccessDenied, Principal
from core.platform.store import Store, ConflictError
from core.platform.tasks import SkillService


class House:
    def __init__(self):
        self.states = {'light.desk': {'status': '关'}, 'light.bed': {'status': '关'}}
        self.effects = []

    def read(self, device):
        return {'id': device, 'state': dict(self.states[device]), 'available': True}

    def apply(self, device, desired):
        self.states[device].update(desired)
        self.effects.append((device, dict(desired)))
        return {'device': device, 'status': 'succeeded', 'observed': self.read(device), 'provider': 'test-house'}


@pytest.fixture
def runtime(tmp_path):
    store = Store(tmp_path / 'home.sqlite3')
    access = Access(store)
    owner = access.issue('home', 'alice', 'owner', ['*'])
    house = House()
    tasks = SkillService(store, access, house, clock=lambda: datetime(2026, 11, 30, tzinfo=timezone.utc))
    return store, access, owner['principal'], house, tasks


def test_revoked_member_cannot_execute_even_with_old_principal(runtime):
    _, access, owner, house, tasks = runtime
    access.revoke(owner)
    with pytest.raises(AccessDenied):
        tasks.execute(owner, 'turn-on', 'light.desk', {'status': '开'})
    assert house.effects == []


def test_device_capabilities_reject_ungranted_target(runtime):
    _, access, _, house, tasks = runtime
    guest = access.issue('home', 'bob', 'member', ['light.bed'])['principal']
    with pytest.raises(AccessDenied):
        tasks.execute(guest, 'turn-on', 'light.desk', {'status': '开'})
    assert house.states['light.desk']['status'] == '关'


def test_retries_produce_one_effect_and_changed_payload_is_rejected(runtime):
    _, _, owner, house, tasks = runtime
    first = tasks.execute(owner, 'request-1', 'light.desk', {'status': '开'})
    again = tasks.execute(owner, 'request-1', 'light.desk', {'status': '开'})
    assert first.get('status') == again.get('status') == 'succeeded'
    assert len(house.effects) == 1
    with pytest.raises(ConflictError):
        tasks.execute(owner, 'request-1', 'light.bed', {'status': '开'})


def test_parameterized_skill_runs_steps_with_cancel_and_resume(runtime):
    store, access, owner, house, tasks = runtime
    skill = tasks.teach(owner, {'id': 'bedtime', 'name': '睡前准备', 'parameters': {'level': 20},
                              'steps': [{'device': 'light.desk', 'desired': {'status': '关'}},
                                        {'device': 'light.bed', 'desired': {'status': '开', 'brightness': '${level}'}}]})
    assert skill.get('revision') == 1, 'teaching a demonstration must create a reusable skill'
    task = tasks.start(owner, 'bedtime', {'level': 35}, 'bedtime-1', skill['revision'])
    task = tasks.advance(owner, task['id'], task['revision'])
    task = tasks.transition(owner, task['id'], 'pause', task['revision'])
    with pytest.raises(ConflictError):
        tasks.advance(owner, task['id'], task['revision'])
    task = SkillService(store, access, house).transition(owner, task['id'], 'resume', task['revision'])
    task = tasks.advance(owner, task['id'], task['revision'])
    assert task['value']['status'] == 'succeeded'
    assert house.states['light.bed']['brightness'] == 35


def test_other_member_cannot_resume_or_view_owner_task(runtime):
    _, access, owner, _, tasks = runtime
    skill = tasks.teach(owner, {'id': 'one', 'name': 'one', 'steps': [{'device': 'light.desk', 'desired': {'status': '开'}}]})
    assert skill.get('revision') == 1
    task = tasks.start(owner, 'one', request_id='one', expected_revision=skill['revision'])
    bob = access.issue('home', 'bob', 'member', ['*'])['principal']
    with pytest.raises(LookupError):
        tasks.advance(bob, task['id'], task['revision'])


def test_stale_skill_revision_cannot_authorize_revised_target(runtime):
    _, _, owner, house, tasks = runtime
    first = tasks.teach(owner, {'id': 'one', 'name': 'one', 'steps': [{'device': 'light.desk', 'desired': {'status': '开'}}]})
    assert first.get('revision') == 1
    tasks.teach(owner, {'id': 'one', 'name': 'one', 'expected_revision': 1,
                        'steps': [{'device': 'light.bed', 'desired': {'status': '开'}}]})
    with pytest.raises(ConflictError):
        tasks.start(owner, 'one', request_id='one', expected_revision=1)
    assert house.effects == []


def test_composition_cycles_are_rejected(runtime):
    _, _, owner, _, tasks = runtime
    with pytest.raises(ValueError):
        tasks.teach(owner, {'id': 'cycle', 'name': 'loop', 'steps': [{'skill': 'cycle'}]})


def test_token_authentication_and_revocation(runtime):
    _, access, _, _, _ = runtime
    issued = access.issue('home', 'carol', 'viewer')
    principal = access.authenticate(issued['token'])
    assert principal is not None and principal.member == 'carol'
    assert access.authenticate(issued['token'] + 'wrong') is None
    access.revoke(principal)
    assert access.authenticate(issued['token']) is None


def test_overlapping_retries_do_not_steal_the_receipt_or_duplicate_effect(runtime):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    _, _, owner, house, tasks = runtime
    entered, release = Event(), Event()
    original = house.apply
    def delayed(device, desired):
        entered.set()
        assert release.wait(5)
        return original(device, desired)
    house.apply = delayed
    with ThreadPoolExecutor(max_workers=1) as pool:
        first = pool.submit(tasks.execute, owner, 'overlap', 'light.desk', {'status': '开'})
        assert entered.wait(5)
        try:
            with pytest.raises(ConflictError):
                tasks.execute(owner, 'overlap', 'light.desk', {'status': '开'})
        finally:
            release.set()
        assert first.result()['status'] == 'succeeded'
    assert tasks.execute(owner, 'overlap', 'light.desk', {'status': '开'})['status'] == 'succeeded'
    assert len(house.effects) == 1


def test_cancel_during_inflight_step_preserves_effect_and_stops_next_step(runtime):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    store, _, owner, house, tasks = runtime
    entered, release = Event(), Event()
    original = house.apply
    def delayed(device, desired):
        entered.set()
        assert release.wait(5)
        return original(device, desired)
    house.apply = delayed
    skill = tasks.teach(owner, {'id': 'two', 'steps': [
        {'device': 'light.desk', 'desired': {'status': '开'}},
        {'device': 'light.bed', 'desired': {'status': '开'}}]})
    task = tasks.start(owner, 'two', request_id='cancel-running', expected_revision=skill['revision'])
    with ThreadPoolExecutor(max_workers=1) as pool:
        first = pool.submit(tasks.advance, owner, task['id'], task['revision'])
        assert entered.wait(5)
        claimed = store.get(owner.scope, 'tasks', task['id'])
        tasks.transition(owner, task['id'], 'cancel', claimed['revision'])
        release.set()
        settled = first.result()
    assert settled['value']['status'] == 'cancelled'
    assert settled['value']['next_step'] == 1
    with pytest.raises(ConflictError):
        tasks.advance(owner, task['id'], settled['revision'])
    assert house.states['light.bed']['status'] == '关'


def test_parent_revision_binds_reviewed_child_actions(runtime):
    _, _, owner, house, tasks = runtime
    child = tasks.teach(owner, {'id': 'child', 'steps': [{'device': 'light.desk', 'desired': {'status': '开'}}]})
    parent = tasks.teach(owner, {'id': 'parent', 'steps': [{'skill': 'child'}]})
    tasks.teach(owner, {'id': 'child', 'expected_revision': child['revision'],
                        'steps': [{'device': 'light.bed', 'desired': {'status': '开'}}]})
    task = tasks.start(owner, 'parent', expected_revision=parent['revision'])
    tasks.advance(owner, task['id'], task['revision'])
    assert house.states['light.desk']['status'] == '开', 'reviewed parent must keep its bound child actions'
    assert house.states['light.bed']['status'] == '关'


def test_long_task_name_can_complete_its_first_step(runtime):
    _, _, owner, house, tasks = runtime
    skill = tasks.teach(owner, {'id': 'one', 'steps': [{'device': 'light.desk', 'desired': {'status': '开'}}]})
    task = tasks.start(owner, 'one', request_id='x' * 100, expected_revision=skill['revision'])
    try:
        completed = tasks.advance(owner, task['id'], task['revision'])
    except ValueError:
        completed = {'value': {'status': 'rejected'}}
    assert completed['value']['status'] == 'succeeded'


def test_late_worker_cannot_skip_next_step_after_lease_recovery(runtime):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    from datetime import timedelta
    store, _, owner, house, tasks = runtime
    now = [datetime(2026, 11, 30, tzinfo=timezone.utc)]
    tasks.clock = lambda: now[0]
    entered, release = Event(), Event()
    original = house.apply
    def applied_but_delayed(device, desired):
        result = original(device, desired)
        entered.set()
        assert release.wait(5)
        return result
    house.apply = applied_but_delayed
    skill = tasks.teach(owner, {'id': 'recover', 'steps': [
        {'device': 'light.desk', 'desired': {'status': '开'}},
        {'device': 'light.bed', 'desired': {'status': '开'}}]})
    task = tasks.start(owner, 'recover', expected_revision=skill['revision'])
    with ThreadPoolExecutor(max_workers=1) as pool:
        original_worker = pool.submit(tasks.advance, owner, task['id'], task['revision'])
        assert entered.wait(5)
        now[0] += timedelta(seconds=70)
        latest = store.get(owner.scope, 'tasks', task['id'])
        recovered = tasks.advance(owner, task['id'], latest['revision'])
        release.set()
        try:
            late = original_worker.result()
        except ConflictError:
            late = None
    assert recovered['value']['next_step'] == 1
    assert late is not None and late['value']['next_step'] == 1
    assert house.states['light.bed']['status'] == '关'


def test_recovered_physical_effect_is_available_as_a_demonstration(runtime):
    store, _, owner, house, tasks = runtime
    identity = {'device': 'light.desk', 'desired': {'status': '开'}}
    store.put(owner.scope, 'executions', 'crashed', {'command': identity, 'status': 'pending'}, 0)
    house.states['light.desk']['status'] = '开'
    receipt = tasks.execute(owner, 'crashed', **identity)
    assert receipt['status'] == 'succeeded'
    effects = [e for e in store.events(owner.scope) if e['kind'] == 'device.completed']
    assert len(effects) == 1, 'recovered effects must remain learnable from the timeline'
    learned = tasks.teach_from_events(owner, 'recovered', [effects[0]['id']])
    assert learned['value']['steps'] == [identity]
