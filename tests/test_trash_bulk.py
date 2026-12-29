"""回收站容量统计、永久删除与清空测试。"""

from __future__ import annotations

from pathlib import Path

from conftest import make_cover


def _track(client, filename: str):
    audio = Path(filename)
    items = client.get("/api/tracks?page_size=100").get_json()["items"]
    return next(item for item in items if Path(item["path"]).name == audio.name)


def _trash_one(client, env, track, sidecars: bool = False):
    audio = Path(track["path"])
    if sidecars:
        audio.with_suffix(".lrc").write_text("[00:00.00]测试歌词", encoding="utf-8")
        audio.with_suffix(".jpg").write_bytes(make_cover())
    payload = client.post(f"/api/tracks/{track['id']}/trash").get_json()
    assert payload["ok"] is True
    return payload


def test_trash_count_size_permanent_delete_and_restore(env, monkeypatch):
    client = env["client"]
    monkeypatch.setattr(
        "music_organizer.web.api.jobs.start_scan",
        lambda *args, **kwargs: "test-scan",
    )
    track = _track(client, "晴天 - 周杰伦.flac")
    _trash_one(client, env, track, sidecars=True)

    data = client.get("/api/trash").get_json()
    assert data["count"] == 3
    assert len(data["items"]) == 3
    assert data["size"] == sum(item["size"] for item in data["items"])
    assert data["size"] > 0

    target = data["items"][0]
    removed = client.post("/api/trash/delete", json={"items": [target["id"]]}).get_json()
    assert removed["ok"] is True
    assert len(removed["removed"]) == 1
    assert removed["errors"] == []
    assert removed["count"] == 2

    after = client.get("/api/trash").get_json()
    assert after["count"] == 2
    assert after["size"] == data["size"] - target["size"]
    assert all(item["id"] != target["id"] for item in after["items"])

    restored = client.post("/api/trash/restore", json={"items": [item["id"] for item in after["items"]]}).get_json()
    assert restored["ok"] is True
    assert len(restored["restored"]) == 2
    assert restored["errors"] == []
    for item in restored["restored"]:
        assert Path(item["path"]).is_file()
    empty = client.get("/api/trash").get_json()
    assert empty["count"] == 0
    assert empty["size"] == 0
    assert empty["items"] == []


def test_clear_trash_removes_everything(env):
    client = env["client"]
    first = _track(client, "晴天 - 周杰伦.flac")
    second = _track(client, "七里香 - 周杰伦.flac")
    _trash_one(client, env, first, sidecars=True)
    _trash_one(client, env, second)

    before = client.get("/api/trash").get_json()
    assert before["count"] == 4
    assert before["size"] == sum(item["size"] for item in before["items"])

    cleared = client.post("/api/trash/clear", json={}).get_json()
    assert cleared["ok"] is True
    assert cleared["removed"] == 4
    assert cleared["size"] == before["size"]

    after = client.get("/api/trash").get_json()
    assert after["count"] == 0
    assert after["size"] == 0
    assert after["items"] == []
    assert not any(item.is_file() for item in env["paths"].trash_dir.rglob("*"))

    empty_selection = client.post("/api/trash/delete", json={"items": []})
    assert empty_selection.status_code == 400
