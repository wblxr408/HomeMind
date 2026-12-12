from core.platform.access import Access
from core.platform.store import Store
from web.api_v2 import create_app


def test_apply_brookfield_and_locate_desk(tmp_path):
    store = Store(tmp_path / "home.db")
    token = Access(store).issue("home", "alice", "owner", ["*"])["token"]
    headers = {"Authorization": "Bearer " + token}
    client = create_app(store, local_owner=False).test_client()
    rooms = client.get("/assets/brookfield.json").get_json(silent=True) or []
    assert isinstance(rooms, list), "case must return editable rooms"
    assert {r["name"] for r in rooms} >= {"书房", "主卧", "次卧", "主卫", "客卫", "休闲阳台", "洗衣阳台"}
    study = next(r for r in rooms if r["name"] == "书房")
    plan = dict(rooms=rooms, devices={"light.desk": dict(room=study["id"], x=50, y=60)})
    assert client.put("/api/v2/layout", headers=headers, json=plan).status_code == 200
    assert client.get("/api/v2/layout", headers=headers).json["data"]["value"] == plan
    devices = client.get("/api/v2/devices", headers=headers).json["data"]
    assert next(d for d in devices if d["id"] == "light.desk")["room"] == "书房"
