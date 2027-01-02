from datetime import datetime
from pathlib import Path
from types import SimpleNamespace

from music_organizer import jellyfin, navidrome


def test_notify_records_last_sync_status(env, monkeypatch):
    from music_organizer import jobs

    monkeypatch.setattr(navidrome, "trigger_rescan", lambda config, paths, full=True: (True, "Navidrome ok"))
    monkeypatch.setattr(jellyfin, "refresh", lambda config, paths: (True, "Jellyfin ok"))
    cfg = env["config"]
    cfg.update({
        "navidrome": {"enabled": True, "rescan_after_fix": True},
        "jellyfin": {"enabled": True, "refresh_after_fix": True},
    })
    messages = jobs.notify_media_servers(cfg, env["paths"])
    assert any("Navidrome" in item for item in messages)
    assert cfg.get("navidrome.last_sync_ok") is True
    assert cfg.get("jellyfin.last_sync_ok") is True
    assert cfg.get("jellyfin.last_sync_at")


class FakeClient:
    def __init__(self, items):
        self.items = items
        self.calls = []

    def get_json(self, url, headers=None, params=None):
        self.calls.append(("GET", url, params))
        return {"Items": self.items}

    def post(self, url, headers=None, data=b"", max_bytes=0):
        self.calls.append(("POST", url, data))
        return b""


def test_jellyfin_refreshes_item_and_upload_base64(env, monkeypatch):
    path = next(env["music"].glob("*.flac"))
    client = FakeClient([
        {
            "Id": "item-1",
            "AlbumId": "album-1",
            "Path": f"/media/home/WU/音乐/{path.name}",
        }
    ])
    monkeypatch.setattr(jellyfin, "_client", lambda config: client)
    monkeypatch.setattr(
        jellyfin.audio,
        "read_cover",
        lambda raw: SimpleNamespace(data=b"fake-jpeg", mime="image/jpeg"),
    )
    cfg = env["config"]
    cfg.update({"jellyfin": {"enabled": True, "url": "http://jellyfin", "api_key": "key", "refresh_after_fix": True}})
    ok, message = jellyfin.refresh_tracks(cfg, env["paths"], [str(path)])
    assert ok, message
    urls = [call[1] for call in client.calls]
    assert any("/Items/item-1/Refresh" in url for url in urls)
    assert any("/Items/item-1/Images/Primary" in url for url in urls)
    assert any("/Items/album-1/Images/Primary" in url for url in urls)


def test_navidrome_trigger_uses_full_scan(env, monkeypatch):
    calls = []

    class Client:
        def get_json(self, url, headers=None, params=None):
            calls.append((url, params))
            return {"subsonic-response": {"status": "ok"}}

    monkeypatch.setattr(navidrome, "_client", lambda config: Client())
    cfg = env["config"]
    cfg.update({"navidrome": {"enabled": True, "url": "http://navidrome:4533", "username": "u", "password": "p"}})
    ok, message = navidrome.trigger_rescan(cfg, env["paths"], full=True)
    assert ok, message
    assert calls and calls[0][1].get("fullScan") == "true"


def _navidrome_cfg(env, **extra):
    cfg = env["config"]
    cfg.update({
        "navidrome": {
            "enabled": True, "url": "http://navidrome:4533", "username": "u", "password": "p",
            **extra,
        },
    })
    return cfg


def test_navidrome_ensure_sync_healthy_skips_rescan(env, monkeypatch):
    cfg = _navidrome_cfg(env)
    calls = []
    monkeypatch.setattr(navidrome, "_library_total", lambda paths: 10)
    monkeypatch.setattr(navidrome, "_sqlite_integrity", lambda config, info=None: True)
    monkeypatch.setattr(navidrome, "scan_status", lambda config, paths=None: {"scanning": False, "count": 10, "error": ""})
    monkeypatch.setattr(navidrome, "trigger_rescan", lambda config, paths, full=True: calls.append("scan") or (True, "ok"))
    ok, message = navidrome.ensure_sync(cfg, env["paths"])
    assert ok and "10" in message, message
    assert not calls


