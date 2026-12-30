"""外接存储浏览、智能复制和后台传输测试。"""

from __future__ import annotations

import shutil
import threading
import time
from pathlib import Path

import pytest

from music_organizer import audio, storage


def _wait(transfer_id: str, timeout: float = 15.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        record = storage.get_transfer(transfer_id)
        if record and record["status"] in ("done", "done_with_errors", "error", "cancelled"):
            return record
        time.sleep(0.03)
    raise AssertionError("传输任务超时")


@pytest.fixture()
def external(tmp_path, monkeypatch):
    root = tmp_path / "USB"
    root.mkdir()
    monkeypatch.setenv("MORG_EXTERNAL_ROOTS", str(root))
    monkeypatch.setattr(storage.jobs, "start_scan", lambda *args, **kwargs: "test-scan")
    return root


@pytest.fixture()
def service(env):
    return storage.StorageService(env["config"], env["paths"])


def _write(path: Path, data: bytes) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def test_scan_and_browse_external_storage(external, service):
    devices = storage.list_devices()
    device = next(item for item in devices if Path(item["path"]) == external.resolve())
    assert device["size"] > 0
    assert device["free"] >= 0

    _write(external / "歌曲" / "晴天.flac", b"audio")
    _write(external / "readme.txt", b"hello")
    listing = service.list_dir(str(external))
    assert listing["path"] == str(external.resolve())
    assert [item["name"] for item in listing["entries"]] == ["歌曲", "readme.txt"]
    assert listing["breadcrumbs"][0]["path"] == str(external.resolve())
    assert listing["disk"]["total"] > 0

    nested = service.list_dir(str(external / "歌曲"))
    assert nested["entries"][0]["name"] == "晴天.flac"
    assert [crumb["name"] for crumb in nested["breadcrumbs"]] == [external.name, "歌曲"]

    filtered = service.list_dir(str(external), query="read")
    assert [item["name"] for item in filtered["entries"]] == ["readme.txt"]
    sorted_listing = service.list_dir(str(external), sort="size")
    assert [item["name"] for item in sorted_listing["entries"]] == ["歌曲", "readme.txt"]

    created = service.mkdir(str(external), "新建文件夹")
    assert Path(created["path"]).is_dir()
    renamed = service.rename(str(external / "readme.txt"), "说明.txt")
    assert Path(renamed["path"]).is_file()
    removed = service.delete([str(external / "新建文件夹")])
    assert removed["count"] == 1

    with pytest.raises(storage.StorageError):
        service.resolve_external("/etc/passwd")
    with pytest.raises(storage.StorageError):
        service.list_dir(str(external.parent))


def test_safely_ejected_device_is_still_listed(external, monkeypatch):
    ejected = {
        "id": "ejected:/dev/sdz1",
        "name": "TESTUSB",
        "label": "TESTUSB",
        "path": "",
        "mounted": False,
        "device": "/dev/sdz1",
        "filesystem": "ntfs",
        "size": 64 * 1024 * 1024,
        "used": 0,
        "free": 0,
        "can_eject": False,
        "can_mount": True,
    }
    monkeypatch.setattr(storage, "_unmounted_external_devices", lambda: [ejected])
    devices = storage.list_devices()
    found = next(item for item in devices if item.get("device") == "/dev/sdz1")
    assert found["mounted"] is False
    assert found["can_mount"] is True
    assert found["path"] == ""


def test_mount_requires_an_ejected_device(service, monkeypatch):
    monkeypatch.setattr(storage, "list_devices", lambda: [])
    with pytest.raises(storage.StorageError, match="已安全弹出"):
        service.mount("/dev/sdz1")


def test_whole_library_export_creates_target_and_skips_duplicates(env, external, service):
    dest = external / "音乐"
    plan = service.plan(
        [{"scope": "local", "path": ""}],
        "external",
        str(dest),
        strategy="skip",
    )
    assert plan["files"] == 3
    assert not dest.exists()
    # 整个音乐库直接放到目标目录，不再套一层音乐库目录名。
    assert {Path(task["target"]).parent for task in plan["tasks"] if not task.get("directory")} == {dest.resolve()}

    transfer_id = service.start_transfer(plan)
    record = _wait(transfer_id)
    assert record["status"] == "done"
    assert record["errors"] == []
    assert record["percent"] == 100
    assert record["done_bytes"] == record["total_bytes"]
    assert (dest / "plain.mp3").is_file()
    assert (dest / "晴天 - 周杰伦.flac").is_file()
    assert len(list(dest.glob("*"))) == 3

    duplicate = service.plan(
        [{"scope": "local", "path": ""}],
        "external",
        str(dest),
        strategy="skip",
    )
    assert duplicate["files"] == 0
    assert len(duplicate["skipped"]) == 3

    renamed = service.plan(
        [{"scope": "local", "path": ""}],
        "external",
        str(dest),
        strategy="rename",
    )
    assert renamed["files"] == 3
    assert any(Path(task["target"]).name == "晴天 - 周杰伦 (2).flac" for task in renamed["tasks"])

    overwrite = service.plan(
        [{"scope": "local", "path": "plain.mp3"}],
        "external",
        str(dest),
        strategy="overwrite",
        mode="copy",
    )
    assert overwrite["files"] == 1
    assert Path(overwrite["tasks"][0]["target"]) == (dest / "plain.mp3").resolve()

    transfer_id = service.start_transfer(renamed)
    record = _wait(transfer_id)
    assert record["status"] == "done"
    assert len(list(dest.glob("*"))) == 6


def test_audio_only_filter_and_in_batch_duplicate(env, external, service):
    source = external / "待导入"
    audio = _write(source / "新歌.flac", b"x" * 2048)
    _write(source / "新歌.lrc", b"[00:01.00]test")
    _write(source / "cover.jpg", b"image")
    _write(source / "readme.txt", b"ignore me")
    _write(source / "副本" / "01 新歌.flac", audio.read_bytes())
    dest = external / "导入结果"
    plan = service.plan(
        [{"scope": "external", "path": str(source)}],
        "external",
        str(dest),
        strategy="skip",
        audio_only=True,
    )
    names = sorted(Path(task["target"]).name for task in plan["tasks"] if not task.get("directory"))
    assert names == ["cover.jpg", "新歌.flac", "新歌.lrc"]
    assert sum(1 for item in plan["skipped"] if item["name"].endswith(".flac")) == 1
    assert any(item["name"] == "readme.txt" for item in plan["skipped"])
    assert all("readme.txt" not in str(task["target"]) for task in plan["tasks"])


def test_companions_follow_song_skip_and_rename(external, service):
    source = external / "专辑"
    _write(source / "歌.flac", b"audio")
    _write(source / "歌.lrc", b"lyrics")
    _write(source / "歌.jpg", b"cover")
    dest = external / "备份"

    first = service.plan(
        [{"scope": "external", "path": str(source)}],
        "external",
        str(dest),
        strategy="skip",
    )
    assert first["files"] == 3
    assert _wait(service.start_transfer(first))["status"] == "done"

    # 第二次选择“保留两份”：歌曲、歌词、封面都要一起使用 (2) 新名字。
    second = service.plan(
        [{"scope": "external", "path": str(source)}],
        "external",
        str(dest),
        strategy="rename",
    )
    target_names = sorted(Path(task["target"]).name for task in second["tasks"])
    assert target_names == ["歌 (2).flac", "歌 (2).jpg", "歌 (2).lrc"]
    assert _wait(service.start_transfer(second))["status"] == "done"

    # 第三次选择“跳过重复”：歌曲已存在时，歌词封面也不能留下孤儿文件。
    third = service.plan(
        [{"scope": "external", "path": str(source)}],
        "external",
        str(dest),
        strategy="skip",
    )
    assert third["files"] == 0
    assert len(third["skipped"]) == 3
    assert any(item["reason"] == "关联歌曲已跳过" for item in third["skipped"])


def test_folder_copy_and_move_cleanup(external, service):
    source = external / "演出"
    _write(source / "CD1" / "01 晴天.flac", b"one")
    _write(source / "cover.jpg", b"cover")
    (source / "空文件夹").mkdir()
    dest = external / "备份"
    plan = service.plan(
        [{"scope": "external", "path": str(source)}],
        "external",
        str(dest),
        strategy="skip",
        mode="copy",
    )
    assert (dest / "演出" / "CD1" / "01 晴天.flac") in [Path(task["target"]) for task in plan["tasks"]]
    assert any(task.get("directory") for task in plan["tasks"])
    record = _wait(service.start_transfer(plan))
    assert record["status"] == "done"
    assert (dest / "演出" / "CD1" / "01 晴天.flac").is_file()
    assert (dest / "演出" / "空文件夹").is_dir()

    moving = external / "要移动"
    _write(moving / "Sub" / "song.flac", b"move me")
    (moving / "Empty").mkdir()
    plan = service.plan(
        [{"scope": "external", "path": str(moving)}],
        "external",
        str(external / "移动后"),
        strategy="skip",
        mode="move",
    )
    record = _wait(service.start_transfer(plan))
    assert record["status"] == "done"
    assert (external / "移动后" / "要移动" / "Sub" / "song.flac").is_file()
    assert not moving.exists()

    with pytest.raises(storage.StorageError):
        service.plan(
            [{"scope": "external", "path": str(external / "演出")}],
            "external",
            str(external / "演出" / "内部"),
            mode="move",
        )


def test_eject_rejects_nonblock_and_active_transfers(external, service, monkeypatch):
    root = external / "USB"
    root.mkdir()
    monkeypatch.setattr(
        storage,
        "list_devices",
        lambda: [{"path": str(root), "name": "USB", "label": "USB", "can_eject": False}],
    )
    with pytest.raises(storage.StorageError, match="块设备"):
        service.eject(str(root))

    monkeypatch.setattr(
        storage,
        "list_devices",
        lambda: [{"path": str(root), "name": "USB", "label": "USB", "can_eject": True}],
    )
    active = {
        "id": "active-1",
        "status": "running",
        "dest": {"scope": "external", "path": str(root / "音乐")},
        "source_paths": [],
    }
    monkeypatch.setattr(storage, "TRANSFERS", {"active-1": active})
    assert storage.active_transfer_using(root)["id"] == "active-1"
    with pytest.raises(storage.StorageError, match="传输任务"):
        service.eject(str(root))


def test_external_storage_api_flow(env, external, monkeypatch):
    monkeypatch.setattr(storage.jobs, "start_scan", lambda *args, **kwargs: "test-scan")
    client = env["client"]

    devices = client.get("/api/storage/devices").get_json()
    assert devices["ok"] is True
    assert any(Path(item["path"]) == external.resolve() for item in devices["devices"])

    _write(external / "试听" / "test.mp3", b"abc123")
    listing = client.get("/api/storage/list", query_string={"path": str(external / "试听")}).get_json()
    assert listing["ok"] is True
    assert listing["entries"][0]["name"] == "test.mp3"
    assert listing["entries"][0]["kind"] == "audio"
    download = client.get("/api/storage/download", query_string={"path": str(external / "试听" / "test.mp3")})
    assert download.status_code == 200
    assert download.data == b"abc123"

    preview = client.post("/api/storage/transfer/preview", json={
        "sources": [{"scope": "local", "path": ""}],
        "dest_scope": "external",
        "dest_path": str(external / "音乐"),
        "strategy": "skip",
    }).get_json()
    assert preview["ok"] is True
    assert preview["files"] == 3

    started = client.post("/api/storage/transfer", json={
        "sources": [{"scope": "local", "path": ""}],
        "dest_scope": "external",
        "dest_path": str(external / "音乐"),
        "strategy": "skip",
        "mode": "copy",
    }).get_json()
    assert started["ok"] is True and started["transfer_id"]
    record = _wait(started["transfer_id"])
    status = client.get(f"/api/storage/transfer/{started['transfer_id']}").get_json()["transfer"]
    assert status["status"] == "done"
    for field in ("percent", "done_bytes", "total_bytes", "speed", "eta", "total_files", "done_files"):
        assert field in status
    assert (external / "音乐" / "plain.mp3").is_file()

    # 把整个 U 盘再导入音乐库：同名同大小歌曲全部智能跳过。
    imported = client.post("/api/storage/transfer", json={
        "sources": [{"scope": "external", "path": str(external / "音乐")}],
        "dest_scope": "local",
        "dest_path": "",
        "strategy": "skip",
        "mode": "copy",
    }).get_json()
    assert imported["ok"] is True
    assert imported["transfer_id"] == ""
    assert imported["plan"]["skipped"] >= 3

    denied = client.get("/api/storage/list", query_string={"path": "/etc"})
    assert denied.status_code == 400


def test_cancel_queued_transfer_via_api(env, external, monkeypatch):
    started = threading.Event()
    release = threading.Event()
    created_ids = []

    def slow_run(self, transfer_id, plan):
        started.set()
        release.wait(10)
        with storage._TRANSFER_LOCK:
            record = storage.TRANSFERS.get(transfer_id)
            if record is not None:
                record.update(status="done", finished=time.time())

    monkeypatch.setattr(storage.StorageService, "_run_transfer", slow_run)
    client = env["client"]
    payload = {
        "sources": [{"scope": "local", "path": ""}],
        "dest_scope": "external",
        "dest_path": str(external / "cancelled-test"),
        "strategy": "skip",
        "mode": "copy",
        "label": "测试传输",
    }
    try:
        first = client.post("/api/storage/transfer", json=payload).get_json()
        created_ids.append(first["transfer_id"])
        assert started.wait(5), "第一个传输没有开始"

        second = client.post("/api/storage/transfer", json=payload).get_json()
        created_ids.append(second["transfer_id"])
        queued = storage.get_transfer(second["transfer_id"])
        assert queued and queued["status"] == "queued"
        assert queued["label"] == "测试传输"

        cancelled = client.post(f"/api/storage/transfer/{second['transfer_id']}/cancel", json={})
        assert cancelled.status_code == 200
        body = cancelled.get_json()
        assert body["ok"] is True
        assert body["transfer"]["status"] == "cancelled"
        assert body["transfer"]["cancelled"] is True

        listing = client.get("/api/storage/transfers").get_json()
        found = next(item for item in listing["items"] if item["id"] == second["transfer_id"])
        assert found["status"] == "cancelled"
        assert found["label"] == "测试传输"

        missing = client.post("/api/storage/transfer/not-exist/cancel", json={})
        assert missing.status_code == 400
    finally:
        release.set()
        deadline = time.time() + 5
        if created_ids:
            while time.time() < deadline:
                record = storage.get_transfer(created_ids[0])
                if not record or record["status"] == "done":
                    break
                time.sleep(0.02)
        with storage._TRANSFER_LOCK:
            for transfer_id in created_ids:
                storage.TRANSFERS.pop(transfer_id, None)


def test_cancel_running_transfer_sets_stop_flag(env):
    transfer_id = "running-cancel-test"
    with storage._TRANSFER_LOCK:
        storage.TRANSFERS[transfer_id] = {
            "id": transfer_id,
            "status": "running",
            "created": time.time(),
            "finished": 0.0,
            "total_files": 1,
            "done_files": 0,
            "total_bytes": 1024,
            "done_bytes": 0,
            "percent": 0,
            "speed": 0,
            "eta": 0,
            "errors": [],
            "current": "",
        }
    try:
        record = storage.cancel_transfer(transfer_id)
        assert record is not None
        assert record["status"] == "running"
        assert record["cancelled"] is True
        assert record["cancel_requested"] > 0
        # 重复点击终止应保持幂等，不会报错或丢失标记。
        again = storage.cancel_transfer(transfer_id)
        assert again is not None
        assert again["status"] == "running"
        assert again["cancelled"] is True
    finally:
        with storage._TRANSFER_LOCK:
            storage.TRANSFERS.pop(transfer_id, None)


def test_import_auto_classifies_into_existing_artist_album_and_skips_existing(env, external, service):
    album_dir = env["music"] / "周杰伦" / "叶惠美"
    album_dir.mkdir(parents=True, exist_ok=True)
    source_dir = external / "WU音乐" / "01-周杰伦" / "叶惠美"
    source_dir.mkdir(parents=True, exist_ok=True)

    # 内容与曲库已有歌曲相同但改了文件名：应通过标签身份被识别并跳过。
    shutil.copy2(env["music"] / "晴天 - 周杰伦.flac", source_dir / "晴天副本.flac")
    new_song = source_dir / "全新歌曲.flac"
    shutil.copy2(env["music"] / "晴天 - 周杰伦.flac", new_song)
    audio.update_media(new_song, tags={"title": "全新歌曲", "artist": "周杰伦", "album": "叶惠美"})

    plan = service.plan(
        [{"scope": "external", "path": str(source_dir)}],
        "local",
        "",
        strategy="skip",
        mode="copy",
        audio_only=False,
        auto_classify=True,
        classify_mode="artist_album",
        only_existing=True,
    )
    targets = [Path(task["target"]) for task in plan["tasks"] if not task.get("directory")]
    assert album_dir / "全新歌曲.flac" in targets, targets
    assert all("WU音乐" not in str(target) for target in targets), targets
    assert not any(task.get("directory") for task in plan["tasks"])
    assert any("晴天副本.flac" in item["name"] and "已有" in item["reason"] for item in plan["skipped"]), plan["skipped"]
    assert plan["auto_classify"] is True


def test_host_folder_import_creates_classified_folders_and_skips_existing(env, service):
    source_dir = env["music"].parent / "G-WU音乐"
    source_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(env["music"] / "晴天 - 周杰伦.flac", source_dir / "晴天副本.flac")
    new_song = source_dir / "新歌.flac"
    shutil.copy2(env["music"] / "晴天 - 周杰伦.flac", new_song)
    audio.update_media(new_song, tags={"title": "新歌", "artist": "新歌手", "album": "新专辑"})

    plan = service.plan(
        [{"scope": "host", "path": str(source_dir)}],
        "local",
        "",
        strategy="skip",
        mode="copy",
        audio_only=False,
        auto_classify=True,
        classify_mode="artist_album",
        only_existing=False,
    )
    targets = [Path(task["target"]) for task in plan["tasks"] if not task.get("directory")]
    assert env["music"] / "新歌手" / "新专辑" / "新歌.flac" in targets, targets
    assert any("晴天副本.flac" in item["name"] and "已有" in item["reason"] for item in plan["skipped"]), plan["skipped"]
