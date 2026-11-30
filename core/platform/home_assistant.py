"""Home Assistant REST transport with observed-state execution receipts.

Uses the documented /api/states and /api/services APIs. A service HTTP 200
acknowledges dispatch only; the receipt is successful after state read-back.
"""
from math import isfinite
import re
from urllib.parse import urlparse, quote

import requests


class DeviceUnavailable(RuntimeError):
    pass


class HomeAssistantClient:
    def __init__(self, url, token, *, timeout=8, session=None):
        parsed = urlparse(url)
        if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError('Home Assistant URL must be an HTTP(S) origin without credentials')
        if parsed.query or parsed.fragment:
            raise ValueError('Home Assistant URL cannot contain query or fragment')
        self.url = url.rstrip('/')
        self.token = token
        self.timeout = timeout
        self.session = session or requests.Session()
        self.session.trust_env = False

    def request(self, method, path, **kwargs):
        if not self.token:
            raise DeviceUnavailable('Home Assistant token is not configured')
        try:
            response = self.session.request(method, self.url + path,
                headers={'Authorization': 'Bearer ' + self.token, 'Content-Type': 'application/json'},
                timeout=self.timeout, allow_redirects=False, **kwargs)
            if not 200 <= response.status_code < 300:
                raise DeviceUnavailable(f'Home Assistant returned HTTP {response.status_code}')
            return response.json()
        except (requests.RequestException, ValueError) as exc:
            raise DeviceUnavailable('Home Assistant response unavailable or invalid') from exc

    @staticmethod
    def entity_id(value):
        if not isinstance(value, str) or not re.fullmatch(r'[a-z_]+\.[A-Za-z0-9_]+', value):
            raise ValueError('expected a stable Home Assistant entity_id')
        return value

    @staticmethod
    def normalize(entity):
        attributes = entity.get('attributes', {})
        state = entity.get('state', 'unknown')
        values = {'status': '关' if state in ('off', 'closed') else '开' if state not in ('unavailable', 'unknown') else state}
        if state in ('opening', 'closing'):
            values['status'] = state
        for key in ('temperature', 'current_temperature', 'humidity', 'percentage', 'volume_level', 'current_position', 'hvac_mode'):
            if key in attributes:
                values[key] = attributes[key]
        if 'brightness' in attributes and attributes['brightness'] is not None:
            values['brightness'] = round(attributes['brightness'] / 2.55)
        return {'id': entity['entity_id'], 'name': attributes.get('friendly_name', entity['entity_id']),
                'type': entity['entity_id'].split('.')[0], 'state': values, 'raw_state': state,
                'attributes': attributes, 'last_changed': entity.get('last_changed'),
                'available': state not in ('unknown', 'unavailable')}

    def devices(self):
        states = self.request('GET', '/api/states')
        if not isinstance(states, list):
            raise DeviceUnavailable('Home Assistant states response must be a list')
        return [self.normalize(item) for item in states if isinstance(item, dict) and 'entity_id' in item]

    def resolve(self, device):
        if isinstance(device, str) and re.fullmatch(r'[a-z_]+\.[A-Za-z0-9_]+', device):
            return device
        matches = [item['id'] for item in self.devices() if item['name'] == device]
        if len(matches) != 1:
            raise ValueError('device name is missing or ambiguous; select a stable entity_id')
        return matches[0]

    def read(self, device):
        entity = self.resolve(device)
        result = self.request('GET', '/api/states/' + quote(entity, safe='.'))
        if not isinstance(result, dict) or result.get('entity_id') != entity:
            raise DeviceUnavailable('Home Assistant returned a different entity')
        return self.normalize(result)

    @staticmethod
    def _number(value, low, high):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not isfinite(value) or not low <= value <= high:
            raise ValueError(f'device parameter must be a finite number between {low} and {high}')
        return value

    def commands(self, entity, desired):
        domain = entity.split('.')[0]
        allowed = {'light': {'status', 'brightness'}, 'switch': {'status'},
                   'climate': {'status', 'temperature', 'hvac_mode'},
                   'fan': {'status', 'percentage'}, 'cover': {'status', 'position'},
                   'media_player': {'status', 'volume_level'}}
        if domain not in allowed or not desired or set(desired) - allowed[domain]:
            raise ValueError('unsupported device domain or state fields')
        if 'status' in desired and desired['status'] not in ('开', '关'):
            raise ValueError('status must be 开 or 关')
        base = {'entity_id': entity}
        on = desired.get('status') == '开'
        operations = []
        if domain == 'light' and (on or 'brightness' in desired):
            data = dict(base)
            if 'brightness' in desired:
                data['brightness_pct'] = self._number(desired['brightness'], 0, 100)
            operations.append((domain, 'turn_on', data))
        elif 'status' in desired:
            if domain == 'cover':
                service = 'open_cover' if on else 'close_cover'
            elif domain == 'climate':
                service = 'set_hvac_mode'
                base = {**base, 'hvac_mode': desired.get('hvac_mode', 'cool') if on else 'off'}
            else:
                service = 'turn_on' if on else 'turn_off'
            operations.append((domain, service, dict(base)))
        fields = {'temperature': ('set_temperature', 'temperature', 5, 40),
                  'percentage': ('set_percentage', 'percentage', 0, 100),
                  'position': ('set_cover_position', 'position', 0, 100),
                  'volume_level': ('volume_set', 'volume_level', 0, 1)}
        for key, (service, parameter, low, high) in fields.items():
            if key in desired:
                operations.append((domain, service, {'entity_id': entity,
                                   parameter: self._number(desired[key], low, high)}))
        if 'hvac_mode' in desired and 'status' not in desired:
            operations.append((domain, 'set_hvac_mode', {'entity_id': entity, 'hvac_mode': desired['hvac_mode']}))
        for _, service, data in operations:
            if service == 'set_hvac_mode' and data['hvac_mode'] not in ('off', 'heat', 'cool', 'heat_cool', 'auto', 'dry', 'fan_only'):
                raise ValueError('unsupported climate mode')
        if desired.get('status') == '关' and len(desired) > 1:
            raise ValueError('off action cannot contain contradictory adjustments')
        return operations

    @staticmethod
    def matches(record, desired):
        if not record['available']:
            return False
        actual = record['state']
        for key, expected in desired.items():
            value = record['raw_state'] if key == 'hvac_mode' else actual.get('current_position' if key == 'position' else key)
            if isinstance(value, (int, float)) and isinstance(expected, (int, float)):
                if abs(value - expected) > (1.0 if key in ('brightness', 'percentage', 'position') else 0.05):
                    return False
            elif value != expected:
                return False
        return True

    def apply(self, device, desired):
        entity = self.resolve(device)
        operations = self.commands(entity, desired)
        before = self.read(entity)
        if self.matches(before, desired):
            return {'status': 'succeeded', 'provider': 'home-assistant', 'device': entity,
                    'expected': desired, 'observed': before, 'dispatched': False}
        for domain, service, payload in operations:
            self.request('POST', f'/api/services/{domain}/{service}', json=payload)
        observed = self.read(entity)
        return {'status': 'succeeded' if self.matches(observed, desired) else 'unconfirmed',
                'provider': 'home-assistant', 'device': entity, 'expected': desired,
                'observed': observed, 'dispatched': True}
