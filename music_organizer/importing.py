"""导入时用于识别“同一首歌”的共享辅助逻辑。"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Optional, Set, Tuple

from . import audio, db
from .textutil import normalize_key

IdentityKey = Tuple[str, str, str, int]


def identity_from_values(title: Any, artist: Any, album: Any, duration: Any) -> Optional[IdentityKey]:
    """把标题/歌手/专辑/时长转换为保守的重复判断键。"""
    title_key = normalize_key(str(title or "").strip())
    artist_key = normalize_key(str(artist or "").strip())
    album_key = normalize_key(str(album or "").strip())
    if not title_key or not artist_key:
        return None
    try:
        length = float(duration or 0)
    except (TypeError, ValueError):
        length = 0.0
    if length <= 0:
        return None
    return (title_key, artist_key, album_key, int(round(length / 2.0)))


def identity_from_meta(path: Path | str, meta: Dict[str, Any]) -> Optional[IdentityKey]:
    source = Path(path)
    title = str(meta.get("title") or "").strip() or source.stem
    return identity_from_values(title, meta.get("artist"), meta.get("album"), meta.get("duration"))


def identity_from_track(track: Dict[str, Any]) -> Optional[IdentityKey]:
    filename = str(track.get("filename") or "")
    title = str(track.get("title") or "").strip() or Path(filename).stem
    return identity_from_values(title, track.get("artist"), track.get("album"), track.get("duration"))


def identity_from_file(path: Path) -> Optional[IdentityKey]:
    try:
        meta = audio.read_meta(path)
    except Exception:
        return None
    return identity_from_meta(path, meta)


def library_identity_keys(paths) -> Set[IdentityKey]:
    """当前曲库中所有已入库歌曲的重复判断键。"""
    keys: Set[IdentityKey] = set()
    try:
        tracks = db.all_tracks(paths)
    except Exception:
        return keys
    for track in tracks:
        key = identity_from_track(track)
        if key:
            keys.add(key)
    return keys
