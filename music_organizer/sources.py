"""音源搜索/试听/下载服务，基于 CharlesPikachu/musicdl。"""

from __future__ import annotations

import inspect
import json
import os
import queue
import re
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

try:
    import requests
except Exception:
    requests = None

# 打包后的音源依赖位于 _internal/vendor_site；必须先加入导入路径，再导入 requests/musicdl。
if getattr(sys, "frozen", False):
    _vendor = Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent)) / "vendor_site"
    if _vendor.is_dir():
        sys.path.insert(0, str(_vendor))
        try:
            os.add_dll_directory(str(_vendor))
            for _libs in _vendor.glob("*.libs"):
                try:
                    os.add_dll_directory(str(_libs))
                except Exception:
                    pass
        except Exception:
            pass
    try:
        import requests as _vendor_requests
        requests = _vendor_requests
    except Exception:
        pass

try:
    from musicdl import musicdl
except Exception as exc:  # 依赖未安装时，页面给出明确提示
    musicdl = None
    MUSICDL_IMPORT_ERROR = str(exc)
else:
    MUSICDL_IMPORT_ERROR = ""

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36"

SUPPORTED_SOURCES = {
    "MiguMusicClient": {"label": "咪咕音乐", "short": "Migu", "default": True},
    "NeteaseMusicClient": {"label": "网易云音乐", "short": "Netease", "default": False},
    "KuwoMusicClient": {"label": "酷我音乐", "short": "Kuwo", "default": True},
    "QQMusicClient": {"label": "QQ音乐", "short": "QQ", "default": True},
    "TwoT58MusicClient": {
        "label": "58无损", "short": "58", "default": True,
        "headers": {"User-Agent": UA, "Referer": "https://www.kuwo.cn/"},
    },
    "MituMusicClient": {
        "label": "米兔音乐", "short": "Mitu", "default": False,
        "headers": {"User-Agent": UA, "Referer": "https://www.kuwo.cn/"},
    },
    "YinyuekuMusicClient": {
        "label": "音乐库", "short": "YYK", "default": False,
        "headers": {"User-Agent": UA, "Referer": "https://www.kuwo.cn/"},
    },
    "GequhaiMusicClient": {
        "label": "歌曲海", "short": "GeqH", "default": False,
        "headers": {"User-Agent": UA, "Referer": "https://www.kuwo.cn/"},
    },
    "GequkeMusicClient": {
        "label": "歌曲客", "short": "GeqK", "default": False,
        "headers": {"User-Agent": UA, "Referer": "https://www.kuwo.cn/"},
    },
    "KugouMusicClient": {"label": "酷狗音乐", "short": "Kugou", "default": False},
    "QianqianMusicClient": {"label": "千千音乐", "short": "Qianqian", "default": False},
    "SodaMusicClient": {"label": "汽水音乐", "short": "Soda", "default": False},
}
SOURCE_ORDER = list(SUPPORTED_SOURCES)
SEARCH_SIZE_PER_SOURCE = 8
PER_SOURCE_TIMEOUT = 15
RESULT_EXT_TO_MIME = {
    "mp3": "audio/mpeg", "flac": "audio/flac", "wav": "audio/wav",
    "m4a": "audio/mp4", "aac": "audio/aac", "ape": "audio/x-ape", "ogg": "audio/ogg",
}


def available() -> bool:
    return musicdl is not None


def sources_payload() -> List[Dict[str, Any]]:
    return [
        {
            "id": sid,
            "label": SUPPORTED_SOURCES[sid]["label"],
            "short": SUPPORTED_SOURCES[sid]["short"],
            "default": SUPPORTED_SOURCES[sid]["default"],
        }
        for sid in SOURCE_ORDER
    ]


class ClientManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._clients: Dict[str, Any] = {}
        self.enabled_sources: List[str] = []

    def _build(self, source: str):
        if musicdl is None:
            raise RuntimeError(MUSICDL_IMPORT_ERROR or "musicdl 未安装")
        cfg = {source: {"search_size_per_source": SEARCH_SIZE_PER_SOURCE, "disable_print": True}}
        client = musicdl.MusicClient(music_sources=[source], init_music_clients_cfg=cfg)
        instance = client.music_clients.get(source)
        if instance is None:
            raise RuntimeError(f"{source} 初始化失败")
        return instance

    def client(self, source: str):
        with self._lock:
            if source in self._clients:
                return self._clients[source]
        try:
            instance = self._build(source)
            if instance is not None:
                _apply_override(instance, source)
        except Exception:
            instance = None
        with self._lock:
            self._clients[source] = instance
        return instance


def warmup() -> None:
    """后台预热音源客户端，避免第一次搜索等待初始化。"""
    def run():
        for source in SOURCE_ORDER:
            try:
                MANAGER.client(source)
            except Exception:
                pass
    threading.Thread(target=run, name="source-warmup", daemon=True).start()


MANAGER = ClientManager()
_OVERRIDE_LOCK = threading.Lock()


def _override_file():
    try:
        from .paths import get_paths

        return get_paths().home / "source-overrides.json"
    except Exception:
        return Path.home() / ".music-organizer-source-overrides.json"


def load_overrides() -> Dict[str, str]:
    try:
        raw = json.loads(_override_file().read_text(encoding="utf-8"))
        return {str(k): str(v) for k, v in raw.items() if v}
    except Exception:
        return {}


def save_override(source: str, code: str) -> None:
    with _OVERRIDE_LOCK:
        data = load_overrides()
        if code.strip():
            data[source] = code
        else:
            data.pop(source, None)
        path = _override_file()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    with MANAGER._lock:
        MANAGER._clients.pop(source, None)


def _apply_override(client, source: str) -> None:
    code = load_overrides().get(source, "").strip()
    if not code:
        return
    compile(code, f"<source-override:{source}>", "exec")
    exec(code, {"client": client, "musicdl": musicdl, "__name__": "source_override"})



class TrackRegistry:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._tracks: Dict[str, Dict[str, Any]] = {}

    def add(self, song_info, source: str) -> str:
        token = uuid.uuid4().hex[:16]
        client = MANAGER.client(source)
        headers = dict(getattr(client, "default_download_headers", {}) or {})
        headers.update(dict(getattr(song_info, "default_download_headers", {}) or {}))
        headers.update(dict(SUPPORTED_SOURCES.get(source, {}).get("headers", {})))
        cookies = dict(getattr(client, "default_download_cookies", {}) or {})
        cookies.update(dict(getattr(song_info, "default_download_cookies", {}) or {}))
        with self._lock:
            self._tracks[token] = {
                "song_info": song_info,
                "source": source,
                "headers": headers,
                "cookies": cookies,
            }
            if len(self._tracks) > 800:
                for key in list(self._tracks)[:200]:
                    self._tracks.pop(key, None)
        return token

    def get(self, token: str):
        with self._lock:
            return self._tracks.get(token)


REGISTRY = TrackRegistry()
DOWNLOADS: Dict[str, Dict[str, Any]] = {}
DL_LOCK = threading.Lock()
ORIGIN_LOCK = threading.Lock()
SOURCE_DOWNLOAD_WORKERS = max(1, int(os.environ.get("MORG_DOWNLOAD_WORKERS", "2")))
_DOWNLOAD_SLOTS = threading.Semaphore(SOURCE_DOWNLOAD_WORKERS)
_SCAN_TIMER: Optional[threading.Timer] = None
_SCAN_TIMER_LOCK = threading.Lock()


def _safe_name(name: str) -> str:
    value = re.sub(r'[\\/:*?"<>|]', "_", str(name or "track")).strip()
    return value[:120] or "track"