def test_navidrome_ensure_sync_rescans_when_counts_differ(env, monkeypatch):
    cfg = _navidrome_cfg(env)
    scans = []
    monkeypatch.setattr(navidrome, "_library_total", lambda paths: 10)
    monkeypatch.setattr(navidrome, "scan_status", lambda config, paths=None: {"scanning": False, "count": 8, "error": ""})
    monkeypatch.setattr(navidrome, "_sqlite_integrity", lambda config, info=None: True)

    def fake_wait(config, paths=None, full=True, timeout=180.0):
        scans.append(full)
        return {"scanning": False, "count": 10, "error": ""}, ""

    monkeypatch.setattr(navidrome, "_trigger_and_wait", fake_wait)
    ok, message = navidrome.ensure_sync(cfg, env["paths"])
    assert ok, message
    assert scans == [True]
    assert "曲库 10 首 / Navidrome 10 首" in message, message


def test_navidrome_ensure_sync_repairs_malformed_database(env, monkeypatch):
    cfg = _navidrome_cfg(env)
    repaired = []
    scans = []
    monkeypatch.setattr(navidrome, "_library_total", lambda paths: 10)
    monkeypatch.setattr(
        navidrome, "scan_status",
        lambda config, paths=None: {"scanning": False, "count": 8, "error": "persisting album x: database disk image is malformed"},
    )
    monkeypatch.setattr(navidrome, "_sqlite_integrity", lambda config, info=None: False)
    monkeypatch.setattr(navidrome, "repair_database", lambda config: repaired.append(True) or (True, "已自动修复数据库"))

    def fake_wait(config, paths=None, full=True, timeout=180.0):
        scans.append(full)
        return {"scanning": False, "count": 10, "error": ""}, ""

    monkeypatch.setattr(navidrome, "_trigger_and_wait", fake_wait)
    ok, message = navidrome.ensure_sync(cfg, env["paths"])
    assert ok, message
    assert repaired == [True]
    assert scans == [True]
    assert "已自动修复" in message, message


def test_navidrome_ensure_sync_repair_cooldown(env, monkeypatch):
    cfg = _navidrome_cfg(env, last_repair_attempt_at=datetime.now().isoformat(timespec="seconds"))
    repaired = []
    monkeypatch.setattr(navidrome, "_library_total", lambda paths: 10)
    monkeypatch.setattr(
        navidrome, "scan_status",
        lambda config, paths=None: {"scanning": False, "count": 8, "error": "database disk image is malformed"},
    )
    monkeypatch.setattr(navidrome, "_sqlite_integrity", lambda config, info=None: False)
    monkeypatch.setattr(navidrome, "repair_database", lambda config: repaired.append(True) or (True, "repaired"))
    ok, message = navidrome.ensure_sync(cfg, env["paths"])
    assert not ok
    assert "10 分钟" in message, message
    assert not repaired


def test_navidrome_repair_database_uses_dump_and_backup(env, monkeypatch):
    cfg = _navidrome_cfg(env)
    commands = []

    class Proc:
        returncode = 0
        stdout = "REPAIRED_BY_DUMP 845"
        stderr = ""

    def fake_run(cmd, **kwargs):
        commands.append(cmd)
        return Proc()

    monkeypatch.setattr(navidrome, "_container_info", lambda config: ({
        "docker": "/usr/bin/docker", "container": "wu-navidrome",
        "image": "deluan/navidrome:latest", "running": True,
        "data_dir": "/data", "db_path": "/data/navidrome.db",
        "source": "/opt/wuapps/navidrome/data",
    }, ""))
    monkeypatch.setattr(navidrome.subprocess, "run", fake_run)
    monkeypatch.setattr(navidrome, "_wait_api_ready", lambda config, timeout=60.0: True)
    ok, message = navidrome.repair_database(cfg)
    assert ok, message
    assert any(cmd[:2] == ["/usr/bin/docker", "stop"] for cmd in commands)
    repair_run = next(cmd for cmd in commands if cmd[1:3] == ["run", "--rm"])
    script = " ".join(str(part) for part in repair_run)
    assert ".dump" in script and "REINDEX" in script and "PRAGMA integrity_check" in script, script
    assert "backup/corrupt-" in script, script
    assert cfg.get("navidrome.last_repair_at")
    assert "已自动备份并修复" in message


