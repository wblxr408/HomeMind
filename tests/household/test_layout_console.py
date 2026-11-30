"""Acceptance of the console's device control, editable rooms and skill lifecycle."""

import os
from pathlib import Path
import socket
import subprocess
import sys
import time

import pytest


def test_room_assignment_and_device_demonstration_run_from_browser(tmp_path):
    if not os.environ.get("HOMEMIND_BROWSER_ACCEPTANCE"):
        pytest.skip("requires an installed browser and Playwright")
    from playwright.sync_api import Error as BrowserError, sync_playwright

    root = Path(__file__).resolve().parents[2]
    with socket.socket() as address:
        address.bind(("127.0.0.1", 0))
        port = address.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    process = subprocess.Popen(
        [
            os.getenv("HOMEMIND_OPERATOR_PYTHON", sys.executable),
            str(root / "main.py"),
            "--mode",
            "simulated",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--store",
            str(tmp_path / "house.db"),
        ],
        cwd=root,
        env={**os.environ, "PYTHON_DOTENV_DISABLED": "1"},
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge", headless=True)
            page = browser.new_page(viewport=dict(width=1365, height=900))
            try:
                # The visit that performs the workflow is also its initial navigation.
                deadline = time.monotonic() + 30
                while True:
                    try:
                        page.goto(url)
                        break
                    except BrowserError as error:
                        if (
                            process.poll() is not None
                            or time.monotonic() >= deadline
                            or "ERR_CONNECTION_REFUSED" not in str(error)
                        ):
                            raise
                        time.sleep(0.2)
                page.get_by_role("button", name="打开 书桌灯", exact=True).click()
                page.get_by_role("button", name="关闭 书桌灯", exact=True).wait_for()
                page.get_by_role("button", name="编辑户型", exact=True).click()
                page.get_by_label("设备定位", exact=True).select_option("light.desk")
                chooser = page.get_by_label("所属房间", exact=True)
                target = (
                    chooser.locator("option").filter(has_text="客厅").first.get_attribute("value")
                )
                chooser.select_option(target)
                page.get_by_role("button", name="保存户型", exact=True).click()
                page.get_by_text("户型已保存。", exact=True).wait_for()
                devices = page.request.get(url + "/api/v2/devices").json()["data"]
                device = next(d for d in devices if d["id"] == "light.desk")
                assert device["room"] == "客厅" and device["state"]["status"] == "开"
                page.get_by_role("button", name="任务与技能", exact=True).click()
                page.get_by_label("技能名称", exact=True).fill("阅读准备")
                page.get_by_role("checkbox").first.check()
                page.get_by_role("button", name="从演示学习", exact=True).click()
                page.get_by_role("button", name="创建任务", exact=True).click()
                page.get_by_role("dialog").get_by_role(
                    "button", name="创建任务", exact=True
                ).click()
                page.get_by_role("button", name="暂停", exact=True).click()
                page.get_by_role("button", name="恢复", exact=True).click()
                page.get_by_role("button", name="运行", exact=True).click()
                page.get_by_text("已完成", exact=True).first.wait_for()
                task = page.request.get(url + "/api/v2/tasks").json()["data"][0]["value"]
                assert task["next_step"] == 1 and len(task["receipts"]) == 1
                page.get_by_role("button", name="家庭概览", exact=True).click()
                page.get_by_role("button", name="关闭 书桌灯", exact=True).wait_for()
                if os.getenv("HOMEMIND_UI_REVIEW_DIR"):
                    page.screenshot(
                        path=os.path.join(os.environ["HOMEMIND_UI_REVIEW_DIR"], "home-desktop.png")
                    )
                    page.set_viewport_size(dict(width=390, height=844))
                    page.screenshot(
                        path=os.path.join(os.environ["HOMEMIND_UI_REVIEW_DIR"], "home-mobile.png")
                    )
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            finally:
                browser.close()
    finally:
        if process.poll() is None:
            process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)
