"""The terminal uses the same identity, planner and effects as the browser."""
import json
import uuid

from .assistant import Assistant


def run_cli(runtime, read=input, write=print):
    principal = runtime.local_principal()
    assistant = Assistant(runtime)
    write('HomeMind · ' + ('模拟设备' if runtime.mode == 'simulated' else 'Home Assistant 真实设备'))
    write('输入指令；/devices 查看设备，/skills 查看技能，/quit 退出。')
    while True:
        try:
            text = read('你 > ').strip()
        except (EOFError, KeyboardInterrupt):
            return 0
        if text in ('/quit', '/exit'):
            return 0
        if not text:
            continue
        try:
            if text == '/devices':
                answer = runtime.devices(principal)
            elif text == '/skills':
                answer = runtime.store.list(principal.scope, 'skills')
            else:
                answer = assistant.handle(principal, {'text': text, 'request_id': uuid.uuid4().hex})
            write(json.dumps(answer, ensure_ascii=False, indent=2))
        except (ValueError, LookupError, RuntimeError) as exc:
            write('请求未完成：' + str(exc))
