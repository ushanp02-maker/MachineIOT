import importlib.util
import json
from pathlib import Path
import sqlite3
from types import SimpleNamespace
from datetime import datetime

import pytest

spec = importlib.util.spec_from_file_location("firebase_migrate", Path(__file__).with_name("firebase-migrate.py"))
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)


def test_archive_preserves_telemetry_provenance_and_excludes_credentials():
    uid = "a" * 36
    payload = {"synthetic": False, "sound": {"soundRms": 0.05},
               "status": {"acousticProfile": "inmp441-stereo-24-v1", "credential": "private"},
               "deviceToken": "private"}
    row = dict(device_id=uid, event_id="b" * 36, company_id=uid, machine_id=uid, sequence_number=1,
               measured_at=datetime(2025, 6, 1, 1, 2, 3), ingested_at=datetime(2025, 6, 1, 1, 2, 4),
               synthetic=0, payload=json.dumps(payload), secret_hash="private")
    path, body = migration.archive_record("sensor_readings", row)
    assert path.endswith(uid + ":" + "b" * 36)
    record = json.loads(body)
    assert record["synthetic"] is False
    assert record["measured_at"] == "2025-06-01T01:02:03.000Z"
    assert record["payload"]["status"]["acousticProfile"] == "inmp441-stereo-24-v1"
    assert "private" not in body


def test_snapshot_is_immutable_and_bound_to_target(tmp_path, monkeypatch):
    monkeypatch.setattr(migration, "records", lambda _: iter([("archive/test", '{"ok":1}')]))
    with sqlite3.connect(tmp_path / "archive.sqlite") as state:
        migration.prepare(state, ["project", "https://firebase"], None)
        monkeypatch.setattr(migration, "records", lambda _: pytest.fail("must reuse staged data"))
        migration.prepare(state, ["project", "https://firebase"], None)
        assert state.execute("SELECT COUNT(*) FROM records").fetchone() == (1,)
        with pytest.raises(ValueError, match="another Firebase target"):
            migration.prepare(state, ["different-project", "https://other"], None)


def test_resume_retries_interrupted_batch_with_same_record_keys(tmp_path, monkeypatch):
    destination = {}
    writes = []
    first = True

    class Reference:
        def update(self, data):
            writes.append(set(data))
            destination.update(data)

        def child(self, path):
            return SimpleNamespace(get=lambda: destination[path])

    class InterruptingReference(Reference):
        def child(self, path):
            nonlocal first
            if first:
                first = False
                raise TimeoutError
            return super().child(path)

    monkeypatch.setitem(__import__("sys").modules, "firebase_admin", SimpleNamespace(
        db=SimpleNamespace(reference=lambda *_args, **_kwargs: InterruptingReference())))
    monkeypatch.setattr(migration, "records", lambda _: iter([("archive/tenant/companies/company", '{"ok":1}')]))
    state = tmp_path / "archive.sqlite"
    app = SimpleNamespace(project_id="project", options={"databaseURL": "https://firebase"})
    with pytest.raises(TimeoutError):
        migration.synchronize(state, app, None, 1, False)
    migration.synchronize(state, app, None, 1, False)
    migration.synchronize(state, app, None, 1, True)
    assert len(destination) == 1
    assert len(writes) == 2 and writes[0] == writes[1]
