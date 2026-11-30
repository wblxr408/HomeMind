import pytest

from core.platform.access import Access
from core.platform.store import Store
from web.api_v2 import create_app


@pytest.fixture
def product(tmp_path):
    store = Store(tmp_path / 'home.sqlite3')
    issued = Access(store).issue('home', 'alice', 'owner', ['*'])
    app = create_app(store=store, local_owner=False)
    return app.test_client(), {'Authorization': 'Bearer ' + issued['token']}, store, issued['principal']


def test_chat_command_and_followup_use_actual_device_receipts(product):
    client, headers, _, _ = product
    opened = client.post('/api/v2/chat', headers=headers, json={'text': '打开书桌灯，亮度70%', 'request_id': 'a'})
    assert opened.status_code == 200, 'ordinary commands must reach the new execution service'
    answer = opened.get_json()['data']
    assert answer['receipt']['status'] == 'succeeded'
    assert answer['receipt']['observed']['state']['brightness'] == 70
    closed = client.post('/api/v2/chat', headers=headers, json={'text': '关闭它', 'request_id': 'b'}).get_json()['data']
    assert closed['receipt']['observed']['state']['status'] == '关'


def test_ambiguous_or_negated_request_does_not_control_devices(product):
    client, headers, _, _ = product
    for ident, text in [('ambiguous', '打开灯'), ('negated', '不要打开书桌灯')]:
        response = client.post('/api/v2/chat', headers=headers, json={'text': text, 'request_id': ident})
        assert response.status_code == 200
        assert response.get_json()['data']['kind'] == 'clarify'
    devices = client.get('/api/v2/devices', headers=headers).get_json()['data']
    assert all(d['state']['status'] == '关' for d in devices)


def test_running_skill_finishes_all_steps_and_replay_does_not_repeat(product):
    client, headers, store, principal = product
    skill = client.post('/api/v2/skills', headers=headers, json={'id': 'study', 'name': '阅读', 'steps': [
        {'device': 'light.desk', 'desired': {'status': '开'}},
        {'device': 'light.bed', 'desired': {'status': '关'}}]}).get_json()['data']
    task = client.post('/api/v2/skills/study/runs', headers=headers, json={'expected_revision': skill['revision']}).get_json()['data']
    done = client.post('/api/v2/tasks/' + task['id'] + '/run', headers=headers, json={'expected_revision': task['revision']})
    assert done.status_code == 200
    assert done.get_json()['data']['value']['status'] == 'succeeded'
    assert len([e for e in store.events(principal.scope) if e['kind'] == 'device.completed']) == 2


def test_code_candidate_changes_recommendations_only_after_publish_and_can_rollback(product):
    client, headers, _, _ = product
    payload = {'source': '"quiet" if ctx["room"] == "bed" else "chime"', 'seed': '"quiet"',
        'development': [{'id': 'd1', 'group': 'day1', 'context': {'room': 'bed', 'hour': 1}, 'expected': 'quiet'},
                        {'id': 'd2', 'group': 'day1', 'context': {'room': 'desk', 'hour': 2}, 'expected': 'chime'}],
        'holdout': [{'id': 'h1', 'group': 'day2', 'context': {'room': 'bed', 'hour': 3}, 'expected': 'quiet'},
                    {'id': 'h2', 'group': 'day2', 'context': {'room': 'desk', 'hour': 4}, 'expected': 'chime'}]}
    candidate = client.post('/api/v2/evolution/code/evaluate', headers=headers, json=payload)
    assert candidate.status_code == 200
    report = candidate.get_json()['data']
    assert report['eligible'] and report['heldout']['candidate'] == 1
    active = client.post('/api/v2/evolution/reminder-code/publish', headers=headers,
                         json={'candidate_id': report['id'], 'expected_revision': 0}).get_json()['data']
    result = client.post('/api/v2/reminders', headers=headers,
                         json={'context': {'room': 'desk'}, 'actions': ['quiet', 'chime'], 'engine': 'code'}).get_json()['data']
    assert result['policy_version'] == report['id']
    rolled = client.post('/api/v2/evolution/reminder-code/rollback', headers=headers,
                         json={'expected_revision': active['revision']}).get_json()['data']
    assert rolled['candidate_id'] is None


def test_chat_request_id_binds_room_as_well_as_text(product):
    client, headers, _, _ = product
    first = client.post('/api/v2/chat', headers=headers, json={'text': '打开灯', 'room': '书房', 'request_id': 'room'})
    assert first.status_code == 200
    changed = client.post('/api/v2/chat', headers=headers, json={'text': '打开灯', 'room': '卧室', 'request_id': 'room'})
    assert changed.status_code == 409


def test_interrupted_memory_reply_does_not_repeat_the_memory_change(product, monkeypatch):
    client, headers, store, principal = product
    from core.platform.assistant import Assistant
    runtime = client.application.extensions['homemind']
    assistant = Assistant(runtime)
    original = store.put
    def crash_after_effect(scope, collection, key, value, *args, **kwargs):
        if collection == 'chat-results' and 'answer' in value:
            raise RuntimeError('interrupted before reply persistence')
        return original(scope, collection, key, value, *args, **kwargs)
    monkeypatch.setattr(store, 'put', crash_after_effect)
    request = {'text': '记住：sleep=night', 'request_id': 'memory-crash'}
    with pytest.raises(RuntimeError):
        assistant.handle(principal, request)
    monkeypatch.setattr(store, 'put', original)
    pending = store.get(principal.scope, 'chat-results', 'memory-crash')
    if pending:
        original(principal.scope, 'chat-results', pending['id'], {**pending['value'], 'lease_until': '2000-01-01T00:00:00+00:00'}, pending['revision'])
    answer = assistant.handle(principal, request)
    assert answer['kind'] == 'memory'
    assert runtime.evolution.history(principal.scope, principal.member, 'sleep')['revision'] == 1


def test_validated_model_proposal_reaches_the_same_device_execution_path(product):
    client, headers, store, principal = product
    class Planner:
        configured = True
        def plan(self, *args, **kwargs):
            return {'kind': 'device', 'device': 'light.desk', 'desired': {'status': '开', 'brightness': 75},
                    'provider': 'test-local-model', 'model': 'fixture-v1', 'evidence': {'reason': 'validated'}}
    client.application.extensions['homemind'].chat_model = Planner()
    result = client.post('/api/v2/chat', headers=headers, json={'text': '看书有点暗，帮我调亮些', 'request_id': 'soft'})
    assert result.status_code == 200
    answer = result.get_json()['data']
    assert answer['kind'] == 'device' and answer['receipt']['observed']['state']['brightness'] == 75
    assert len([e for e in store.events(principal.scope) if e['kind'] == 'device.completed']) == 1
