"""歌手归一化、合并与头像缓存。"""

from __future__ import annotations

import json
import queue
import threading
import urllib.parse
import urllib.request
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any, Dict, Iterable, List, Tuple

from .paths import AppPaths
from .textutil import clean_spaces, normalize_key, to_simplified

_CACHE_LOCK = threading.Lock()
_PREFETCH_LOCK = threading.Lock()
_PREFETCH: set = set()
_BULK_QUEUE: "queue.Queue" = queue.Queue()
_BULK_LOCK = threading.Lock()
_BULK_STARTED = False
_BULK_QUEUED: set = set()


def display_artist(name: str) -> str:
    value = clean_spaces(to_simplified(clean_spaces(name)))
    return value or "未知歌手"


def artist_key(name: str) -> str:
    value = display_artist(name).casefold()
    return "".join(ch for ch in value if ch.isalnum() or "\u4e00" <= ch <= "\u9fff")


def _merge_key(key: str, keys: Iterable[str]) -> str:
    # G.E.M.邓紫棋 / G.E.M. 邓紫棋 这类前缀差异合并到短名；
    # 只接受“拉丁字母前缀 + 至少 3 个中文字符”的组合，避免误并正常歌手。
    for other in keys:
        if other == key or len(other) < 3 or not key.endswith(other):
            continue
        prefix = key[: -len(other)]
        # 只允许“拉丁前缀 + 中文名”，避免 BLACKPINK 被误并入 IN-K 这类英文名后缀。
        has_cjk = any("\u4e00" <= ch <= "\u9fff" for ch in other)
        if prefix and all(ord(ch) < 128 for ch in prefix) and has_cjk:
            return other
    # 拉丁字母歌手名的轻微拼写差异（如 LamaMaboo / LamaManboo）
    if len(key) >= 5 and key.isascii():
        for other in keys:
            if other == key or len(other) < 5 or not other.isascii():
                continue
            if SequenceMatcher(None, key, other).ratio() >= 0.9:
                return other if len(other) <= len(key) else key
    return key


