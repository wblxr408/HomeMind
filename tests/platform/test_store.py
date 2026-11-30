from concurrent.futures import ThreadPoolExecutor

import pytest

from core.platform.store import ConflictError, Store


def test_memory_survives_restart_and_other_household_cannot_read_it(tmp_path):
    path = tmp_path / 'home.sqlite3'
    store = Store(path)
    store.put('home/alice', 'memory', 'schedule', {'shift': 'night'}, 0)
    restarted = Store(path)
    doc = restarted.get('home/alice', 'memory', 'schedule')
    assert doc is not None, 'accepted personal memory must survive service restart'
    assert doc['value'] == {'shift': 'night'}
    assert restarted.get('home/bob', 'memory', 'schedule') is None
    assert restarted.list('other/alice', 'memory') == []


def test_stale_writer_cannot_replace_newer_preference(tmp_path):
    store = Store(tmp_path / 'home.sqlite3')
    store.put('home/alice', 'memory', 'temperature', {'value': 24}, 0)
    store.put('home/alice', 'memory', 'temperature', {'value': 26}, 1)
    with pytest.raises(ConflictError):
        store.put('home/alice', 'memory', 'temperature', {'value': 19}, 1)
    assert store.get('home/alice', 'memory', 'temperature')['value']['value'] == 26


def test_only_one_concurrent_publication_wins(tmp_path):
    path = tmp_path / 'home.sqlite3'
    Store(path).put('home', 'active', 'skill', {'version': 'v0'}, 0)

    def publish(version):
        try:
            Store(path).put('home', 'active', 'skill', {'version': version}, 1)
            return True
        except ConflictError:
            return False

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(publish, ['v1', 'v2']))
    assert results.count(True) == 1, 'two publishers must not both replace the same revision'


def test_replayed_events_are_scoped_and_cursor_ordered(tmp_path):
    store = Store(tmp_path / 'home.sqlite3')
    store.append_event('home/alice', 'correction', {'text': '晚班'})
    store.append_event('home/bob', 'correction', {'text': '早班'})
    events = store.events('home/alice')
    assert [e['payload'] for e in events] == [{'text': '晚班'}]
    store.append_event('home/alice', 'completed', {'task': 'one'})
    assert [e['kind'] for e in store.events('home/alice', events[0]['id'])] == ['completed']


def test_deleted_revision_cannot_be_reused_by_old_approval(tmp_path):
    store = Store(tmp_path / 'home.sqlite3')
    store.put('home', 'tasks', 'one', {'target': 'light.a'}, 0)
    assert store.delete('home', 'tasks', 'one', 1)
    with pytest.raises(ConflictError):
        store.put('home', 'tasks', 'one', {'target': 'lock.a'}, 1)
    assert store.get('home', 'tasks', 'one') is None
