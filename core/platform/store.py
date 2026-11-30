"""Scoped transactional persistence (A2AB-03/06, baseline v1.0).

The application supplies authenticated scopes. Document revisions survive deletion
so an old task approval cannot accidentally authorize a recreated resource.
"""

from contextlib import contextmanager
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
import threading


def utcnow():
    return datetime.now(timezone.utc).isoformat()


def _json(value):
    if not isinstance(value, dict):
        raise ValueError('document/event value must be an object')
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'))


def _keys(*keys):
    if any(not isinstance(k, str) or not k or len(k) > 512 or '\x00' in k for k in keys):
        raise ValueError('scope, collection and identifier must be non-empty strings')


def _revision(expected):
    if expected is not None and (type(expected) is not int or expected < 0):
        raise ValueError('expected_revision must be a non-negative integer')


class ConflictError(ValueError):
    """The requested resource revision is no longer current."""


class Store:
    def __init__(self, path):
        self.path = str(path)
        if self.path != ':memory:':
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._connection = sqlite3.connect(self.path, timeout=30, check_same_thread=False,
                                           isolation_level=None)
        self._connection.row_factory = sqlite3.Row
        self._connection.execute('PRAGMA busy_timeout=30000')
        self._connection.execute('PRAGMA journal_mode=WAL')
        self._connection.executescript('''
            CREATE TABLE IF NOT EXISTS documents (
                scope TEXT NOT NULL, collection TEXT NOT NULL, key TEXT NOT NULL,
                revision INTEGER NOT NULL, value TEXT, updated_at TEXT NOT NULL,
                PRIMARY KEY(scope, collection, key));
            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL,
                kind TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS events_scope_cursor ON events(scope, id);
        ''')

    @contextmanager
    def transaction(self):
        with self._lock:
            self._connection.execute('BEGIN IMMEDIATE')
            try:
                yield self._connection
                self._connection.execute('COMMIT')
            except BaseException:
                self._connection.execute('ROLLBACK')
                raise

    @staticmethod
    def _document(row):
        if row is None or row['value'] is None:
            return None
        return {'id': row['key'], 'revision': row['revision'],
                'value': json.loads(row['value']), 'updated_at': row['updated_at']}

    def close(self):
        with self._lock:
            self._connection.close()

    def get(self, scope, collection, key):
        _keys(scope, collection, key)
        with self._lock:
            row = self._connection.execute(
                'SELECT * FROM documents WHERE scope=? AND collection=? AND key=?',
                (scope, collection, key)).fetchone()
            return self._document(row)

    def put(self, scope, collection, key, value, expected_revision=None, *, event=None):
        _keys(scope, collection, key)
        _revision(expected_revision)
        encoded = _json(value)
        if event is not None:
            _keys(event[0])
            event_json = _json(event[1])
        with self.transaction() as con:
            old = con.execute('SELECT revision FROM documents WHERE scope=? AND collection=? AND key=?',
                              (scope, collection, key)).fetchone()
            revision = old['revision'] if old else 0
            if expected_revision is not None and revision != expected_revision:
                raise ConflictError('resource changed; reload before updating')
            now = utcnow()
            con.execute('INSERT INTO documents VALUES (?, ?, ?, ?, ?, ?) '
                        'ON CONFLICT(scope, collection, key) DO UPDATE SET '
                        'revision=excluded.revision,value=excluded.value,updated_at=excluded.updated_at',
                        (scope, collection, key, revision + 1, encoded, now))
            if event is not None:
                con.execute('INSERT INTO events(scope,kind,payload,created_at) VALUES(?,?,?,?)',
                            (scope, event[0], event_json, now))
            return {'id': key, 'revision': revision + 1, 'value': json.loads(encoded), 'updated_at': now}

    def list(self, scope, collection, limit=1000):
        _keys(scope, collection)
        if type(limit) is not int or not 1 <= limit <= 10000:
            raise ValueError('limit must be between 1 and 10000')
        with self._lock:
            rows = self._connection.execute('SELECT * FROM documents WHERE scope=? AND collection=? '
                                            'AND value IS NOT NULL ORDER BY key LIMIT ?',
                                            (scope, collection, limit)).fetchall()
            return [self._document(row) for row in rows]

    def delete(self, scope, collection, key, expected_revision=None):
        _keys(scope, collection, key)
        _revision(expected_revision)
        with self.transaction() as con:
            row = con.execute('SELECT * FROM documents WHERE scope=? AND collection=? AND key=?',
                              (scope, collection, key)).fetchone()
            revision = row['revision'] if row else 0
            if expected_revision is not None and revision != expected_revision:
                raise ConflictError('resource changed; reload before deleting')
            if row is None or row['value'] is None:
                return False
            con.execute('UPDATE documents SET value=NULL,revision=revision+1,updated_at=? '
                        'WHERE scope=? AND collection=? AND key=?', (utcnow(), scope, collection, key))
            return True

    def append_event(self, scope, kind, payload):
        _keys(scope, kind)
        encoded = _json(payload)
        now = utcnow()
        with self.transaction() as con:
            cursor = con.execute('INSERT INTO events(scope,kind,payload,created_at) VALUES(?,?,?,?)',
                                 (scope, kind, encoded, now))
            return {'id': cursor.lastrowid, 'kind': kind, 'payload': json.loads(encoded), 'created_at': now}

    def events(self, scope, since=0, limit=100):
        _keys(scope)
        if type(since) is not int or since < 0 or type(limit) is not int or not 1 <= limit <= 1000:
            raise ValueError('invalid event cursor or limit')
        with self._lock:
            rows = self._connection.execute('SELECT * FROM events WHERE scope=? AND id>? '
                                            'ORDER BY id LIMIT ?', (scope, since, limit)).fetchall()
            return [{'id': row['id'], 'kind': row['kind'], 'payload': json.loads(row['payload']),
                     'created_at': row['created_at']} for row in rows]

    def recent_events(self, scope, limit=100):
        _keys(scope)
        if type(limit) is not int or not 1 <= limit <= 1000:
            raise ValueError('invalid event limit')
        with self._lock:
            rows = self._connection.execute('SELECT * FROM events WHERE scope=? ORDER BY id DESC LIMIT ?',
                                            (scope, limit)).fetchall()
            return [{'id': row['id'], 'kind': row['kind'], 'payload': json.loads(row['payload']),
                     'created_at': row['created_at']} for row in reversed(rows)]