def _track_payload(
    song_info,
    token: str,
    local_tracks: Optional[List[Dict[str, Any]]] = None,
    source_id: str = "",
    paths=None,
) -> Dict[str, Any]:
    def text(value):
        return "" if value is None else str(value)

    title = text(getattr(song_info, "song_name", "")).strip() or "未知曲目"
    singers = text(getattr(song_info, "singers", "")).strip()
    if singers.upper() in {"", "NULL", "NONE"}:
        if " - " in title:
            singers, title = title.split(" - ", 1)
            singers = singers.strip()
            title = title.strip()
        else:
            singers = "未知艺人"
    ext = text(getattr(song_info, "ext", "")).lower().lstrip(".")
    size = text(getattr(song_info, "file_size", ""))
    lossless = ext in {"flac", "wav", "ape", "alac"}
    local = _local_payload(song_info, title, singers, local_tracks or [], source_id, paths)
    payload = {
        "token": token,
        "source": SUPPORTED_SOURCES.get(text(getattr(song_info, "source", "")), {}).get("short", text(getattr(song_info, "source", ""))),
        "source_id": text(getattr(song_info, "source", "")),
        "source_label": SUPPORTED_SOURCES.get(text(getattr(song_info, "source", "")), {}).get("label", text(getattr(song_info, "source", ""))),
        "song_name": title,
        "singers": singers or "未知艺人",
        "album": text(getattr(song_info, "album", "")),
        "ext": ext,
        "file_size": size,
        "duration": text(getattr(song_info, "duration", "")),
        "cover_url": text(getattr(song_info, "cover_url", "")),
        "has_lyric": bool(getattr(song_info, "lyric", None)),
        "lossless": lossless,
        "quality": (ext.upper() + (f" · {size}" if size else "")) if ext else (size or "未知音质"),
        "local_downloaded": bool(local),
    }
    if local:
        payload["local"] = local
    return payload


def _artist_matches(left: str, right: str) -> bool:
    from .textutil import normalize_key

    if not left or not right:
        return False
    a, b = normalize_key(left), normalize_key(right)
    if not a or not b:
        return False
    if a == b or a in b or b in a:
        return True
    a_parts = {part for part in re.split(r"[/&,、;，；\s]+|\bfeat\b|\bft\b", left, flags=re.I) if part.strip()}
    b_parts = {part for part in re.split(r"[/&,、;，；\s]+|\bfeat\b|\bft\b", right, flags=re.I) if part.strip()}
    return any(normalize_key(x) and normalize_key(x) in normalize_key(y) for x in a_parts for y in b_parts)


