"""HomeMind web and terminal entrypoints with one shared execution runtime."""
import argparse
import os
from pathlib import Path


def __getattr__(name):
    # Old research scripts can still explicitly construct the earlier agent.
    if name == 'HomeMindAgent':
        from core.legacy_agent import HomeMindAgent
        return HomeMindAgent
    raise AttributeError(name)


def run(argv=None):
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).with_name('.env'))
    parser = argparse.ArgumentParser(description='HomeMind 家庭智能体')
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=5000)
    parser.add_argument('--mode', choices=['simulated', 'real'], default=os.getenv('HOMEMIND_MODE', 'simulated'))
    parser.add_argument('--store', default=os.getenv('HOMEMIND_STORE'))
    parser.add_argument('--cli', action='store_true')
    parser.add_argument('--issue-owner-token', action='store_true', help='为本机配置的家庭轮换管理员访问令牌并退出')
    parser.add_argument('--debug', action='store_true', help='本机开发调试')
    args = parser.parse_args(argv)
    from core.platform.store import Store
    store = Store(args.store or str(Path(__file__).parent / 'data/runtime' / (args.mode + '.sqlite3')))
    if args.issue_owner_token:
        from core.platform.runtime import Runtime
        runtime = Runtime(store, mode=args.mode)
        issued = runtime.access.issue(os.getenv('HOMEMIND_HOUSEHOLD', 'local'), 'owner', 'owner', ['*'])
        print(issued['token'])
        store.close()
        return 0
    if args.cli:
        from core.platform.cli import run_cli
        from core.platform.runtime import Runtime
        return run_cli(Runtime(store, mode=args.mode))
    from web.api_v2 import create_app
    loopback = args.host in ('127.0.0.1', 'localhost', '::1')
    app = create_app(store, mode=args.mode, local_owner=loopback)
    print(f'HomeMind · {args.mode} · http://{args.host}:{args.port}')
    if not loopback:
        runtime = app.extensions['homemind']
        household = os.getenv('HOMEMIND_HOUSEHOLD', 'local')
        owner = store.get('auth/' + household, 'members', 'owner')
        if owner is None:
            issued = runtime.access.issue(household, 'owner', 'owner', ['*'])
            print('首次管理员令牌（仅显示一次，请妥善保存）：' + issued['token'])
    from core.platform.automation import AutomationRunner
    runner = AutomationRunner(app.extensions['homemind'].automation)
    runner.start()
    try:
        if args.debug and loopback:
            app.run(host=args.host, port=args.port, debug=True, use_reloader=False)
        else:
            from waitress import serve
            serve(app, host=args.host, port=args.port, threads=8, max_request_body_size=12 * 1024 * 1024)
    finally:
        if runner.stop():
            store.close()


def main():
    return run()


if __name__ == '__main__':
    run()
