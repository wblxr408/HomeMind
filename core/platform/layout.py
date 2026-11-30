"""Household floor-plan coordinates are separate from camera image coordinates."""
import math
from .access import AccessDenied


def coordinate(value, low=0, high=100):
    if type(value) not in (int, float) or not math.isfinite(value) or not low <= value <= high:
        raise ValueError('户型坐标必须是 0–100 的有限数值')
    return value


def save_layout(runtime, principal, data):
    principal = runtime.access.require(principal, owner=True)
    if '*' not in principal.devices:
        raise AccessDenied('editing the shared floorplan requires a full-house device grant')
    rooms, devices = data.get('rooms'), data.get('devices')
    if not isinstance(rooms, list) or len(rooms) > 50 or not isinstance(devices, dict) or len(devices) > 500:
        raise ValueError('户型最多包含 50 个房间和 500 个设备')
    seen, normalized = set(), []
    for room in rooms:
        if not isinstance(room, dict):
            raise ValueError('room must be an object')
        key, label = room.get('id'), room.get('name')
        if not isinstance(key, str) or not 1 <= len(key) <= 64 or key in seen or not isinstance(label, str) or not 1 <= len(label) <= 80:
            raise ValueError('房间需要唯一编号和名称')
        x, y = coordinate(room.get('x')), coordinate(room.get('y'))
        width, height = coordinate(room.get('width'), 1), coordinate(room.get('height'), 1)
        if x + width > 100 or y + height > 100:
            raise ValueError('房间需要位于户型范围内')
        seen.add(key)
        normalized.append({'id': key, 'name': label, 'x': x, 'y': y, 'width': width, 'height': height})
    known = {d['id'] for d in runtime.devices(principal)}
    mapped = {}
    for key, position in devices.items():
        if key not in known or not isinstance(position, dict) or position.get('room') not in seen:
            raise ValueError('只能将已发现的设备绑定至现有房间')
        mapped[key] = {'room': position['room'], 'x': coordinate(position.get('x')), 'y': coordinate(position.get('y'))}
    return runtime.store.put(principal.shared_scope, 'layout', 'floorplan', {'rooms': normalized, 'devices': mapped},
                             data.get('expected_revision', 0))