def _local_match(title: str, singers: str, tracks: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """严格查找本地文件：歌名、歌手、专辑、时长都要对得上，且只能有一个候选。

    旧实现只比较歌名和歌手，会把同名 Live、不同专辑版本全部指向同一个文件，
    从而出现删除一个版本却影响其他版本的问题。
    """
    return _local_match_strict(title, singers, tracks, "", 0)


def _duration_seconds(value: Any) -> float:
    if value is None:
        return 0.0
    if hasattr(value, "total_seconds"):
        try:
            return float(value.total_seconds())
        except Exception:
            return 0.0
    text = str(value).strip()
    if not text or text.upper() in {"NULL", "NONE", "NAN"}:
        return 0.0
    if ":" in text:
        parts = text.split(":")
        try:
            total = 0.0
            for part in parts:
                total = total * 60 + float(part)
            return total
        except (TypeError, ValueError):
            return 0.0
    try:
        return float(text)
    except (TypeError, ValueError):
        return 0.0


def _metadata_key(value: Any) -> str:
    from .textutil import normalize_key

    text = str(value or "").strip()
    if text.upper() in {"", "NULL", "NONE", "NAN"}:
        return ""
    return normalize_key(text)


def _source_identity(song, source: str, title: str = "", singers: str = "") -> str:
    album = _metadata_key(getattr(song, "album", ""))
    title_key = _metadata_key(title or getattr(song, "song_name", ""))
    artist_key = _metadata_key(singers or getattr(song, "singers", ""))
    duration = _duration_seconds(
        getattr(song, "duration_s", None) or getattr(song, "duration", None)
    )
    duration_key = str(int(round(duration))) if duration > 0 else ""
    return "|".join([str(source or ""), title_key, artist_key, album, duration_key])


def _origin_file(paths):
    root = getattr(paths, "home", None)
    if root is None:
        return None
    return Path(root) / "source-origins.json"


def _load_origins(paths) -> Dict[str, Dict[str, Any]]:
    target = _origin_file(paths)
    if target is None:
        return {}
    try:
        raw = json.loads(target.read_text(encoding="utf-8"))
        return {str(k): v for k, v in raw.items() if isinstance(v, dict)}
    except Exception:
        return {}


def _remember_origin(paths, source: str, song, filename: Path) -> None:
    """记录“这个音源条目下载到了哪个本地文件”，用于精确显示与删除。"""
    target = _origin_file(paths)
    if target is None:
        return
    key = _source_identity(song, source)
    if not key:
        return
    with ORIGIN_LOCK:
        data = _load_origins(paths)
        data[key] = {
            "path": str(filename),
            "source": str(source or ""),
            "title": str(getattr(song, "song_name", "") or ""),
            "artist": str(getattr(song, "singers", "") or ""),
            "album": str(getattr(song, "album", "") or ""),
            "updated": time.time(),
        }
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp = target.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp, target)
        except OSError:
            pass


def _local_summary(track: Dict[str, Any], title: str, singers: str) -> Dict[str, Any]:
    return {
        "id": track.get("id"),
        "title": track.get("title") or title,
        "artist": track.get("artist") or singers,
        "album": track.get("album") or "",
        "path": track.get("path") or "",
        "has_lyrics": bool(track.get("has_lyrics")),
        "has_cover": bool(track.get("has_cover")),
    }


def _local_match_strict(
    title: str,
    singers: str,
    tracks: List[Dict[str, Any]],
    album: str = "",
    duration: float = 0.0,
) -> Optional[Dict[str, Any]]:
    if not tracks:
        return None
    song_title = _metadata_key(title)
    song_artist = str(singers or "").strip()
    song_album = _metadata_key(album)
    if not song_title:
        return None
    # 音源没有专辑信息时无法区分同名的不同版本，宁可不显示“已下载”，
    # 也不能把 Live、精选集或同名歌曲误绑到同一个文件。
    if not song_album:
        return None
    candidates: List[Dict[str, Any]] = []
    for track in tracks:
        if _metadata_key(track.get("title") or "") != song_title:
            continue
        local_artist = str(track.get("artist") or "")
        if song_artist and local_artist and not _artist_matches(song_artist, local_artist):
            continue
        if song_artist and not local_artist:
            continue
        if song_album and _metadata_key(track.get("album") or "") != song_album:
            continue
        if duration > 0:
            local_duration = _duration_seconds(track.get("duration"))
            if local_duration > 0 and abs(local_duration - duration) > 3.0:
                continue
        candidates.append(track)
    if len(candidates) != 1:
        return None
    return _local_summary(candidates[0], title, singers)


def _local_payload(
    song,
    title: str,
    singers: str,
    tracks: List[Dict[str, Any]],
    source_id: str = "",
    paths=None,
) -> Optional[Dict[str, Any]]:
    """优先按下载记录精确绑定；没有记录时只接受唯一的严格匹配。"""
    source = source_id or str(getattr(song, "source", "") or "")
    record = _load_origins(paths).get(_source_identity(song, source, title, singers)) if source else None
    if record:
        wanted = str(record.get("path") or "")
        if wanted:
            same_path = [
                track for track in tracks
                if str(track.get("path") or "").casefold() == wanted.casefold()
            ]
            if len(same_path) == 1:
                return _local_summary(same_path[0], title, singers)
    duration = _duration_seconds(
        getattr(song, "duration_s", None) or getattr(song, "duration", None)
    )
    return _local_match_strict(
        title,
        singers,
        tracks,
        str(getattr(song, "album", "") or ""),
        duration,
    )


