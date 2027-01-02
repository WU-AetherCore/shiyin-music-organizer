from types import SimpleNamespace

from music_organizer import artists, audio, navidrome


def _cfg(env):
    cfg = env["config"]
    cfg.update({"navidrome": {"enabled": True, "url": "http://navidrome:4533", "username": "u", "password": "p"}})
    return cfg


def test_sync_artist_images_downloads_and_skips_existing(env, monkeypatch):
    cfg = _cfg(env)
    monkeypatch.setattr(navidrome, "_artist_names_from_library", lambda paths: ({"测试歌手"}, {"测试歌手": []}))
    monkeypatch.setattr(navidrome, "_navidrome_artists", lambda config: None)
    monkeypatch.setattr(artists, "fetch_artist_image", lambda name, paths: f"https://img.test/{name}.jpg")
    image_bytes = b"\xff\xd8\xff\xe0" + b"x" * 2048
    monkeypatch.setattr(navidrome, "_fetch_artist_image_bytes", lambda url: (image_bytes, ".jpg"))

    ok, message = navidrome.sync_artist_images(cfg, env["paths"], refresh_artwork=False)
    assert ok, message
    assert "新增 1" in message, message
    target = env["music"] / "artist-images" / "测试歌手.jpg"
    assert target.is_file()
    assert target.read_bytes() == image_bytes

    ok2, message2 = navidrome.sync_artist_images(cfg, env["paths"], refresh_artwork=False)
    assert ok2, message2
    assert "已齐全" in message2 or "已有 1" in message2, message2


def test_sync_artist_images_falls_back_to_album_cover(env, monkeypatch):
    cfg = _cfg(env)
    monkeypatch.setattr(navidrome, "_artist_names_from_library", lambda paths: ({"无图歌手"}, {"无图歌手": []}))
    monkeypatch.setattr(navidrome, "_navidrome_artists", lambda config: None)
    monkeypatch.setattr(artists, "fetch_artist_image", lambda name, paths: "")
    cover_bytes = b"\xff\xd8\xff\xe0" + b"c" * 2048
    monkeypatch.setattr(navidrome, "_fetch_artist_image_bytes", lambda url: None)
    monkeypatch.setattr(
        audio, "read_cover",
        lambda path: SimpleNamespace(data=cover_bytes, mime="image/jpeg"),
    )
    # 后备封面需要能从曲库歌曲中找到目标歌手
    monkeypatch.setattr(
        navidrome, "_artist_names_from_library",
        lambda paths: ({"无图歌手"}, {"无图歌手": [str(next(env["music"].glob("*.flac")))]}),
    )
    ok, message = navidrome.sync_artist_images(cfg, env["paths"], refresh_artwork=False)
    assert ok, message
    assert "相册封面兜底 1" in message, message
    assert (env["music"] / "artist-images" / "无图歌手.jpg").is_file()


def test_artist_image_file_name_sanitizes_slashes():
    assert navidrome._safe_artist_file_name("Billy Choi/Ivory") == "Billy Choi_Ivory"
    assert navidrome._image_ext(b"\xff\xd8\xff\xe0" + b"x" * 10) == ".jpg"
    assert navidrome._image_ext(b"\x89PNG\r\n\x1a\n" + b"x" * 10) == ".png"


def test_slash_artist_images_are_uploaded_via_api(env, monkeypatch):
    cfg = _cfg(env)
    folder = env["music"] / "artist-images"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "A_B.jpg").write_bytes(b"\xff\xd8\xff\xe0" + b"x" * 1000)
    calls = []
    monkeypatch.setattr(
        navidrome, "_navidrome_artist_rows",
        lambda config: [("id-1", "A/B", ""), ("id-2", "Normal", ""), ("id-3", "C/D", "existing.jpg")],
    )
    monkeypatch.setattr(navidrome, "_navidrome_login", lambda config: "token")
    monkeypatch.setattr(
        navidrome, "_upload_artist_image",
        lambda config, token, artist_id, data, ext: calls.append((artist_id, ext, len(data))) or True,
    )
    uploaded, failed = navidrome._upload_path_artist_images(cfg, folder)
    assert (uploaded, failed) == (1, 0)
    assert calls and calls[0][0] == "id-1"
    assert calls[0][1] == ".jpg"
