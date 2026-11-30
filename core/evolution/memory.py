from uuid import uuid4

from .common import encode, name, revision, timestamp


class TemporalMemory:
    def __init__(self, store):
        self.store = store

    def _entry(self, scope, member, key):
        collection = "temporal-memory:" + name(member, "member")
        doc = self.store.get(name(scope, "scope"), collection, name(key, "memory key"))
        return collection, doc or {"revision": 0, "value": {"versions": []}}

    def remember(self, scope, member, key, value, source, valid_from=None, valid_until=None, expected_revision=0,
                 mode=None):
        start = timestamp(valid_from)
        end = timestamp(valid_until) if valid_until is not None else None
        mode = mode or ("override" if end else "supersede")
        if mode not in {"override", "supersede"} or (mode == "override" and not end):
            raise ValueError("A temporary override needs an end; use supersede for a correction")
        if end is not None and start >= end:
            raise ValueError("Memory expiry must follow its start")
        if len(encode(value)) > 8192:
            raise ValueError("Memory value exceeds 8192 characters")
        if isinstance(source, dict):
            if not source or len(encode(source)) > 2048:
                raise ValueError("Invalid provenance")
        else:
            name(source, "provenance")
        collection, doc = self._entry(scope, member, key)
        versions = doc["value"]["versions"]
        previous = self._current(doc, start)
        version = {"id": uuid4().hex, "value": value, "source": source, "member": member, "key": key,
                   "valid_from": start, "valid_until": end, "mode": mode, "recorded_at": timestamp(),
                   "supersedes": previous["id"] if previous is not None else None}
        expected = revision(expected_revision)
        result = self.store.put(scope, collection, key, {"versions": [*versions, version]}, expected,
                                event=("memory.corrected", {"member": member, "key": key, "source": source,
                                       "revision": expected + 1, "memory_version": version["id"]}))
        return dict(version, revision=result["revision"])

    def recall(self, scope, member, key, at=None):
        _, doc = self._entry(scope, member, key)
        return self._current(doc, timestamp(at))

    @staticmethod
    def _current(doc, when):
        choices = [(v["valid_from"], i, v) for i, v in enumerate(doc["value"]["versions"])
                   if not v.get("undone_at") and v["valid_from"] <= when]
        for _, _, current in sorted(choices, reverse=True):
            if current["valid_until"] is None or when < current["valid_until"]:
                ends = [v["valid_from"] for v in doc["value"]["versions"] if not v.get("undone_at")
                        and v["valid_from"] > when]
                if current["valid_until"]:
                    ends.append(current["valid_until"])
                return dict(current, valid_until=min(ends, default=None), revision=doc["revision"])
            if current.get("mode", "supersede") == "supersede":
                break
        return None

    def history(self, scope, member, key):
        return self._entry(scope, member, key)[1]

    def memories(self, scope, member, at=None):
        when = timestamp(at)
        collection = "temporal-memory:" + name(member)
        active = []
        for doc in self.store.list(name(scope), collection, limit=10000):
            current = self._current(doc, when)
            if current is not None:
                active.append(dict(current, history=doc["value"]["versions"]))
        return active

    def undo(self, scope, member, key, expected_revision):
        collection, doc = self._entry(scope, member, key)
        target = next((v for v in reversed(doc["value"]["versions"]) if not v.get("undone_at")), None)
        if target is None:
            raise KeyError("No previous memory to undo")
        target["undone_at"] = timestamp()
        expected = revision(expected_revision)
        result = self.store.put(scope, collection, key, doc["value"], expected,
                                event=("memory.undone", {"member": member, "key": key,
                                       "revision": expected + 1, "undone": target["id"]}))
        return {"undone": target["id"], "revision": result["revision"]}

