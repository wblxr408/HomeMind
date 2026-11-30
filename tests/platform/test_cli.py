from core.platform.cli import run_cli
from core.platform.runtime import Runtime
from core.platform.store import Store
from core.platform.access import Access


def test_cli_command_and_followup_share_persistent_execution_state(tmp_path):
    runtime = Runtime(Store(tmp_path / 'home.sqlite3'))
    commands = iter(['打开书桌灯，亮度70%', '关闭它', '/quit'])
    replies = []
    assert run_cli(runtime, read=lambda prompt: next(commands), write=replies.append) == 0
    owner = runtime.local_principal()
    receipts = [e for e in runtime.store.events(owner.scope) if e['kind'] == 'device.completed']
    assert len(receipts) == 2, 'CLI requests must reach the same durable execution service'
    assert receipts[0]['payload']['receipt']['observed']['state']['brightness'] == 70
    assert runtime.backend(owner).read('light.desk')['state']['status'] == '关'


def test_local_owner_can_issue_a_working_lan_token_after_local_use(tmp_path, capsys):
    import main
    store_path = tmp_path / 'house.sqlite3'
    runtime = Runtime(Store(store_path))
    runtime.local_principal()
    try:
        result = main.run(['--store', str(store_path), '--issue-owner-token'])
    except SystemExit:
        result = 'unsupported'
    assert result == 0, 'operator must be able to get a token after implicit local ownership was created'
    token = capsys.readouterr().out.strip().splitlines()[-1]
    principal = Access(runtime.store).authenticate(token)
    assert principal is not None and principal.role == 'owner'
