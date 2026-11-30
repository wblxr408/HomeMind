import pytest

from core.platform.access import Access
from core.platform.store import Store
from web.api_v2 import create_app


@pytest.fixture
def product(tmp_path):
    store = Store(tmp_path / 'home.sqlite3')
    access = Access(store)
    alice = access.issue('home', 'alice', 'owner', ['*'])
    bob = access.issue('home', 'bob', 'member', ['light.bed'])
    app = create_app(store=store, local_owner=False)
    app.config['TESTING'] = True
    return app.test_client(), store, access, alice, bob


def auth(issued):
    return {'Authorization': 'Bearer ' + issued['token']}


def test_teach_run_observe_and_undo_memory_through_product_api(product):
    client, _, _, alice, _ = product
    headers = auth(alice)
    memory = client.post('/api/v2/memory', headers=headers, json={'key': 'sleep', 'value': '夜班', 'source': '用户纠正'})
    assert memory.status_code == 200, 'product must accept a scoped temporal correction'
    remembered = client.get('/api/v2/memory/sleep', headers=headers).get_json()['data']
    assert remembered['value'] == '夜班'
    skill = client.post('/api/v2/skills', headers=headers, json={
        'id': 'study', 'name': '阅读准备', 'steps': [{'device': 'light.desk', 'desired': {'status': '开', 'brightness': 70}}]
    }).get_json()['data']
    task = client.post('/api/v2/skills/study/runs', headers=headers,
                       json={'request_id': 'study-1', 'expected_revision': skill['revision']}).get_json()['data']
    result = client.post('/api/v2/tasks/study-1/advance', headers=headers,
                         json={'expected_revision': task['revision']}).get_json()['data']
    assert result['value']['status'] == 'succeeded'
    devices = client.get('/api/v2/devices', headers=headers).get_json()['data']
    assert next(d for d in devices if d['id'] == 'light.desk')['state']['brightness'] == 70
    events = client.get('/api/v2/events', headers=headers).get_json()['data']
    assert any(e['kind'] == 'device.completed' for e in events)


def test_membership_and_scoped_events_are_checked_on_every_request(product):
    client, _, access, alice, bob = product
    response = client.post('/api/v2/devices/light.desk/actions', headers=auth(bob),
                           json={'request_id': 'bad', 'desired': {'status': '开'}})
    assert response.status_code == 403, 'member cannot control ungranted device'
    client.post('/api/v2/memory', headers=auth(alice), json={'key': 'private', 'value': 'private', 'source': 'owner'})
    assert client.get('/api/v2/memory/private', headers=auth(bob)).status_code == 404
    assert client.get('/api/v2/events', headers=auth(bob)).get_json()['data'] == []
    access.revoke(bob['principal'])
    assert client.get('/api/v2/events', headers=auth(bob)).status_code == 401


def test_local_mode_rejects_cross_site_commands_and_remote_implicit_identity(tmp_path):
    app = create_app(store=Store(tmp_path / 'local.sqlite3'), local_owner=True)
    client = app.test_client()
    response = client.post('/api/v2/skills', headers={'Origin': 'https://attacker.invalid'}, json={})
    assert response.status_code == 403
    response = client.get('/api/v2/events', environ_overrides={'REMOTE_ADDR': '192.168.1.8'})
    assert response.status_code == 401


def test_conflicting_action_replay_returns_conflict_without_second_effect(product):
    client, _, _, alice, _ = product
    headers = auth(alice)
    first = client.post('/api/v2/devices/light.desk/actions', headers=headers,
                        json={'request_id': 'one', 'desired': {'status': '开'}})
    assert first.status_code == 200
    changed = client.post('/api/v2/devices/light.desk/actions', headers=headers,
                          json={'request_id': 'one', 'desired': {'status': '关'}})
    assert changed.status_code == 409
    devices = client.get('/api/v2/devices', headers=headers).get_json()['data']
    assert next(d for d in devices if d['id'] == 'light.desk')['state']['status'] == '开'


def test_home_timeline_keeps_the_latest_demonstrations(product):
    client, store, _, alice, _ = product
    for i in range(105):
        store.append_event(alice['principal'].scope, 'device.completed', {'sequence': i})
    overview = client.get('/api/v2/overview', headers=auth(alice)).get_json()['data']
    assert overview['events'][-1]['payload']['sequence'] == 104
    assert overview['events'][0]['payload']['sequence'] == 5


