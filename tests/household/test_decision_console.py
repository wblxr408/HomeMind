import os
import threading

import pytest
from core.platform.store import Store


def test_member_chooses_private_reminder_judgment_in_browser(tmp_path):
    if not os.environ.get("HOMEMIND_BROWSER_ACCEPTANCE"):
        pytest.skip("requires Playwright and Edge")
    from playwright.sync_api import sync_playwright, TimeoutError as BrowserTimeout
    from werkzeug.serving import make_server
    from web.api_v2 import create_app

    store = Store(tmp_path / "house.db")
    app = create_app(store=store)
    runtime = app.extensions["homemind"]
    principal = runtime.local_principal()
    server = make_server("127.0.0.1", 0, app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge", headless=True)
            try:
                page = browser.new_page()
                page.goto(f"http://127.0.0.1:{server.server_port}")
                page.get_by_role("button", name="智能工具", exact=True).click()
                try:
                    page.get_by_label("工具类别").select_option("decision")
                    page.get_by_label("判断用途", exact=True).select_option(
                        "interruptibility", timeout=1800
                    )
                    page.get_by_label("判断内容", exact=True).fill("正在开会，请稍后提醒")
                    page.get_by_role("button", name="获取判断", exact=True).click()
                    page.get_by_role("heading", name="判断结果", exact=True).wait_for()
                except BrowserTimeout:
                    pass
                evidence = [
                    e for e in store.events(principal.scope) if e["kind"] == "decision.made"
                ]
                assert len(evidence) == 1
                assert (
                    evidence[0]["payload"]["kind"] == "bool"
                    and evidence[0]["payload"]["route"] != "cloud"
                )
            finally:
                browser.close()
    finally:
        server.shutdown()
        thread.join()
        server.server_close()
        store.close()
