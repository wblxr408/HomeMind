"""Run with HOMEMIND_BROWSER_ACCEPTANCE=1 and a local Edge installation."""

import os
import threading

import pytest
from core.platform.store import Store


def test_member_can_save_correct_and_undo_private_memory_from_console(tmp_path):
    if not os.getenv("HOMEMIND_BROWSER_ACCEPTANCE"):
        pytest.skip("requires an installed browser and Playwright")
    from playwright.sync_api import sync_playwright, TimeoutError as BrowserTimeout
    from werkzeug.serving import make_server
    from web.api_v2 import create_app

    store = Store(tmp_path / "family.sqlite")
    app = create_app(store=store, local_owner=True)
    runtime = app.extensions["homemind"]
    principal = runtime.local_principal()
    server = make_server("127.0.0.1", 0, app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(channel="msedge", headless=True)
            page = browser.new_page(viewport={"width": 1365, "height": 850})
            try:
                page.goto(
                    f"http://127.0.0.1:{server.server_port}" + os.getenv("HOMEMIND_UI_ENTRY", "/")
                )
                try:
                    page.get_by_role("button", name="家庭记忆", exact=True).click(timeout=4000)
                    page.get_by_label("记忆名称", exact=True).fill("阅读照明")
                    page.get_by_label("记忆内容", exact=True).fill("暖白")
                    page.get_by_role("button", name="保存记忆", exact=True).click()
                    page.get_by_role("button", name="编辑 阅读照明", exact=True).wait_for()
                except BrowserTimeout:
                    pass
                memory = runtime.evolution.recall(principal.scope, principal.member, "阅读照明")
                assert memory and memory["value"] == "暖白"
                page.get_by_role("button", name="编辑 阅读照明", exact=True).click()
                page.get_by_label("记忆内容", exact=True).fill("深夜调暗")
                page.get_by_role("button", name="保存记忆", exact=True).click()
                page.get_by_text("深夜调暗", exact=True).first.wait_for()
                page.reload()
                page.get_by_role("button", name="家庭记忆", exact=True).click()
                page.get_by_role("button", name="撤销 阅读照明", exact=True).click()
                page.get_by_text("暖白", exact=True).first.wait_for()
                assert (
                    runtime.evolution.recall(principal.scope, principal.member, "阅读照明")["value"]
                    == "暖白"
                )
                page.get_by_role("button", name="撤销 阅读照明", exact=True).click()
                page.get_by_text("暂时没有记忆。可以先记录一个常用偏好。", exact=True).wait_for()
                page.get_by_label("记忆名称", exact=True).fill("阅读照明")
                page.get_by_label("记忆内容", exact=True).fill("柔光")
                with page.expect_response(
                    lambda r: r.url.endswith("/api/v2/memory") and r.request.method == "POST"
                ):
                    page.get_by_role("button", name="保存记忆", exact=True).click()
                restored = runtime.evolution.recall(principal.scope, principal.member, "阅读照明")
                assert restored and restored["value"] == "柔光"
            finally:
                browser.close()
    finally:
        server.shutdown()
        thread.join()
        server.server_close()
        store.close()