def test_foreign_household_cannot_read_installation_calendar(product):
    client, _, _, alice, _ = product
    response = client.post('/api/v2/household/events.refresh', headers=auth(alice),
                           json={'entity_id': 'calendar.family'})
    assert response.status_code == 403


def test_automation_uses_device_observations_not_client_supplied_context(tmp_path):
    class House:
        def __init__(self):
            self.state, self.effects = {'status': '关'}, 0
        def devices(self):
            return [self.read('light.desk'), self.read('sensor.humidity')]
        def read(self, device):
            if device == 'sensor.humidity':
                return {'id': device, 'name': '湿度', 'raw_state': '75', 'attributes': {'device_class': 'humidity'}, 'available': True, 'state': {}}
            return {'id': device, 'name': '书桌灯', 'available': True, 'state': dict(self.state)}
        def apply(self, device, desired):
            self.state.update(desired)
            self.effects += 1
            return {'status': 'succeeded', 'device': device, 'observed': self.read(device)}
    house = House()
    client = create_app(Store(tmp_path / 'home.sqlite3'), backend=house).test_client()
    rule = client.post('/api/v2/automations', json={'name': '湿度提醒',
        'trigger': {'type': 'humidity', 'op': '>', 'value': 65, 'entity': 'sensor.humidity'},
        'steps': [{'device': 'light.desk', 'desired': {'status': '开'}}]})
    assert rule.status_code == 200
    first = client.post('/api/v2/automations/tick', json={'context': {'humidity': 0}})
    assert first.status_code == 200
    assert first.get_json()['data']['fired'][0]['status'] == 'succeeded'
    client.post('/api/v2/automations/tick', json={})
    assert house.effects == 1 and house.state['status'] == '开'


def test_configured_local_household_owns_the_created_memory(tmp_path, monkeypatch):
    monkeypatch.setenv('HOMEMIND_HOUSEHOLD', 'family')
    store = Store(tmp_path / 'house.sqlite3')
    client = create_app(store).test_client()
    response = client.post('/api/v2/memory', json={'key': 'temperature', 'value': 24})
    assert response.status_code == 200
    assert store.list('household/family/member/owner', 'temporal-memory:owner'), 'local identity must belong to configured installation'


def test_mixed_feed_selector_cannot_bypass_the_configured_feed_permission(tmp_path, monkeypatch):
    monkeypatch.setenv('HOMEMIND_HOUSEHOLD', 'home')
    store = Store(tmp_path / 'house.sqlite3')
    member = Access(store).issue('home', 'bob', 'member', ['weather.house'])
    app = create_app(store, local_owner=False)
    fetched = []
    def provider(scope, operation, payload):
        fetched.append(payload)
        return {'data': 'private feed'}
    app.extensions['homemind'].household.run = provider
    response = app.test_client().post('/api/v2/household/events.refresh',
        headers=auth(member), json={'entity_id': 'weather.house', 'feed': 'family-calendar'})
    assert response.status_code == 400
    assert fetched == []


def test_limited_owner_cannot_delegate_global_device_control_or_replace_whole_layout(tmp_path):
    store = Store(tmp_path / 'house.sqlite3')
    member = Access(store).issue('home', 'bob', 'owner', ['light.bed'])
    client = create_app(store, local_owner=False).test_client()
    response = client.post('/api/v2/members', headers=auth(member),
                           json={'member': 'expanded', 'role': 'owner', 'devices': ['*']})
    assert response.status_code == 403
    assert store.get('auth/home', 'members', 'expanded') is None
    response = client.put('/api/v2/layout', headers=auth(member), json={'rooms': [], 'devices': {}, 'expected_revision': 0})
    assert response.status_code == 403


def test_physical_mode_refuses_a_simulated_execution_database(tmp_path):
    store = Store(tmp_path / 'house.sqlite3')
    client = create_app(store, mode='simulated').test_client()
    result = client.post('/api/v2/devices/light.desk/actions', json={'request_id': 'demo', 'desired': {'status': '开'}})
    assert result.status_code == 200
    with pytest.raises(ValueError, match='backend'):
        create_app(store, mode='real')
