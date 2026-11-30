"""Server-owned identities and device capabilities (A2AB-03/08)."""
from dataclasses import dataclass
import hashlib
import hmac
import re
import secrets


class AccessDenied(PermissionError):
    pass


@dataclass(frozen=True)
class Principal:
    household: str
    member: str
    role: str = 'member'
    devices: tuple = ()

    @property
    def scope(self):
        return f'household/{self.household}/member/{self.member}'

    @property
    def shared_scope(self):
        return f'household/{self.household}'


class Access:
    def __init__(self, store):
        self.store = store

    def issue(self, household, member, role='member', devices=()):
        if any(not isinstance(v, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', v) for v in (household, member)):
            raise ValueError('household/member must be stable identifiers')
        if role not in ('owner', 'member', 'viewer'):
            raise ValueError('unsupported role')
        if not isinstance(devices, (list, tuple)) or any(not isinstance(d, str) or not d for d in devices):
            raise ValueError('devices must be a list of entity identifiers')
        secret = secrets.token_urlsafe(32)
        key = secrets.token_urlsafe(18)
        prior = self.store.get('auth/' + household, 'members', member)
        generation = prior['value'].get('generation', 0) + 1 if prior else 1
        self.store.put('auth/' + household, 'members', member,
                       {'active': True, 'role': role, 'devices': list(devices), 'generation': generation},
                       prior['revision'] if prior else 0)
        self.store.put('auth', 'credentials', key, {'household': household, 'member': member,
                       'generation': generation, 'secret': hashlib.sha256(secret.encode()).hexdigest()}, 0)
        return {'token': key + '.' + secret, 'principal': Principal(household, member, role, tuple(devices))}

    def authenticate(self, token):
        if not isinstance(token, str) or len(token) > 256 or '.' not in token:
            return None
        key, secret = token.split('.', 1)
        if not key:
            return None
        doc = self.store.get('auth', 'credentials', key)
        if not doc or not hmac.compare_digest(doc['value']['secret'], hashlib.sha256(secret.encode()).hexdigest()):
            return None
        value = doc['value']
        member = self.store.get('auth/' + value['household'], 'members', value['member'])
        if not member or not member['value']['active'] or member['value']['generation'] != value['generation']:
            return None
        return Principal(value['household'], value['member'], member['value']['role'], tuple(member['value']['devices']))

    def revoke(self, principal):
        scope = 'auth/' + principal.household
        doc = self.store.get(scope, 'members', principal.member)
        if doc:
            self.store.put(scope, 'members', principal.member, {**doc['value'], 'active': False}, doc['revision'])

    def require(self, principal, device=None, owner=False, write=False):
        if not isinstance(principal, Principal):
            raise AccessDenied('authentication required')
        doc = self.store.get('auth/' + principal.household, 'members', principal.member)
        if not doc or not doc['value']['active']:
            raise AccessDenied('membership was revoked')
        role, devices = doc['value']['role'], tuple(doc['value']['devices'])
        if owner and role != 'owner' or write and role == 'viewer':
            raise AccessDenied('operation is not granted to this member')
        if device is not None and '*' not in devices and device not in devices:
            raise AccessDenied('device access is not granted')
        return Principal(principal.household, principal.member, role, devices)