class _NullProgress:
    def add_task(self, *args, **kwargs): return 0
    def update(self, *args, **kwargs): pass
    def advance(self, *args, **kwargs): pass
    def __getattr__(self, _name): return lambda *args, **kwargs: None


def _safe_search(client, keyword: str, url: str, bucket: list, progress) -> None:
    extra: Dict[str, Any] = {}
    try:
        if "progress_id" in inspect.signature(client._search).parameters:
            extra["progress_id"] = 0
    except (TypeError, ValueError):
        extra = {}
    for attempt in range(3):
        try:
            client._search(keyword=keyword, search_url=url, request_overrides={}, song_infos=bucket, progress=progress, **extra)
        except Exception:
            pass
        if bucket:
            return
        if attempt < 2:
            time.sleep(1.2)


def _drain(
    buckets: list,
    cursors: list,
    source: str,
    seen: set,
    lock: threading.Lock,
    emit,
    local_tracks=None,
    paths=None,
) -> int:
    count = 0
    for index, bucket in enumerate(buckets):
        while cursors[index] < len(bucket):
            song_info = bucket[cursors[index]]
            cursors[index] += 1
            try:
                identifier = str(getattr(song_info, "identifier", ""))
                with lock:
                    if identifier in seen:
                        continue
                    seen.add(identifier)
                token = REGISTRY.add(song_info, source)
                emit("result", _track_payload(song_info, token, local_tracks, source, paths))
                count += 1
            except Exception:
                continue
    return count


