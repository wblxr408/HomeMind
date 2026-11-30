from core.platform.store import Store
from core.platform.access import Access
from web.api_v2 import create_app


def test_layout_room_assignment_survives_reload_and_is_applied_to_devices(tmp_path):
    store = Store(tmp_path / 'house.sqlite3')
    owner = Access(store).issue('home', 'alice', 'owner', ['*'])
    headers = {'Authorization': 'Bearer ' + owner['token']}
    client = create_app(store, local_owner=False).test_client()
    result = client.put('/api/v2/layout', headers=headers, json={'expected_revision': 0,
        'rooms': [{'id': 'study', 'name': '工作室', 'x': 0, 'y': 0, 'width': 100, 'height': 100}],
        'devices': {'light.desk': {'room': 'study', 'x': 25, 'y': 40}}})
    assert result.status_code == 200, 'room bindings must be editable through the product'
    reloaded = create_app(store, local_owner=False).test_client()
    devices = reloaded.get('/api/v2/devices', headers=headers).get_json()['data']
    lamp = next(d for d in devices if d['id'] == 'light.desk')
    assert lamp['room'] == '工作室' and lamp['map_position'] == {'x': 25, 'y': 40}
    old = client.put('/api/v2/layout', headers=headers, json={'expected_revision': 0, 'rooms': [], 'devices': {}})
    assert old.status_code == 409


def test_member_cannot_rebind_household_devices(tmp_path):
    store = Store(tmp_path / 'house.sqlite3')
    member = Access(store).issue('home', 'bob', 'member', ['light.bed'])
    client = create_app(store, local_owner=False).test_client()
    response = client.put('/api/v2/layout', headers={'Authorization': 'Bearer ' + member['token']},
                          json={'expected_revision': 0, 'rooms': [], 'devices': {}})
    assert response.status_code == 403
