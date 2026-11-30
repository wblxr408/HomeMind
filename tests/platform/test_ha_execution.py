import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading

import pytest

from core.protocols.smart_home_gateway import HomeAssistantProtocol


@pytest.fixture
def house():
    state = {'entity_id': 'light.desk', 'state': 'off',
             'attributes': {'friendly_name': '书桌灯', 'brightness': 0}}
    controls = []
    config = {'apply': True}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, value, status=200):
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps(value).encode())

        def do_GET(self):
            if self.headers.get('Authorization') != 'Bearer test-token':
                return self.reply({'error': 'auth'}, 401)
            if self.path == '/api/states':
                return self.reply([state])
            if self.path == '/api/states/' + state['entity_id']:
                return self.reply(state)
            return self.reply({}, 404)

        def do_POST(self):
            payload = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            controls.append((self.path, payload))
            if config['apply']:
                state['state'] = 'open' if state['entity_id'].startswith('cover.') else 'on'
                state['attributes']['brightness'] = round(payload.get('brightness_pct', 100) * 2.55)
            self.reply([state])

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f'http://127.0.0.1:{server.server_port}', state, controls, config
    server.shutdown()
    server.server_close()
    thread.join()


def test_real_entity_discovery_and_control_observes_device_state(house):
    url, state, controls, _ = house
    gateway = HomeAssistantProtocol(url, 'test-token')
    gateway.connect()
    devices = gateway.discover_devices()
    assert [device['id'] for device in devices] == ['light.desk'], 'HA discovery must return real entities'
    assert gateway.set_device_state('light.desk', {'status': '开', 'brightness': 60})
    assert state['state'] == 'on'
    assert state['attributes']['brightness'] == 153
    assert controls[0] == ('/api/services/light/turn_on', {'entity_id': 'light.desk', 'brightness_pct': 60})
    assert gateway.get_device_status('light.desk')['brightness'] == 60


def test_service_acknowledgement_does_not_claim_unobserved_effect(house):
    url, state, _, config = house
    config['apply'] = False
    gateway = HomeAssistantProtocol(url, 'test-token')
    gateway.connect()
    assert gateway.set_device_state('light.desk', {'status': '开'}) is False
    assert state['state'] == 'off'
    assert gateway.get_device_status('light.desk')['status'] == '关'


def test_failed_authentication_cannot_supply_fake_devices(house):
    url, _, _, _ = house
    gateway = HomeAssistantProtocol(url, 'bad-token')
    assert gateway.connect() is False
    assert gateway.discover_devices() == []


def test_closing_cover_is_actually_reopened_before_success(house):
    url, state, controls, _ = house
    state.update(entity_id='cover.curtain', state='closing', attributes={'friendly_name': '窗帘'})
    gateway = HomeAssistantProtocol(url, 'test-token')
    gateway.connect()
    assert gateway.set_device_state('cover.curtain', {'status': '开'})
    assert state['state'] == 'open', 'a closing cover must not be mistaken for an achieved open target'
    assert controls[0][0] == '/api/services/cover/open_cover'