def test_navidrome_refreshes_absent_artwork_via_docker(env, monkeypatch):
    commands = []

    class Proc:
        returncode = 0
        stdout = "2 queued"
        stderr = ""

    def fake_run(cmd, **kwargs):
        commands.append(cmd)
        return Proc()

    monkeypatch.setattr(navidrome.shutil, "which", lambda name: "/usr/bin/docker")
    monkeypatch.setattr(navidrome.subprocess, "run", fake_run)
    cfg = env["config"]
    cfg.update({"navidrome": {"enabled": True, "refresh_artwork": True, "container": "wu-navidrome"}})
    ok, message = navidrome.refresh_missing_artwork(cfg, env["paths"])
    assert ok, message
    assert any("artwork" in command and "reprocess" in command for command in commands)


def test_navidrome_remaps_missing_by_title_artist(env, monkeypatch):
    from music_organizer import db

    track = next(t for t in db.all_tracks(env["paths"]) if t.get("title") and t.get("artist"))
    missing = [{
        "id": "missing-1",
        "title": track["title"],
        "artist": track["artist"],
        "album": track["album"],
        "path": "旧目录/old.flac",
    }]
    commands = []

    class Proc:
        def __init__(self, stdout="", returncode=0):
            self.stdout = stdout
            self.stderr = ""
            self.returncode = returncode

    def fake_run(cmd, **kwargs):
        commands.append(cmd)
        if "missing" in cmd and "list" in cmd:
            import json
            return Proc(json.dumps(missing))
        return Proc("ok")

    monkeypatch.setattr(navidrome.shutil, "which", lambda name: "/usr/bin/docker")
    monkeypatch.setattr(navidrome.subprocess, "run", fake_run)
    monkeypatch.setattr(navidrome, "scan_status", lambda config: {"scanning": False})
    cfg = env["config"]
    cfg.update({"navidrome": {"enabled": True, "remap_missing": True, "container": "wu-navidrome"}})
    ok, message = navidrome.remap_missing_files(cfg, env["paths"])
    assert ok, message
    assert "成功 1" in message, (message, commands, track)
    assert any("missing" in command and "fix" in command for command in commands)


def test_cover_image_hosts_and_kuwo_cover_path(monkeypatch):
    from music_organizer.providers import is_allowed_image_url
    from music_organizer.providers.base import TrackQuery
    from music_organizer.providers.kuwo import KuwoCoverProvider

    assert is_allowed_image_url("https://imge.kugou.com/stdmusic/400/cover.jpg")
    assert is_allowed_image_url("https://y.qq.com/music/photo_new/test.jpg")

    provider = KuwoCoverProvider()
    monkeypatch.setattr(
        provider,
        "_search_songs",
        lambda query, limit: [
            {
                "MUSICRID": "MUSIC_1",
                "SONGNAME": "阿曦",
                "ARTIST": "奥杰阿格",
                "ALBUM": "阿曦",
                "DURATION": "197",
                "web_albumpic_short": "120/500/s4s36/56/121099443.jpg",
            }
        ],
    )
    hits = provider.search(TrackQuery(path="x.flac", title="阿曦", artist="奥杰阿格"), limit=5)
    assert len(hits) == 1
    assert hits[0].url == "http://img1.kwcdn.kuwo.cn/star/albumcover/500/s4s36/56/121099443.jpg"