def search_stream(keyword: str, sources: Iterable[str]):
    if not available():
        yield "event: source_error\ndata: " + json.dumps({"source": "musicdl", "message": "musicdl 未安装：请安装音源依赖"}, ensure_ascii=False) + "\n\n"
        yield 'event: done\ndata: {"count": 0}\n\n'
        return
    out: queue.Queue = queue.Queue()
    seen: set = set()
    seen_lock = threading.Lock()
    active = {"n": 0}
    try:
        from . import db
        from .paths import get_paths

        local_tracks = db.all_tracks(get_paths())
        local_paths = get_paths()
    except Exception:
        local_tracks = []
        local_paths = None
    valid = [source for source in SOURCE_ORDER if source in set(sources)]
    if not valid:
        yield 'event: done\ndata: {"count": 0}\n\n'
        return

    def emit(event: str, data: dict) -> None:
        out.put(f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n")

    def run_source(source: str) -> None:
        try:
            client = MANAGER.client(source)
            if client is None:
                emit("source_error", {"source": source, "message": "音源不可用"})
                return
            progress = _NullProgress()
            urls = client._constructsearchurls(keyword=keyword, rule={}, request_overrides={})
            buckets = [[] for _ in urls]
            threads = []
            for index, url in enumerate(urls):
                thread = threading.Thread(target=_safe_search, args=(client, keyword, url, buckets[index], progress), daemon=True)
                thread.start()
                threads.append(thread)
            deadline = time.time() + PER_SOURCE_TIMEOUT
            cursors = [0] * len(buckets)
            count = 0
            while True:
                count += _drain(buckets, cursors, source, seen, seen_lock, emit, local_tracks, local_paths)
                if not any(thread.is_alive() for thread in threads) or time.time() > deadline:
                    break
                time.sleep(0.12)
            count += _drain(buckets, cursors, source, seen, seen_lock, emit, local_tracks, local_paths)
            emit("source_done", {"source": source, "count": count, "timed_out": any(thread.is_alive() for thread in threads)})
        except Exception as exc:
            emit("source_error", {"source": source, "message": str(exc)})
        finally:
            with seen_lock:
                active["n"] -= 1
                if active["n"] == 0:
                    out.put(None)

    active["n"] = len(valid)
    for source in valid:
        emit("source_start", {"source": source, "label": SUPPORTED_SOURCES[source]["label"]})
        threading.Thread(target=run_source, args=(source,), daemon=True).start()

    total = 0
    while True:
        message = out.get()
        if message is None:
            break
        if message.startswith("event: result"):
            total += 1
        yield message
    yield f'event: done\ndata: {{"count": {total}}}\n\n'


def _set_download(download_id: str, **fields) -> None:
    with DL_LOCK:
        record = DOWNLOADS.setdefault(download_id, {})
        record.update(fields)
        record["updated"] = time.time()


def get_download(download_id: str) -> Dict[str, Any]:
    with DL_LOCK:
        return dict(DOWNLOADS.get(download_id, {}))


def _artist_directory(root: Path, singer: str) -> Path:
    target_name = str(singer or "").strip().split(",")[0].split("/")[0].strip()
    if target_name and target_name.upper() not in {"NULL", "NONE"}:
        wanted = target_name.casefold()
        for child in root.iterdir():
            if not child.is_dir():
                continue
            folder = re.sub(r"^\s*\d+\s*[-_.、\s]+\s*", "", child.name).strip().casefold()
            if folder == wanted or (folder and (wanted in folder or folder in wanted)):
                return child
    other = root / "其他"
    other.mkdir(parents=True, exist_ok=True)
    return other


def _display_fields(song) -> tuple[str, str]:
    title = str(getattr(song, "song_name", "") or "track").strip()
    singer = str(getattr(song, "singers", "") or "").strip()
    if singer.upper() in {"", "NULL", "NONE"}:
        if " - " in title:
            singer, title = title.split(" - ", 1)
            singer, title = singer.strip(), title.strip()
        else:
            singer = "未知歌手"
    return title or "track", singer or "未知歌手"


def _unique_path(directory: Path, stem: str, ext: str) -> Path:
    candidate = directory / f"{_safe_name(stem)}.{ext}"
    index = 2
    while candidate.exists():
        candidate = directory / f"{_safe_name(stem)} ({index}).{ext}"
        index += 1
    return candidate


def _attach_source_media(filename: Path, song, entry: dict) -> None:
    """下载完成后，把音源自带的歌词和封面写入歌曲。"""
    from . import audio

    lyric = str(getattr(song, "lyric", "") or "").strip()
    if lyric.lower() in {"null", "none"}:
        lyric = ""
    cover_payload = None
    cover_url = str(getattr(song, "cover_url", "") or "").strip()
    if cover_url.startswith("http"):
        try:
            headers = dict(entry.get("headers") or {})
            headers.setdefault("User-Agent", UA)
            response = requests.get(cover_url, headers=headers, timeout=(5, 12), verify=False)
            response.raise_for_status()
            prepared = audio.prepare_cover(response.content, min_size=100, max_size=1280, quality=90)
            cover_payload = (prepared["data"], prepared["mime"])
        except Exception:
            cover_payload = None
    if lyric or cover_payload:
        try:
            audio.update_media(filename, lyrics=lyric or None, cover=cover_payload)
        except Exception:
            pass
    if lyric:
        try:
            audio.write_lrc_sidecar(filename, lyric)
        except Exception:
            pass
    if cover_payload:
        try:
            audio.write_cover_sidecar(filename, cover_payload[0])
        except Exception:
            pass


def _schedule_scan(config, paths, delay: float = 15.0) -> None:
    """批量下载完成后合并扫描，避免每首歌都扫一遍整库。"""
    global _SCAN_TIMER

    def fire() -> None:
        global _SCAN_TIMER
        with _SCAN_TIMER_LOCK:
            _SCAN_TIMER = None
        try:
            from . import jobs

            jobs.start_scan(config, paths, full=False)
        except Exception:
            pass

    with _SCAN_TIMER_LOCK:
        if _SCAN_TIMER is not None:
            _SCAN_TIMER.cancel()
        _SCAN_TIMER = threading.Timer(delay, fire)
        _SCAN_TIMER.daemon = True
        _SCAN_TIMER.start()


def run_download(download_id: str, token: str, music_dir: str, paths, config) -> None:
    _set_download(download_id, status="queued", message="已进入下载队列，等待空闲下载通道…")
    with _DOWNLOAD_SLOTS:
        _run_download_active(download_id, token, music_dir, paths, config)


def _run_download_active(download_id: str, token: str, music_dir: str, paths, config) -> None:
    entry = REGISTRY.get(token)
    if not entry:
        _set_download(download_id, status="error", message="曲目已过期，请重新搜索")
        return
    song = entry["song_info"]
    url = getattr(song, "download_url", None)
    if not isinstance(url, str) or not url.startswith("http"):
        _set_download(download_id, status="error", message="该曲目没有可用下载地址")
        return
    root = Path(music_dir)
    if not root.is_dir():
        _set_download(download_id, status="error", message="音乐目录不存在")
        return
    ext = (str(getattr(song, "ext", "") or "mp3")).lower().lstrip(".")
    title, singer = _display_fields(song)
    directory = _artist_directory(root, singer)
    filename = _unique_path(directory, f"{singer} - {title}", ext)
    try:
        with requests.get(url, headers=entry["headers"], cookies=entry["cookies"], stream=True, timeout=(10, 30), verify=False) as response:
            response.raise_for_status()
            total = int(float(response.headers.get("Content-Length", 0) or 0))
            if total <= 0:
                total = int(getattr(song, "file_size_bytes", 0) or 0)
            _set_download(download_id, status="downloading", total=total, downloaded=0, name=filename.name, path=str(filename), directory=str(directory))
            done = 0
            last = time.time()
            last_bytes = 0
            temp = filename.with_suffix(filename.suffix + ".part")
            with open(temp, "wb") as handle:
                for chunk in response.iter_content(chunk_size=256 * 1024):
                    if not chunk:
                        continue
                    handle.write(chunk)
                    done += len(chunk)
                    now = time.time()
                    if now - last >= 0.25:
                        _set_download(download_id, downloaded=done, total=total, speed=(done - last_bytes) / (now - last))
                        last, last_bytes = now, done
            os.replace(temp, filename)
            try:
                _attach_source_media(filename, song, entry)
            except Exception:
                pass
            try:
                _remember_origin(paths, str(entry.get("source") or ""), song, filename)
            except Exception:
                pass
            _set_download(download_id, status="done", downloaded=done, total=total or done, speed=0, name=filename.name, path=str(filename), directory=str(directory))
            # 连续下载时合并成一次扫描，避免反复扫描整库拖慢甚至卡死机器。
            try:
                _schedule_scan(config, paths)
            except Exception:
                pass
    except Exception as exc:
        _set_download(download_id, status="error", message=str(exc))


def local_match_for_token(token: str, paths=None) -> Optional[Dict[str, Any]]:
    entry = REGISTRY.get(token)
    if not entry or not entry.get("song_info"):
        return None
    song = entry["song_info"]
    title = str(getattr(song, "song_name", "") or "")
    singers = str(getattr(song, "singers", "") or "")
    try:
        from . import db
        from .paths import get_paths

        tracks = db.all_tracks(paths or get_paths())
    except Exception:
        tracks = []
    if paths is None:
        try:
            paths = get_paths()
        except Exception:
            paths = None
    return _local_payload(
        song,
        title,
        singers,
        tracks,
        str(entry.get("source") or ""),
        paths,
    )


def start_download(token: str, music_dir: str, paths, config) -> str:
    download_id = uuid.uuid4().hex[:16]
    _set_download(download_id, status="starting", downloaded=0, total=0)
    threading.Thread(target=run_download, args=(download_id, token, music_dir, paths, config), daemon=True).start()
    return download_id
