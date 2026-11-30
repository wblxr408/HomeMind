"""Authenticated product API, with scopes derived before any model/storage read."""
from dataclasses import asdict
import base64
import os
from pathlib import Path
import secrets
from urllib.parse import urlparse

from flask import Flask, g, jsonify, request, session, send_from_directory
from werkzeug.exceptions import HTTPException

from core.platform.access import AccessDenied
from core.platform.home_assistant import DeviceUnavailable
from core.platform.runtime import Runtime
from core.platform.store import Store, ConflictError


def create_app(store=None, backend=None, *, local_owner=True, mode='simulated'):
    app = Flask(__name__, static_folder='client', static_url_path='/assets')
    app.config.update(SECRET_KEY=os.getenv('HOMEMIND_SESSION_SECRET') or secrets.token_hex(32),
                      MAX_CONTENT_LENGTH=12 * 1024 * 1024, SESSION_COOKIE_HTTPONLY=True,
                      SESSION_COOKIE_SAMESITE='Strict', SESSION_COOKIE_SECURE=os.getenv('HOMEMIND_HTTPS') == '1')
    runtime = Runtime(store or Store(os.getenv('HOMEMIND_STORE', f'data/runtime/{mode}.sqlite3')), backend, mode)
    app.extensions['homemind'] = runtime

    def result(value):
        return jsonify(data=value)

    def body():
        value = request.get_json(silent=True)
        if not isinstance(value, dict):
            raise ValueError('request body must be a JSON object')
        return value

    def household_admin():
        principal = runtime.access.require(g.principal, owner=True)
        if '*' not in principal.devices:
            raise AccessDenied('whole-house administration requires a full-house device grant')
        return principal

    @app.before_request
    def authenticate_request():
        if not request.path.startswith('/api/'):
            return None
        if request.method not in ('GET', 'HEAD', 'OPTIONS'):
            origin = request.headers.get('Origin')
            if origin and origin.rstrip('/') != request.host_url.rstrip('/'):
                raise AccessDenied('cross-origin commands are not allowed')
            if request.headers.get('Sec-Fetch-Site') == 'cross-site':
                raise AccessDenied('cross-site commands are not allowed')
        if request.path == '/api/v2/session' and request.method in ('POST', 'DELETE'):
            return None
        token = request.headers.get('Authorization', '').removeprefix('Bearer ') or session.get('token')
        principal = runtime.access.authenticate(token) if token else None
        host = urlparse(request.host_url).hostname
        if not token and local_owner and request.remote_addr in ('127.0.0.1', '::1') and host in ('localhost', '127.0.0.1', '::1'):
            principal = runtime.local_principal()
        if principal is None:
            return jsonify(error={'code': 'unauthenticated', 'message': '请使用家庭成员访问令牌登录'}), 401
        g.principal = runtime.access.require(principal)
        if request.method not in ('GET', 'HEAD', 'OPTIONS'):
            runtime.access.require(g.principal, write=True)

    @app.errorhandler(Exception)
    def handle_error(error):
        from core.intelligence import ProviderUnavailable as IntelligenceUnavailable
        from core.evolution.common import ProviderUnavailable as EvolutionUnavailable
        from core.household.common import ProviderUnavailable as HouseholdUnavailable
        if isinstance(error, ConflictError):
            code, status = 'revision_conflict', 409
        elif isinstance(error, AccessDenied):
            code, status = 'forbidden', 403
        elif isinstance(error, (DeviceUnavailable, IntelligenceUnavailable, EvolutionUnavailable, HouseholdUnavailable, ImportError)):
            code, status = 'provider_unavailable', 503
        elif isinstance(error, LookupError):
            code, status = 'not_found', 404
        elif isinstance(error, ValueError):
            code, status = 'invalid_request', 400
        elif isinstance(error, HTTPException):
            code, status = error.name, error.code
        else:
            app.logger.exception('Unhandled HomeMind request')
            code, status = 'internal_error', 500
        message = str(error) if status != 500 else '请求未完成，服务端已记录错误'
        return jsonify(error={'code': code, 'message': message}), status

    @app.get('/')
    def index():
        return send_from_directory(app.static_folder, 'mind.html')

    @app.route('/api/v2/session', methods=['GET', 'POST', 'DELETE'])
    def identity():
        if request.method == 'DELETE':
            session.clear()
            return result({'signed_out': True})
        if request.method == 'POST':
            token = body().get('token')
            principal = runtime.access.authenticate(token)
            if principal is None:
                return jsonify(error={'code': 'unauthenticated', 'message': '访问令牌无效或已撤销'}), 401
            session.clear()
            session['token'] = token
            return result(asdict(principal))
        return result(asdict(g.principal))

    @app.get('/api/v2/overview')
    def overview():
        p = g.principal
        return result({'mode': runtime.mode, 'principal': asdict(p), 'providers': runtime.configured_providers(),
                       'skills': runtime.store.list(p.scope, 'skills'),
                       'tasks': runtime.store.list(p.scope, 'tasks'),
                       'events': runtime.store.recent_events(p.scope, limit=100),
                       'household_operations': sorted(runtime.household.operations)})

    @app.get('/api/v2/devices')
    def devices():
        return result(runtime.devices(g.principal))

    @app.route('/api/v2/layout', methods=['GET', 'PUT'])
    def layout():
        if request.method == 'PUT':
            from core.platform.layout import save_layout
            return result(save_layout(runtime, g.principal, body()))
        doc = runtime.store.get(g.principal.shared_scope, 'layout', 'floorplan')
        if doc:
            allowed = {d['id'] for d in runtime.devices(g.principal)}
            doc['value']['devices'] = {key: value for key, value in doc['value']['devices'].items() if key in allowed}
        return result(doc or {'id': 'floorplan', 'revision': 0, 'value': {'rooms': [], 'devices': {}}})

    @app.post('/api/v2/devices/<device>/actions')
    def control(device):
        data = body()
        receipt = runtime.skills(g.principal).execute(g.principal, data.get('request_id'), device, data.get('desired'))
        return result(receipt)

    @app.get('/api/v2/events')
    def timeline():
        # Every replay request is authorized again; no global WebSocket broadcast.
        return result(runtime.store.events(g.principal.scope, int(request.args.get('since', 0)),
                                           int(request.args.get('limit', 100))))

    @app.route('/api/v2/skills', methods=['GET', 'POST'])
    def skills():
        if request.method == 'GET':
            return result(runtime.store.list(g.principal.scope, 'skills'))
        return result(runtime.skills(g.principal).teach(g.principal, body()))

    @app.post('/api/v2/skills/from-events')
    def learn_demonstration():
        data = body()
        return result(runtime.skills(g.principal).teach_from_events(g.principal, data.get('name'), data.get('event_ids', []), data.get('id')))

    @app.post('/api/v2/skills/<skill>/runs')
    def run_skill(skill):
        data = body()
        return result(runtime.skills(g.principal).start(g.principal, skill, data.get('parameters'),
                      data.get('request_id'), data.get('expected_revision')))

    @app.get('/api/v2/tasks')
    def tasks():
        return result(runtime.store.list(g.principal.scope, 'tasks'))

    @app.route('/api/v2/automations', methods=['GET', 'POST'])
    def automations():
        if request.method == 'GET':
            return result(runtime.automation.list(g.principal))
        return result(runtime.automation.put(g.principal, body()))

    @app.post('/api/v2/automations/tick')
    def automation_tick():
        return result(runtime.automation.tick(g.principal))

    @app.get('/api/v2/tasks/<task>')
    def task_detail(task):
        doc = runtime.store.get(g.principal.scope, 'tasks', task)
        if doc is None:
            raise LookupError('task not found')
        return result(doc)

    @app.post('/api/v2/tasks/<task>/<action>')
    def progress_task(task, action):
        revision = body().get('expected_revision')
        service = runtime.skills(g.principal)
        if action == 'run':
            return result(runtime.run_task(g.principal, task, revision))
        if action == 'advance':
            return result(service.advance(g.principal, task, revision))
        return result(service.transition(g.principal, task, action, revision))

    @app.route('/api/v2/memory', methods=['GET', 'POST'])
    def memory():
        p = g.principal
        if request.method == 'GET':
            return result(runtime.evolution.memories(p.scope, p.member))
        data = body()
        value = runtime.evolution.remember(p.scope, p.member, data.get('key'), data.get('value'), data.get('source', 'member'),
                 data.get('valid_from'), data.get('valid_until'), data.get('expected_revision', 0), data.get('mode'))
        return result(value)

    @app.get('/api/v2/memory/<key>')
    def recall(key):
        p = g.principal
        value = runtime.evolution.recall(p.scope, p.member, key, request.args.get('at'))
        if value is None:
            raise LookupError('memory not found or expired')
        return result(value)

    @app.get('/api/v2/memory/<key>/history')
    def memory_history(key):
        p = g.principal
        return result(runtime.evolution.history(p.scope, p.member, key))

    @app.post('/api/v2/memory/<key>/undo')
    def undo_memory(key):
        p = g.principal
        return result(runtime.evolution.undo(p.scope, p.member, key, body().get('expected_revision')))

    @app.post('/api/v2/reminders')
    def reminder():
        p, data = g.principal, body()
        value = runtime.reminder(p, data)
        runtime.store.append_event(p.scope, 'reminder.proposed', value)
        return result(value)

    @app.post('/api/v2/reminders/<decision>/feedback')
    def feedback(decision):
        p, data = g.principal, body()
        return result(runtime.evolution.feedback(p.scope, p.member, decision, data.get('outcome')))

    @app.get('/api/v2/playbook')
    def playbook():
        return result(runtime.evolution.playbook(g.principal.scope, g.principal.member))

    @app.post('/api/v2/decisions')
    def decision():
        return result(runtime.intelligence.decide(g.principal.scope, body()))

    @app.post('/api/v2/models/fit')
    def fit_decision():
        return result(runtime.intelligence.fit(g.principal.scope, body()))

    @app.post('/api/v2/models/<version>/activate')
    def activate_decision(version):
        return result(runtime.intelligence.activate(g.principal.scope, version, body().get('expected_revision', 0)))

    @app.post('/api/v2/household/<operation>')
    def household(operation):
        data, p = body(), g.principal
        if operation == 'events.refresh':
            if data.get('entity_id') and data.get('feed'):
                raise ValueError('select either a feed or a Home Assistant entity')
            if p.household != os.getenv('HOMEMIND_HOUSEHOLD', 'local'):
                raise AccessDenied('this household has no configured external feeds')
            if data.get('entity_id'):
                runtime.access.require(p, data['entity_id'])
            else:
                runtime.access.require(p, owner=True)
        if operation in ('energy.emhass', 'energy.citylearn'):
            runtime.access.require(p, owner=True)
            if operation == 'energy.emhass' and p.household != os.getenv('HOMEMIND_HOUSEHOLD', 'local'):
                raise AccessDenied('this household has no configured EMHASS installation')
        return result(runtime.household.run(p.scope, operation, data))

    @app.post('/api/v2/audio/events')
    def audio_event():
        data = body()
        return result(runtime.intelligence.audio_event(g.principal.scope, data.get('pcm'), data.get('sample_rate'),
                      data.get('labels'), room=data.get('room', ''), context=data.get('context')))

    @app.post('/api/v2/vision/observations')
    def visual_observation():
        data = body()
        image = base64.b64decode(data.get('image', ''), validate=True)
        return result(runtime.intelligence.observe(g.principal.scope, image, data.get('room'), mime=data.get('mime', 'image/jpeg'),
                      view_id=data.get('view_id')))

    @app.post('/api/v2/spatial/devices/<device_id>')
    def bind_spatial_device(device_id):
        data, p = body(), g.principal
        runtime.access.require(p, device_id, write=True)
        if device_id not in {d['id'] for d in runtime.devices(p)}:
            raise LookupError('device is not in your discovered catalog')
        return result(runtime.intelligence.bind_spatial(p.scope, device_id, data.get('room'), data.get('bbox'),
                      data.get('expected_revision', 0), view_id=data.get('view_id')))

    @app.get('/api/v2/objects/<name>')
    def last_seen(name):
        return result(runtime.intelligence.last_seen(g.principal.scope, name, request.args.get('room')))

    @app.post('/api/v2/spatial/resolve')
    def resolve_device():
        data = body()
        return result(runtime.intelligence.resolve(g.principal.scope, data.get('query'), runtime.devices(g.principal), room=data.get('room', '')))

    @app.post('/api/v2/voice/<conversation>')
    def voice(conversation):
        return result(runtime.intelligence.voice(g.principal.scope, conversation, body()))

    @app.get('/api/v2/evolution')
    def evolution_history():
        p = g.principal
        return result({'candidates': runtime.evolution.candidates(p.scope),
                       'active': {kind: runtime.evolution.active(p.scope, kind) for kind in ('reminder-policy', 'reminder-prompt', 'reminder-code')}})

    @app.post('/api/v2/evolution/search')
    def evolution_search():
        runtime.access.require(g.principal, owner=True)
        data = body()
        return result(runtime.evolution.optimize_reminders(g.principal.scope, data.get('train'), data.get('validation'),
                      data.get('holdout'), generations=data.get('generations', 2), budget=data.get('budget', 4)))

    @app.post('/api/v2/chat')
    def chat():
        from core.platform.assistant import Assistant
        return result(Assistant(runtime).handle(g.principal, body()))

    @app.get('/api/v2/models')
    def models():
        p = g.principal
        return result({'artifacts': [{k: d['value'][k] for k in ('version', 'purpose', 'algorithm', 'calibration', 'teacher') if k in d['value']}
                                    for d in runtime.store.list(p.scope, 'decision_artifacts')],
                       'active': runtime.store.list(p.scope, 'decision_active')})

    @app.post('/api/v2/evolution/prompts/search')
    def prompt_search():
        from core.evolution.providers import PromptLab
        runtime.access.require(g.principal, owner=True)
        data = body()
        return result(PromptLab.local(runtime.evolution.registry).optimize(g.principal.scope, data.get('seed'),
                      data.get('train'), data.get('validation'), data.get('holdout'), data.get('budget', 48)))

    @app.post('/api/v2/evolution/code/evaluate')
    def code_evaluate():
        from core.evolution.providers import CodeLab, DockerRunner
        runtime.access.require(g.principal, owner=True)
        data = body()
        if data.get('runner', 'expression') not in ('expression', 'docker'):
            raise ValueError('runner must be expression or docker')
        runner = DockerRunner(os.getenv('HOMEMIND_SANDBOX_IMAGE', 'python:3.11-alpine')) if data.get('runner') == 'docker' else None
        return result(CodeLab(runtime.evolution.registry, runner).evaluate(g.principal.scope, data.get('source'),
                      data.get('seed'), data.get('development'), data.get('holdout')))

    @app.post('/api/v2/evolution/feedback/search')
    def feedback_search():
        runtime.access.require(g.principal, owner=True)
        data, p = body(), g.principal
        return result(runtime.evolution.improve_from_feedback(p.scope, p.member, data.get('validation'), data.get('holdout'),
                      data.get('generations', 2), data.get('budget', 4)))

    @app.get('/api/v2/evolution/exports/lightning')
    def lightning_export():
        from core.evolution.providers import Lightning
        return result(Lightning.export(runtime.evolution, g.principal.scope, g.principal.member))

    @app.post('/api/v2/evolution/<kind>/publish')
    def publish(kind):
        runtime.access.require(g.principal, owner=True)
        data = body()
        return result(runtime.evolution.publish(g.principal.scope, kind, data.get('candidate_id'), data.get('expected_revision')))

    @app.post('/api/v2/evolution/<kind>/rollback')
    def rollback(kind):
        runtime.access.require(g.principal, owner=True)
        return result(runtime.evolution.rollback(g.principal.scope, kind, body().get('expected_revision')))

    @app.post('/api/v2/members')
    def invite():
        household_admin()
        data = body()
        issued = runtime.access.issue(g.principal.household, data.get('member'), data.get('role', 'member'), data.get('devices', []))
        return result({'token': issued['token'], 'principal': asdict(issued['principal'])})

    @app.delete('/api/v2/members/<member>')
    def revoke(member):
        from core.platform.access import Principal
        household_admin()
        runtime.access.revoke(Principal(g.principal.household, member))
        return result({'revoked': member})

    return app
