from __future__ import annotations

from pathlib import Path

from music_organizer import sources


class _FakeSong:
    def __init__(self, album: str, duration: int = 4, source: str = "QQ"):
        self.song_name = "晴天"
        self.singers = "周杰伦"
        self.album = album
        self.duration_s = duration
        self.source = source
        self.identifier = f"id-{album}"
        self.ext = "flac"


def test_local_match_requires_unique_album_version():
    tracks = [
        {"id": 1, "title": "晴天", "artist": "周杰伦", "album": "叶惠美", "duration": 4, "path": "/a.flac"},
        {"id": 2, "title": "晴天", "artist": "周杰伦", "album": "演唱会", "duration": 4, "path": "/b.flac"},
    ]
    assert sources._local_match_strict("晴天", "周杰伦", tracks, "叶惠美", 4)["id"] == 1
    assert sources._local_match_strict("晴天", "周杰伦", tracks, "演唱会", 4)["id"] == 2
    # Without album/duration the same title/artist is ambiguous and must not bind.
    assert sources._local_match("晴天", "周杰伦", tracks) is None


def test_origin_mapping_binds_exact_downloaded_file(tmp_path):
    paths = type("Paths", (), {"home": tmp_path})()
    song = _FakeSong("叶惠美")
    filename = tmp_path / "music" / "周杰伦 - 晴天.flac"
    filename.parent.mkdir(parents=True)
    filename.write_bytes(b"fake")
    sources._remember_origin(paths, "QQMusicClient", song, filename)
    tracks = [
        {"id": 10, "title": "晴天", "artist": "周杰伦", "album": "叶惠美", "duration": 4, "path": str(filename)},
        {"id": 11, "title": "晴天", "artist": "周杰伦", "album": "演唱会", "duration": 4, "path": "/other.flac"},
    ]
    local = sources._local_payload(song, "晴天", "周杰伦", tracks, "QQMusicClient", paths)
    assert local["id"] == 10
    assert local["path"] == str(filename)