def group_artist_tracks(tracks: Iterable[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    raw: Dict[str, Dict[str, Any]] = {}
    for track in tracks:
        name = display_artist(str(track.get("artist") or "未知歌手"))
        key = artist_key(name)
        if not key:
            key = "未知歌手"
        item = raw.setdefault(key, {"key": key, "name": name, "names": {}, "tracks": []})
        item["tracks"].append(track)
        item["names"][name] = int(item["names"].get(name, 0)) + 1

    keys = list(raw)
    merged: Dict[str, Dict[str, Any]] = {}
    for key, item in raw.items():
        target = _merge_key(key, keys)
        bucket = merged.setdefault(target, {"key": target, "names": {}, "tracks": []})
        bucket["tracks"].extend(item["tracks"])
        for name, count in item["names"].items():
            bucket["names"][name] = int(bucket["names"].get(name, 0)) + int(count)

    for key, item in merged.items():
        name = max(item["names"].items(), key=lambda pair: (pair[1], -len(pair[0])))[0]
        item["name"] = display_artist(name)
    return merged


def artist_cover(track: Dict[str, Any], base: str = "") -> str:
    # track_json 的 cover_url 由 API 生成；这里只保留相对/绝对 URL。
    return str(track.get("cover_url") or "")


def _cache_path(paths: AppPaths) -> Path:
    return paths.cache_dir / "artist-images.json"


def load_image_cache(paths: AppPaths) -> Dict[str, str]:
    try:
        raw = json.loads(_cache_path(paths).read_text(encoding="utf-8"))
        return {str(k): str(v) for k, v in raw.items() if v}
    except Exception:
        return {}


def _save_image_cache(paths: AppPaths, data: Dict[str, str]) -> None:
    try:
        path = _cache_path(paths)
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix(".tmp")
        temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        temp.replace(path)
    except Exception:
        pass


def cached_artist_image(name: str, paths: AppPaths) -> str:
    key = artist_key(name)
    return load_image_cache(paths).get(key, "") if key else ""


def prefetch_artist_image(name: str, paths: AppPaths) -> None:
    key = artist_key(name)
    if not key:
        return
    with _PREFETCH_LOCK:
        if key in _PREFETCH:
            return
        _PREFETCH.add(key)
    try:
        fetch_artist_image(name, paths)
    finally:
        with _PREFETCH_LOCK:
            _PREFETCH.discard(key)


def _bulk_worker() -> None:
    while True:
        name, paths = _BULK_QUEUE.get()
        key = artist_key(name)
        try:
            prefetch_artist_image(name, paths)
        finally:
            with _BULK_LOCK:
                _BULK_QUEUED.discard(key)
            _BULK_QUEUE.task_done()


def queue_artist_images(names: Iterable[str], paths: AppPaths) -> None:
    """为歌手页上缺失的头像排队后台抓取，避免新歌手一直灰头像。"""
    global _BULK_STARTED
    with _BULK_LOCK:
        if not _BULK_STARTED:
            _BULK_STARTED = True
            for index in range(4):
                threading.Thread(target=_bulk_worker, name=f"artist-image-bulk-{index}", daemon=True).start()
        cached = load_image_cache(paths)
        for name in names:
            key = artist_key(name)
            if not key or key in cached or key in _BULK_QUEUED:
                continue
            _BULK_QUEUED.add(key)
            _BULK_QUEUE.put((name, paths))


def fetch_artist_image(name: str, paths: AppPaths) -> str:
    key = artist_key(name)
    if not key:
        return ""
    with _CACHE_LOCK:
        cache = load_image_cache(paths)
        if cache.get(key):
            return cache[key]
    query = display_artist(name)
    chosen = _search_netease_artist(query) or _search_itunes_artist(query)
    if chosen:
        if "music.126.net" in chosen and "?" not in chosen:
            chosen = chosen + "?param=240y240"
        with _CACHE_LOCK:
            cache = load_image_cache(paths)
            cache[key] = chosen
            _save_image_cache(paths, cache)
    return chosen


def _search_netease_artist(query: str) -> str:
    url = "https://music.163.com/api/search/get/web?csrf_token=&s=" + urllib.parse.quote(query) + "&type=100&offset=0&total=true&limit=5"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": "https://music.163.com/"})
    try:
        with urllib.request.urlopen(req, timeout=6) as response:
            payload = json.loads(response.read().decode("utf-8", "ignore"))
    except Exception:
        return ""
    artists = (payload.get("result") or {}).get("artists") or []
    wanted = normalize_key(query)
    for artist in artists:
        candidate = str(artist.get("name") or "")
        pic = str(artist.get("picUrl") or "")
        if not pic.startswith("http"):
            continue
        if normalize_key(candidate) == wanted or normalize_key(candidate).startswith(wanted):
            return pic
    if artists:
        pic = str(artists[0].get("picUrl") or "")
        if pic.startswith("http"):
            return pic
    return ""


def _search_itunes_artist(query: str) -> str:
    """网易云搜不到时的备用封面源。"""
    url = "https://itunes.apple.com/search?term=" + urllib.parse.quote(query) + "&entity=song&limit=8"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req, timeout=7) as response:
            payload = json.loads(response.read().decode("utf-8", "ignore"))
    except Exception:
        return ""
    wanted = normalize_key(query)
    fallback = ""
    for item in payload.get("results") or []:
        artist = str(item.get("artistName") or "")
        art = str(item.get("artworkUrl100") or item.get("artworkUrl60") or "")
        if not art.startswith("http"):
            continue
        art = art.replace("100x100bb", "300x300bb").replace("60x60bb", "300x300bb")
        if not fallback:
            fallback = art
        artist_value = normalize_key(artist)
        if artist_value == wanted or artist_value.startswith(wanted):
            return art
    return fallback
