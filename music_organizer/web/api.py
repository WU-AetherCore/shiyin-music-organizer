"""Web API 与媒体端点。"""

from __future__ import annotations

import html
import json
import os
import time
import shutil
import subprocess
import urllib.parse
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

from flask import Blueprint, Response, current_app, jsonify, request, send_file, session, stream_with_context

from .. import __version__, audio, db, duplicates as duplicate_service, jobs
from ..automation import Automation
from ..config import Config, hash_password
from .device_auth import get_device_remember_days, set_device_remember_cookie
from ..logging_setup import get_logger, tail_log
from ..matcher import build_query
from ..paths import AppPaths
from ..providers import (
    COVER_PROVIDERS,
    LYRICS_PROVIDERS,
    provider_catalog,
    provider_self_test,
)
from ..repair import RepairService, track_display
from ..matcher import build_query
from ..providers import reset_breakers
from ..artists import (
    artist_cover,
    artist_key,
    cached_artist_image,
    fetch_artist_image,
    group_artist_tracks,
    load_image_cache,
    prefetch_artist_image,
    queue_artist_images,
)
import threading
from ..textutil import (
    clean_placeholder,
    format_duration,
    format_quality,
    format_size,
    parse_lrc,
)

log = get_logger("web")

bp = Blueprint("api", __name__, url_prefix="/api")
media = Blueprint("media", __name__, url_prefix="/media")


class ApiError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


# ---------------------------------------------------------------------------
# 上下文
# ---------------------------------------------------------------------------

def _cfg() -> Config:
    return current_app.config["MORG_CONFIG"]


def _paths() -> AppPaths:
    return current_app.config["MORG_PATHS"]


def _manager() -> jobs.JobManager:
    return current_app.config["MORG_MANAGER"]


def _automation() -> Automation:
    auto = current_app.config.get("MORG_AUTOMATION")
    if auto is None:
        auto = Automation(_cfg(), _paths(), _manager())
        current_app.config["MORG_AUTOMATION"] = auto
    return auto


def _body() -> Dict[str, Any]:
    if request.is_json:
        data = request.get_json(silent=True)
        return data if isinstance(data, dict) else {}
    return {}


def _track_or_404(track_id: int) -> Dict[str, Any]:
    track = db.get_track(track_id, _paths())
    if not track:
        raise ApiError("曲目不存在", 404)
    return track


def _display_title(track: Dict[str, Any]) -> str:
    try:
        inferred = build_query(track)
        if inferred.title:
            return inferred.title
    except Exception:
        pass
    return clean_placeholder(track.get("title")) or Path(track.get("filename") or "未命名").stem


def _display_artist(track: Dict[str, Any]) -> str:
    try:
        inferred = build_query(track)
        if inferred.artist:
            return inferred.artist
    except Exception:
        pass
    return clean_placeholder(track.get("artist")) or "未知歌手"


def track_json(track: Dict[str, Any], base: str = "") -> Dict[str, Any]:
    mtime = int(float(track.get("mtime") or 0))
    track_id = track.get("id")
    quality = format_quality(
        track.get("ext"),
        track.get("sample_rate"),
        track.get("bits"),
        track.get("channels"),
        track.get("bitrate"),
    )
    return {
        "id": track_id,
        "title": _display_title(track),
        "title_raw": track.get("title") or "",
        "artist": _display_artist(track),
        "artist_display": _display_artist(track),
        "album": clean_placeholder(track.get("album")) or "",
        "album_display": clean_placeholder(track.get("album")) or "未知专辑",
        "year": track.get("year") or "",
        "genre": track.get("genre") or "",
        "track_no": track.get("track_no"),
        "disc_no": track.get("disc_no"),
        "filename": track.get("filename") or "",
        "path": track.get("path") or "",
        "ext": (track.get("ext") or "").lstrip("."),
        "size": int(track.get("size") or 0),
        "size_text": format_size(track.get("size")),
        "duration": float(track.get("duration") or 0),
        "duration_text": format_duration(track.get("duration")),
        "sample_rate": track.get("sample_rate") or 0,
        "bits": track.get("bits") or 0,
        "channels": track.get("channels") or 0,
        "quality": quality,
        "has_lyrics": bool(track.get("has_lyrics")),
        "no_lyrics": bool(track.get("no_lyrics")),
        "lyrics_synced": bool(track.get("lyrics_synced")),
        "lyrics_source": track.get("lyrics_source") or "",
        "lyrics_timing_status": track.get("lyrics_timing_status") or "",
        "lyrics_timing_issues": track.get("lyrics_timing_issues") or [],
        "has_cover": bool(track.get("has_cover")),
        "cover_source": track.get("cover_source") or "",
        "health": track.get("health") or "ok",
        "tag_issues": track.get("tag_issues") or [],
        "favorite": bool(track.get("favorite")),
        "play_count": int(track.get("play_count") or 0),
        "added_at": track.get("added_at") or "",
        "last_played": track.get("last_played") or "",
        "lyrics_offset_ms": int(track.get("lyrics_offset_ms") or 0),
        "repair_attempts": int(track.get("repair_attempts") or 0),
        "last_repair_status": track.get("last_repair_status") or "",
        "cover_url": f"{base}/media/cover/{track_id}?v={mtime}-{track.get('cover_size') or 0}",
        "stream_url": f"{base}/media/stream/{track_id}?v={mtime}-{track.get('size') or 0}",
    }


def _overview_payload() -> Dict[str, Any]:
    cfg = _cfg()
    paths = _paths()
    stats = db.stats(paths)
    stats["artists"] = len(group_artist_tracks(db.all_tracks(paths)))
    filters = db.filter_counts(paths)
    duplicates = db.find_duplicates(paths=paths)
    auto = _automation()
    recent = [track_json(item) for item in stats.get("recent", [])]
    return {
        "initialized": cfg.is_initialized(),
        "music_dir": cfg.music_dir_str,
        "version": __version__,
        "stats": stats,
        "filters": {**filters, "duplicates": sum(len(group["tracks"]) for group in duplicates)},
        "duplicate_groups": len(duplicates),
        "duplicate_ignored": db.ignored_duplicate_count(paths),
        "automation": {
            **(cfg.get("automation") or {}),
            "status": auto.status(),
        },
        "jobs": _manager().list(6),
        "activity": db.recent_activity(8, paths),
        "providers": provider_catalog(),
        "playback": cfg.get("playback") or {"quality": "original"},
        "conversion": cfg.get("conversion") or {},
        "organization": cfg.get("organization") or {},
        "duplicates": cfg.get("duplicates") or {},
        "navidrome": {
            "enabled": bool(cfg.get("navidrome.enabled")),
            "url": cfg.get("navidrome.url") or "",
        },
        "paths": paths.to_dict(),
        "web": {"has_password": cfg.has_web_password, "port": cfg.get("web.port")},
        "recent": recent,
    }


# ---------------------------------------------------------------------------
# 概览 / 初始化
# ---------------------------------------------------------------------------

@bp.get("/overview")
def overview():
    return jsonify(_overview_payload())


@bp.get("/health")
def health():
    try:
        total = db.stats(_paths())["total"]
        revision = db.library_revision(_paths())
    except Exception:
        total = 0
        revision = "0-0-"
    return jsonify({
        "ok": True,
        "version": __version__,
        "initialized": _cfg().is_initialized(),
        "tracks": total,
        "library_rev": revision,
    })


ROOT_CANDIDATES = ["/", "/mnt", "/media", "/srv", "/data", "/home", "/opt"]


def _shortcut_roots() -> List[Dict[str, str]]:
    candidates = []
    home = Path.home()
    candidates.append(("用户目录", str(home)))
    for path in ("/mnt", "/media", "/srv", "/data"):
        if Path(path).is_dir():
            candidates.append((path, path))
    music = _cfg().music_dir
    if music:
        candidates.append(("当前音乐目录", str(music)))
    seen = set()
    out = []
    for label, path in candidates:
        if path in seen:
            continue
        seen.add(path)
        out.append({"label": label, "path": path})
    return out


_MOUNT_FS_TYPES = {
    "ext2", "ext3", "ext4", "btrfs", "xfs", "f2fs",
    "vfat", "exfat", "ntfs", "ntfs3", "fuseblk",
    "udf", "iso9660", "hfsplus", "hfs", "apfs",
}


def _decode_mount_path(text: str) -> str:
    return (
        text.replace("\\040", " ")
        .replace("\\011", "\t")
        .replace("\\012", "\n")
        .replace("\\134", "\\")
    )


def _lsblk_mount_info() -> Dict[str, Dict[str, Any]]:
    """读取 lsblk，取得挂载点对应的卷标、文件系统与 USB 标记。"""
    info: Dict[str, Dict[str, Any]] = {}
    lsblk = shutil.which("lsblk") or ("/usr/bin/lsblk" if Path("/usr/bin/lsblk").is_file() else "")
    if not lsblk:
        return info
    try:
        proc = subprocess.run(
            [lsblk, "--json", "--bytes", "-o", "NAME,LABEL,FSTYPE,SIZE,MOUNTPOINT,MOUNTPOINTS,TRAN,RM"],
            capture_output=True, text=True, timeout=6,
        )
        if proc.returncode != 0:
            return info
        payload = json.loads(proc.stdout or "{}")
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return info

    def walk(node: Dict[str, Any], parent_tran: str = "") -> None:
        tran = str(node.get("tran") or parent_tran or "")
        points = node.get("mountpoints")
        if not isinstance(points, list):
            points = [node.get("mountpoint")] if node.get("mountpoint") else []
        for point in points:
            if not point:
                continue
            info[str(point)] = {
                "label": str(node.get("label") or ""),
                "fstype": str(node.get("fstype") or ""),
                "size": int(node.get("size") or 0),
                "tran": tran,
                "removable": bool(node.get("rm")),
            }
        for child in node.get("children") or []:
            if isinstance(child, dict):
                walk(child, tran)

    for device in payload.get("blockdevices") or []:
        if isinstance(device, dict):
            walk(device)
    return info


def _disk_usage(path: Path) -> tuple:
    try:
        usage = shutil.disk_usage(str(path))
        return int(usage.total), int(usage.free)
    except OSError:
        return 0, 0


def _windows_disks() -> List[Dict[str, Any]]:
    import ctypes
    import string

    disks: List[Dict[str, Any]] = []
    system_letter = (os.environ.get("SystemDrive") or "C:").rstrip("\\").upper()
    kernel32 = getattr(getattr(ctypes, "windll", None), "kernel32", None)
    for letter in string.ascii_uppercase:
        root = f"{letter}:\\"
        if not os.path.isdir(root):
            continue
        drive_type = 0
        volume = ""
        try:
            if kernel32 is not None:
                kernel32.GetDriveTypeW.argtypes = [ctypes.c_wchar_p]
                kernel32.GetDriveTypeW.restype = ctypes.c_uint
                kernel32.GetVolumeInformationW.argtypes = [
                    ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint,
                    ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
                    ctypes.c_wchar_p, ctypes.c_uint,
                ]
                kernel32.GetVolumeInformationW.restype = ctypes.c_int
                drive_type = int(kernel32.GetDriveTypeW(root))
                if drive_type in (2, 3):
                    buffer = ctypes.create_unicode_buffer(261)
                    kernel32.GetVolumeInformationW(root, buffer, 261, None, None, None, None, 0)
                    volume = buffer.value.strip()
        except Exception:
            volume = ""
        if drive_type not in (0, 2, 3):
            continue
        if drive_type == 2:
            kind = "external"
        elif f"{letter}:" == system_letter or drive_type == 0 and letter == "C" and os.name == "nt":
            kind = "system"
        else:
            kind = "local"
        total, free = _disk_usage(Path(root))
        if kind == "system":
            base, detail = "系统盘", "系统所在磁盘"
        elif kind == "external":
            base, detail = "可移动磁盘", "USB / 可移动磁盘"
        else:
            base, detail = "本地磁盘", "本机磁盘"
        label = f"{base} ({letter}:)" + (f" · {volume}" if volume else "")
        disks.append({
            "label": label, "path": root, "kind": kind, "detail": detail,
            "device": f"{letter}:", "total": total, "free": free,
        })
    disks.sort(key=lambda item: (0 if item["kind"] == "system" else 1, item["path"]))
    return disks


def _host_disks() -> List[Dict[str, Any]]:
    """可访问的磁盘列表：系统盘、本机数据盘、外接 U 盘 / 移动硬盘。"""
    if os.name == "nt":
        return _windows_disks()
    disks: List[Dict[str, Any]] = []
    try:
        lines = Path("/proc/mounts").read_text(encoding="utf-8", errors="ignore").splitlines()
    except OSError:
        lines = []
    info = _lsblk_mount_info()
    seen = set()
    for line in lines:
        parts = line.split()
        if len(parts) < 3:
            continue
        device = _decode_mount_path(parts[0])
        mount = _decode_mount_path(parts[1])
        fstype = parts[2].lower()
        if fstype not in _MOUNT_FS_TYPES:
            continue
        if mount in seen or mount.startswith(("/snap", "/var/lib/docker", "/boot")):
            continue
        path = Path(mount)
        if not path.is_dir():
            continue
        meta = info.get(mount, {})
        external = (
            mount.startswith(("/media/", "/run/media/", "/mnt/"))
            or meta.get("tran") == "usb"
            or bool(meta.get("removable"))
        )
        data_disk = mount in ("/home", "/data") or mount.startswith(("/home/", "/data/"))
        if mount != "/" and not external and not data_disk:
            continue
        seen.add(mount)
        total, free = _disk_usage(path)
        volume = str(meta.get("label") or "").strip()
        shown_fs = str(meta.get("fstype") or fstype).upper()
        if mount == "/":
            kind = "system"
            label = "系统盘 (/)" + (f" · {volume}" if volume and volume not in ("rootfs", "bootfs") else "")
            detail = f"{shown_fs} · 系统所在磁盘"
        elif external:
            kind = "external"
            label = f"外接磁盘 · {volume or path.name or mount}"
            detail = ("USB 移动磁盘" if meta.get("tran") == "usb" or meta.get("removable") else "外接存储") + f" · {shown_fs}"
        else:
            kind = "local"
            label = f"数据盘 · {volume or path.name or mount}"
            detail = f"{shown_fs} · {mount}"
        disks.append({
            "label": label, "path": mount, "kind": kind, "detail": detail,
            "device": device, "total": total, "free": free,
        })
    disks.sort(key=lambda item: (0 if item["kind"] == "system" else 1, item["label"].casefold()))
    return disks


def _audio_count_in(directory: Path) -> int:
    exts = {ext.lower() for ext in (_cfg().get("library.extensions") or audio.READABLE_EXTS)}
    count = 0
    try:
        with os.scandir(directory) as it:
            for entry in it:
                if entry.is_file() and Path(entry.name).suffix.lower() in exts:
                    count += 1
    except OSError:
        pass
    return count


@bp.get("/fs/list")
def fs_list():
    raw = (request.args.get("path") or "").strip()
    roots = _shortcut_roots()
    disks = _host_disks()
    if not raw:
        return jsonify({"path": "", "parent": "", "roots": roots, "disks": disks, "dirs": [], "audio_count": 0})
    target = Path(raw).expanduser()
    try:
        target = target.resolve()
    except OSError:
        raise ApiError("路径无法解析", 400)
    if not target.is_dir():
        raise ApiError("目录不存在", 404)
    dirs = []
    try:
        with os.scandir(target) as it:
            for entry in it:
                try:
                    if not entry.is_dir():
                        continue
                    if entry.name.startswith("."):
                        continue
                    child = Path(entry.path)
                    dirs.append(
                        {
                            "name": entry.name,
                            "path": str(child),
                            "audio_count": _audio_count_in(child),
                            "writable": os.access(child, os.W_OK),
                        }
                    )
                except OSError:
                    continue
    except PermissionError:
        raise ApiError("没有权限读取这个目录", 403)
    dirs.sort(key=lambda item: item["name"].casefold())
    parent = str(target.parent) if target.parent != target else ""
    return jsonify(
        {
            "path": str(target),
            "parent": parent,
            "roots": roots,
            "disks": disks,
            "dirs": dirs[:500],
            "audio_count": _audio_count_in(target),
            "truncated": len(dirs) > 500,
        }
    )


@bp.post("/setup")
def setup():
    data = _body()
    raw = str(data.get("path") or "").strip()
    if not raw:
        raise ApiError("请提供音乐文件夹路径")
    target = Path(raw).expanduser()
    try:
        target = target.resolve()
    except OSError:
        raise ApiError("路径无法解析")
    if not target.is_dir():
        raise ApiError("文件夹不存在")
    if str(target) in ("/", "\\") or (len(str(target)) <= 3 and os.name == "nt"):
        raise ApiError("不能把整个磁盘根目录作为音乐文件夹")
    if not os.access(target, os.R_OK):
        raise ApiError("没有读取权限")
    cfg = _cfg()
    old = cfg.music_dir_str
    reset = bool(data.get("reset")) or bool(old and Path(old) != target)
    cfg.set("music_dir", str(target)).save()
    if reset:
        db.clear_library(_paths())
    job_id = jobs.start_scan(cfg, _paths(), _manager(), full=False)
    db.log_activity("选择音乐目录", "ok", str(target), source="web", paths=_paths())
    return jsonify({"ok": True, "music_dir": str(target), "job_id": job_id, "reset": reset})


# ---------------------------------------------------------------------------
# 曲库
# ---------------------------------------------------------------------------

def _duplicate_ids() -> List[int]:
    groups = db.find_duplicates(paths=_paths())
    ids: List[int] = []
    for group in groups:
        ids.extend(int(track["id"]) for track in group["tracks"])
    return ids


@bp.get("/artists")
def list_artists():
    query = request.args.get("q", "").strip().casefold()
    tracks = db.all_tracks(_paths())
    groups = group_artist_tracks(tracks)
    images = load_image_cache(_paths())
    items = []
    for key, group in groups.items():
        name = group["name"]
        if query and query not in name.casefold():
            continue
        first = group["tracks"][0]
        data = track_json(first)
        image = images.get(key, "") or images.get(artist_key(name), "")
        if not image:
            for variant in group.get("names", {}):
                image = images.get(artist_key(variant), "")
                if image:
                    break
        album_names = {
            str(track.get("album") or "未知专辑").strip() or "未知专辑"
            for track in group["tracks"]
        }
        duration = 0.0
        for track in group["tracks"]:
            duration += float(track.get("duration") or 0)
        item = {
            "name": name,
            "cover_url": data.get("cover_url") or "",
            "image_url": (image + "?param=240y240") if image and "music.126.net" in image and "?" not in image else image,
            "track_count": len(group["tracks"]),
            "album_count": len(album_names),
            "duration": duration,
            "duration_text": format_duration(duration),
        }
        items.append(item)
    items.sort(key=lambda item: (-item["track_count"], item["name"]))
    queue_artist_images([item["name"] for item in items if not item["image_url"]], _paths())
    return jsonify({"ok": True, "items": items, "total": len(items)})


@bp.get("/artist-image")
def artist_image():
    name = request.args.get("name", "").strip()
    if not name:
        raise ApiError("缺少歌手名")
    image = cached_artist_image(name, _paths())
    if not image:
        # 不在请求线程里等网易云；后台抓取，避免拖慢歌手详情接口。
        threading.Thread(
            target=prefetch_artist_image,
            args=(name, _paths()),
            name="artist-image-prefetch",
            daemon=True,
        ).start()
    return jsonify({"ok": True, "url": image})


@bp.get("/artist")
def artist_detail():
    name = request.args.get("name", "").strip()
    if not name:
        raise ApiError("缺少歌手名")
    groups = group_artist_tracks(db.all_tracks(_paths()))
    group = groups.get(artist_key(name))
    if group is None:
        # 列表显示的是合并后的规范名（例如“G.E.M. 邓紫棋”），
        # 其 key 可能对应被合并的短名，不能只按 artist_key 查一次。
        for candidate in groups.values():
            if candidate["name"] == name or artist_key(candidate["name"]) == artist_key(name):
                group = candidate
                break
    if group is None:
        return jsonify({"ok": False, "error": "找不到这个歌手"}), 404
    name = group["name"]
    tracks = group["tracks"]
    data = track_json(tracks[0])
    albums: Dict[str, Dict[str, Any]] = {}
    songs = []
    for track in tracks:
        song = track_json(track)
        songs.append(song)
        album_name = str(track.get("album") or "未知专辑").strip() or "未知专辑"
        album = albums.get(album_name)
        if album is None:
            album = {
                "name": album_name,
                "year": track.get("year") or "",
                "cover_url": song.get("cover_url") or "",
                "track_count": 0,
                "tracks": [],
            }
            albums[album_name] = album
        album["track_count"] += 1
        album["tracks"].append(song)
    images = load_image_cache(_paths())
    return jsonify(
        {
            "ok": True,
            "artist": {
                "name": name,
                "cover_url": data.get("cover_url") or "",
                "image_url": (images.get(group["key"], "") + "?param=320y320") if images.get(group["key"]) and "music.126.net" in images.get(group["key"], "") and "?" not in images.get(group["key"], "") else images.get(group["key"], ""),
                "track_count": len(tracks),
                "album_count": len(albums),
                "tracks": songs,
                "albums": sorted(albums.values(), key=lambda album: (str(album.get("year") or ""), album["name"])),
            },
        }
    )


@bp.get("/tracks")
def list_tracks():
    cfg = _cfg()
    query = request.args.get("q", "").strip()
    filter_name = request.args.get("filter", "all") or "all"
    sort = request.args.get("sort", "artist") or "artist"
    page = int(request.args.get("page", 1) or 1)
    page_size = int(request.args.get("page_size", cfg.get("web.page_size") or 60) or 60)
    ids = None
    if filter_name == "duplicates":
        ids = _duplicate_ids()
    items, total = db.list_tracks(
        query=query,
        filter_name=filter_name,
        sort=sort,
        page=page,
        page_size=page_size,
        ids=ids,
        paths=_paths(),
    )
    return jsonify(
        {
            "items": [track_json(item) for item in items],
            "total": total,
            "page": page,
            "page_size": max(1, min(200, page_size)),
            "filter": filter_name,
            "counts": db.filter_counts(_paths()),
        }
    )


@bp.post("/desktop/close")
def desktop_close():
    close = current_app.config.get("MORG_DESKTOP_CLOSE")
    if not close:
        raise ApiError("当前不是桌面模式")
    close()
    return jsonify({"ok": True})


_DESKTOP_LYRICS: Dict[str, Any] = {
    "visible": False,
    "current": "",
    "next": "",
    "title": "",
    "playing": False,
    "command": "",
    "seq": 0,
}


@bp.get("/desktop/lyrics-state")
def desktop_lyrics_state():
    return jsonify({"ok": True, **_DESKTOP_LYRICS})


@bp.post("/desktop/lyrics-state")
def desktop_lyrics_update():
    body = _body()
    for key in ("current", "next", "title"):
        if key in body:
            _DESKTOP_LYRICS[key] = str(body.get(key) or "")[:500]
    if "playing" in body:
        _DESKTOP_LYRICS["playing"] = bool(body.get("playing"))
    return jsonify({"ok": True, "visible": _DESKTOP_LYRICS["visible"]})


@bp.post("/desktop/lyrics-toggle")
def desktop_lyrics_toggle():
    body = _body()
    if "visible" in body:
        _DESKTOP_LYRICS["visible"] = bool(body.get("visible"))
    else:
        _DESKTOP_LYRICS["visible"] = not _DESKTOP_LYRICS["visible"]
    return jsonify({"ok": True, "visible": _DESKTOP_LYRICS["visible"]})


@bp.post("/desktop/lyrics-command")
def desktop_lyrics_command():
    body = _body()
    action = str(body.get("action") or "").strip()
    if action not in ("prev", "next", "toggle"):
        raise ApiError("不支持的歌词控制")
    _DESKTOP_LYRICS["command"] = action
    _DESKTOP_LYRICS["seq"] = int(_DESKTOP_LYRICS.get("seq") or 0) + 1
    return jsonify({"ok": True, "seq": _DESKTOP_LYRICS["seq"]})


@bp.get("/source/catalog")
def source_catalog():
    from .. import sources

    sources.warmup()
    return jsonify({"ok": True, "available": sources.available(), "sources": sources.sources_payload(), "error": sources.MUSICDL_IMPORT_ERROR})


@bp.get("/source/search")
def source_search():
    from .. import sources

    keyword = (request.args.get("q") or "").strip()
    raw = (request.args.get("sources") or "").strip()
    selected = [item for item in raw.split(",") if item in sources.SUPPORTED_SOURCES]
    if not selected:
        selected = [item for item in sources.SOURCE_ORDER if sources.SUPPORTED_SOURCES[item]["default"]]
    if not keyword:
        raise ApiError("请输入搜索关键词")

    @stream_with_context
    def generate():
        yield "retry: 10000\n\n"
        for message in sources.search_stream(keyword, selected):
            yield message

    return Response(
        generate(),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@bp.post("/source/download")
def source_download():
    from .. import sources

    body = _body()
    token = str(body.get("token") or "").strip()
    if not token:
        raise ApiError("缺少曲目 token")
    local = sources.local_match_for_token(token, _paths())
    if local and not body.get("force"):
        return jsonify({"ok": False, "already_downloaded": True, "local": local, "error": "本地曲库已下载这首歌"}), 409
    download_id = sources.start_download(token, str(_cfg().music_dir or ""), _paths(), _cfg())
    return jsonify({"ok": True, "download_id": download_id})


@bp.get("/source/download/<download_id>/progress")
def source_download_progress(download_id: str):
    from .. import sources

    @stream_with_context
    def generate():
        yield "retry: 10000\n\n"
        while True:
            record = sources.get_download(download_id)
            if not record:
                yield 'event: error\ndata: {"message":"unknown download"}\n\n'
                return
            yield "event: progress\ndata: " + json.dumps(record, ensure_ascii=False) + "\n\n"
            if record.get("status") in ("done", "error"):
                return
            time.sleep(0.3)

    return Response(
        generate(),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@bp.get("/source/local")
def source_local():
    """查询当前音源条目对应的精确本地文件（下载入库后前端用它补上 track id）。"""
    from .. import sources

    token = str(request.args.get("token") or "").strip()
    if not token:
        raise ApiError("缺少曲目 token")
    return jsonify({"ok": True, "local": sources.local_match_for_token(token, _paths())})


@bp.get("/source/stream/<token>")
def source_stream(token: str):
    import requests
    from .. import sources

    entry = sources.REGISTRY.get(token)
    if not entry:
        return Response(status=404)
    song = entry["song_info"]
    url = getattr(song, "download_url", None)
    if not isinstance(url, str) or not url.startswith("http"):
        return Response(status=404)
    headers = dict(entry["headers"])
    range_header = request.headers.get("Range")
    if range_header:
        headers["Range"] = range_header
    try:
        upstream = requests.get(url, headers=headers, cookies=entry["cookies"], stream=True, timeout=(10, 30), verify=False)
    except Exception:
        return Response(status=502)
    ext = (str(getattr(song, "ext", "") or "mp3")).lower().lstrip(".")
    response_headers = {
        "Content-Type": sources.RESULT_EXT_TO_MIME.get(ext, "application/octet-stream"),
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-cache",
    }
    for name in ("Content-Length", "Content-Range"):
        if name in upstream.headers:
            response_headers[name] = upstream.headers[name]

    def generate():
        try:
            for chunk in upstream.iter_content(chunk_size=64 * 1024):
                if chunk:
                    yield chunk
        finally:
            upstream.close()

    return Response(generate(), status=upstream.status_code, headers=response_headers)


@bp.get("/source/cover/<token>")
def source_cover(token: str):
    import requests
    from .. import sources

    entry = sources.REGISTRY.get(token)
    if not entry:
        return Response(status=404)
    url = getattr(entry["song_info"], "cover_url", None)
    if not isinstance(url, str) or not url.startswith("http"):
        return Response(status=404)
    try:
        upstream = requests.get(
            url,
            headers={"User-Agent": entry["headers"].get("User-Agent", "Mozilla/5.0")},
            timeout=(10, 20),
            verify=False,
        )
        return Response(
            upstream.content,
            status=upstream.status_code,
            headers={"Content-Type": upstream.headers.get("Content-Type", "image/jpeg"), "Cache-Control": "public, max-age=86400"},
        )
    except Exception:
        return Response(status=502)


@bp.get("/source/lyric/<token>")
def source_lyric(token: str):
    from .. import sources

    entry = sources.REGISTRY.get(token)
    if not entry:
        return jsonify({"ok": False, "lyric": ""})
    return jsonify({"ok": True, "lyric": getattr(entry["song_info"], "lyric", "") or ""})


@bp.get("/source/override/<source>")
def source_override_get(source: str):
    from .. import sources

    if source not in sources.SUPPORTED_SOURCES:
        raise ApiError("未知音源")
    return jsonify({"ok": True, "source": source, "code": sources.load_overrides().get(source, "")})


@bp.post("/source/override")
def source_override_save():
    from .. import sources

    body = _body()
    source = str(body.get("source") or "").strip()
    code = str(body.get("code") or "")
    if source not in sources.SUPPORTED_SOURCES:
        raise ApiError("未知音源")
    try:
        compile(code, f"<source-override:{source}>", "exec") if code.strip() else None
    except SyntaxError as exc:
        raise ApiError(f"代码语法错误：{exc.msg}（第 {exc.lineno} 行）")
    sources.save_override(source, code)
    return jsonify({"ok": True})


@bp.get("/tracks/<int:track_id>")
def track_detail(track_id: int):
    track = _track_or_404(track_id)
    lyrics, source = audio.read_lyrics(track["path"])
    parsed = parse_lrc(lyrics)
    cover = audio.read_cover(track["path"])
    service = RepairService(_cfg(), _paths())
    query = build_query(track)
    latest_backup = audio.latest_backup(track["path"], _paths().backup_dir)
    data = track_json(track)
    data.update(
        {
            "lyrics": {
                "text": lyrics,
                "source": source,
                "synced": parsed["synced"],
                "lines": parsed["lines"],
                "meta": parsed["meta"],
            },
            "cover": {
                "present": bool(cover),
                "width": cover.width if cover else 0,
                "height": cover.height if cover else 0,
                "bytes": len(cover.data) if cover else 0,
                "source": cover.source if cover else "",
            },
            "query": {
                "title": query.title,
                "artist": query.artist,
                "album": query.album,
                "duration": query.duration,
                "search_text": query.search_text,
            },
            "backup": latest_backup or "",
            "exists": Path(track["path"]).is_file(),
        }
    )
    return jsonify(data)


@bp.patch("/tracks/<int:track_id>")
def update_track(track_id: int):
    track = _track_or_404(track_id)
    data = _body()
    if "favorite" in data:
        db.set_favorite(track_id, bool(data["favorite"]), _paths())
    if "offset_ms" in data:
        try:
            offset = int(data["offset_ms"])
        except (TypeError, ValueError):
            raise ApiError("offset_ms 必须是整数")
        db.set_offset(track_id, offset, _paths())
    updated = db.get_track(track_id, _paths()) or track
    return jsonify({"ok": True, "track": track_json(updated)})


@bp.post("/tracks/<int:track_id>/play")
def mark_play(track_id: int):
    _track_or_404(track_id)
    db.mark_played(track_id, _paths())
    return jsonify({"ok": True})


@bp.get("/tracks/<int:track_id>/lyrics")
def get_lyrics(track_id: int):
    track = _track_or_404(track_id)
    text, source = audio.read_lyrics(track["path"])
    parsed = parse_lrc(text)
    return jsonify(
        {
            "text": text,
            "source": source,
            "synced": parsed["synced"],
            "lines": parsed["lines"],
            "meta": parsed["meta"],
            "offset_ms": int(track.get("lyrics_offset_ms") or 0),
        }
    )


def _sync_media_track(track: Dict[str, Any]) -> List[str]:
    """标签/歌词/封面被手动修改后，同步通知已启用的媒体服务器。"""
    try:
        return jobs.notify_media_servers(_cfg(), _paths(), changed_paths=[str(track.get("path") or "")])
    except Exception as exc:
        return [f"媒体服务器同步失败：{str(exc)[:160]}"]


@bp.put("/tracks/<int:track_id>/lyrics")
def put_lyrics(track_id: int):
    track = _track_or_404(track_id)
    data = _body()
    text = str(data.get("text") or "")
    if len(text) > 300_000:
        raise ApiError("歌词过长")
    service = RepairService(_cfg(), _paths())
    try:
        result = service.apply_lyrics_text(track, text, source="网页编辑")
    except (ValueError, FileNotFoundError) as exc:
        raise ApiError(str(exc))
    if "offset_ms" in data:
        db.set_offset(track_id, int(data["offset_ms"]), _paths())
    updated = db.get_track(track_id, _paths()) or track
    return jsonify({"ok": True, "result": result, "track": track_json(updated), "sync": _sync_media_track(updated)})


@bp.post("/tracks/<int:track_id>/tags")
def put_tags(track_id: int):
    track = _track_or_404(track_id)
    data = _body()
    patch = data.get("tags") if isinstance(data.get("tags"), dict) else data
    service = RepairService(_cfg(), _paths())
    try:
        result = service.update_tags(track, patch or {})
    except (ValueError, FileNotFoundError) as exc:
        raise ApiError(str(exc))
    updated = db.get_track(track_id, _paths()) or track
    return jsonify({"ok": True, "result": result, "track": track_json(updated), "sync": _sync_media_track(updated)})


@bp.post("/tracks/<int:track_id>/undo")
def undo_track(track_id: int):
    track = _track_or_404(track_id)
    service = RepairService(_cfg(), _paths())
    try:
        result = service.undo(track)
    except (FileNotFoundError, audio.AudioError) as exc:
        raise ApiError(str(exc), 404)
    updated = db.get_track(track_id, _paths()) or track
    return jsonify({"ok": True, "result": result, "track": track_json(updated), "sync": _sync_media_track(updated)})


# ---------------------------------------------------------------------------
# 修复
# ---------------------------------------------------------------------------

@bp.post("/tracks/<int:track_id>/repair")
def repair_track(track_id: int):
    track = _track_or_404(track_id)
    data = _body()
    targets = data.get("targets") or _cfg().get("repair.targets") or ["lyrics", "cover"]
    targets = [t for t in targets if t in ("lyrics", "cover", "tags")]
    job_id = jobs.start_single(
        _cfg(),
        _paths(),
        _manager(),
        track_id=int(track["id"]),
        targets=targets,
        force=bool(data.get("force")),
        source="web",
    )
    if not job_id:
        running = [job for job in _manager().running("repair") if job.meta.get("track_id") == track_id]
        if running:
            return jsonify({"ok": True, "job_id": running[0].id, "already_running": True})
        raise ApiError("无法创建修复任务")
    return jsonify({"ok": True, "job_id": job_id})


@bp.post("/tracks/<int:track_id>/auto-fix")
def auto_fix_track(track_id: int):
    """播放时按需修复：只在开启开关且确实缺内容时排队。"""
    cfg = _cfg()
    if not cfg.get("automation.fix_on_play", True):
        return jsonify({"queued": False, "reason": "播放时自动修复未开启"})
    track = _track_or_404(track_id)
    missing = []
    if not track.get("has_lyrics"):
        missing.append("lyrics")
    if not track.get("has_cover"):
        missing.append("cover")
    timing_bad = str(track.get("lyrics_timing_status") or "") in ("broken", "suspect")
    if timing_bad and "lyrics" not in missing:
        missing.insert(0, "lyrics")
    if not missing:
        return jsonify({"queued": False, "reason": "歌词与封面都已存在"})
    job_id = jobs.start_single(
        cfg,
        _paths(),
        _manager(),
        track_id=track_id,
        targets=missing,
        force=timing_bad,
        source="play",
    )
    if not job_id:
        return jsonify({"queued": False, "reason": "这首歌正在修复中"})
    return jsonify({"queued": True, "job_id": job_id, "targets": missing, "timing": timing_bad})


@bp.get("/tracks/<int:track_id>/candidates")
def candidates(track_id: int):
    track = _track_or_404(track_id)
    kind = request.args.get("kind", "lyrics")
    if kind not in ("lyrics", "cover"):
        raise ApiError("kind 只能是 lyrics 或 cover")
    service = RepairService(_cfg(), _paths())
    try:
        reset_breakers()
        report = service.search_lyrics(track, limit=10) if kind == "lyrics" else service.search_covers(track, limit=10)
    except Exception as exc:
        raise ApiError(f"检索失败：{exc}", 502)
    payload = report.to_dict(limit=12)
    if kind == "cover":
        for item, hit in zip(payload["hits"], report.hits):
            referer = str(hit.extra.get("referer") or "")
            params = {"url": hit.url}
            if referer:
                params["referer"] = referer
            item["preview_url"] = "/media/preview?" + urllib.parse.urlencode(params)
            item["referer"] = referer
    payload["existing"] = {
        "has_lyrics": bool(track.get("has_lyrics")),
        "has_cover": bool(track.get("has_cover")),
    }
    return jsonify(payload)


@bp.post("/tracks/<int:track_id>/trash")
def trash_track(track_id: int):
    track = _track_or_404(track_id)
    cfg = _cfg()
    music_dir = cfg.music_dir
    if not music_dir:
        raise ApiError("尚未设置音乐目录")
    source = Path(track["path"])
    try:
        relative = source.resolve().relative_to(Path(music_dir).resolve())
    except (ValueError, OSError):
        raise ApiError("文件不在音乐目录内")
    if not source.is_file():
        raise ApiError("文件不存在")
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    trash_root = _paths().trash_dir / stamp
    targets = [source]
    for suffix in (".lrc", ".LRC", ".jpg", ".jpeg", ".png", ".JPG", ".JPEG", ".PNG"):
        sidecar = source.with_suffix(suffix)
        # Windows 文件系统不区分大小写，.lrc 与 .LRC 会命中同一个文件，
        # 必须按真实路径去重，否则第二次移动会报“找不到文件”。
        if sidecar.is_file() and all(sidecar.resolve() != item.resolve() for item in targets):
            targets.append(sidecar)
    moved = []
    try:
        for path in targets:
            rel = path.resolve().relative_to(Path(music_dir).resolve())
            target = trash_root / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            counter = 1
            while target.exists():
                target = target.with_name(f"{target.stem} ({counter}){target.suffix}")
                counter += 1
            shutil.move(str(path), str(target))
            moved.append(str(target))
        db.delete_track(track_id, _paths())
    except OSError as exc:
        raise ApiError(f"移入回收站失败：{exc}")
    db.log_activity("删除歌曲", "ok", f"移入回收站：{track.get('title') or track.get('filename') or track_id}", source="web", paths=_paths())
    return jsonify({"ok": True, "removed": len(moved), "trash_dir": str(trash_root)})


@bp.post("/tracks/<int:track_id>/no-lyrics")
def set_track_no_lyrics(track_id: int):
    track = _track_or_404(track_id)
    data = _body()
    value = bool(data.get("value", True))
    db.set_no_lyrics(track_id, value, _paths())
    updated = db.get_track(track_id, _paths()) or track
    return jsonify({"ok": True, "track": track_json(updated)})


@bp.post("/tracks/<int:track_id>/apply")
def apply_candidate(track_id: int):
    track = _track_or_404(track_id)
    data = _body()
    kind = data.get("kind")
    candidate = data.get("candidate") or {}
    service = RepairService(_cfg(), _paths())
    try:
        if kind == "lyrics":
            text = candidate.get("text") if isinstance(candidate, dict) else ""
            if not text:
                raise ApiError("缺少歌词文本")
            result = service.apply_lyrics_text(track, str(text), source=str(candidate.get("provider_label") or "网页选择"))
        elif kind == "cover":
            if not candidate.get("url"):
                raise ApiError("缺少封面地址")
            result = service.apply_cover_candidate(track, candidate)
        else:
            raise ApiError("kind 只能是 lyrics 或 cover")
    except ApiError:
        raise
    except Exception as exc:
        raise ApiError(f"应用失败：{exc}", 422)
    updated = db.get_track(track_id, _paths()) or track
    return jsonify({"ok": True, "result": result, "track": track_json(updated), "sync": _sync_media_track(updated)})


@bp.post("/tracks/<int:track_id>/cover-upload")
def cover_upload(track_id: int):
    track = _track_or_404(track_id)
    file = request.files.get("file")
    if not file:
        raise ApiError("没有上传文件")
    data = file.read(12 * 1024 * 1024 + 1)
    if len(data) > 12 * 1024 * 1024:
        raise ApiError("图片不能超过 12MB")
    service = RepairService(_cfg(), _paths())
    try:
        result = service.apply_cover_bytes(track, data, source="上传图片", allow_small=True)
    except Exception as exc:
        raise ApiError(f"封面写入失败：{exc}", 422)
    updated = db.get_track(track_id, _paths()) or track
    return jsonify({"ok": True, "result": result, "track": track_json(updated), "sync": _sync_media_track(updated)})


# ---------------------------------------------------------------------------
# 任务
# ---------------------------------------------------------------------------

@bp.post("/scan")
def scan():
    data = _body()
    job_id = jobs.start_scan(_cfg(), _paths(), _manager(), full=bool(data.get("full")))
    running = [job for job in _manager().running("scan") if job.id == job_id]
    return jsonify({"ok": True, "job_id": job_id, "already_running": bool(running)})


@bp.post("/repair/batch")
def repair_batch():
    data = _body()
    cfg = _cfg()
    targets = [t for t in (data.get("targets") or cfg.get("repair.targets") or ["lyrics", "cover"]) if t in ("lyrics", "cover", "tags")]
    if not targets:
        raise ApiError("请至少选择一个修复目标")
    filter_name = str(data.get("filter") or "all")
    if filter_name not in (
        "all",
        "missing_any",
        "missing_cover",
        "missing_lyrics",
        "missing_both",
        "issues",
        "unsynced_lyrics",
        "no_embedded_cover",
        "bad_lyrics",
        "lyrics_timing",
    ):
        raise ApiError("不支持的筛选条件")
    limit = int(data.get("limit") or 0)
    ids = data.get("ids") if isinstance(data.get("ids"), list) else None
    job_id = jobs.start_batch(
        cfg,
        _paths(),
        _manager(),
        ids=ids,
        filter_name=filter_name,
        targets=targets,
        force=bool(data.get("force")),
        dry_run=bool(data.get("dry_run")),
        limit=max(0, min(2000, limit)),
        source="web",
    )
    return jsonify({"ok": True, "job_id": job_id})


@bp.get("/jobs")
def list_jobs():
    return jsonify({"items": _manager().list(int(request.args.get("limit", 20) or 20))})


@bp.get("/jobs/<job_id>")
def get_job(job_id: str):
    job = _manager().get(job_id)
    if not job:
        raise ApiError("任务不存在", 404)
    return jsonify(job.to_dict())


@bp.post("/jobs/<job_id>/cancel")
def cancel_job(job_id: str):
    ok = _manager().cancel(job_id)
    return jsonify({"ok": ok})


# ---------------------------------------------------------------------------
# 重复 / 活动 / 设置
# ---------------------------------------------------------------------------

@bp.get("/duplicates")
def duplicates():
    groups = db.find_duplicates(paths=_paths())
    data = []
    for group in groups:
        data.append(
            {
                "key": group["key"],
                "signature": group.get("signature") or "",
                "confidence": group.get("confidence") or "medium",
                "reason": group["reason"],
                "keep_id": group["keep_id"],
                "tracks": [track_json(track) for track in group["tracks"]],
            }
        )
    return jsonify(
        {
            "groups": data,
            "total": sum(len(item["tracks"]) for item in data),
            "ignored": db.ignored_duplicate_count(_paths()),
        }
    )


@bp.post("/duplicates/ignore")
def ignore_duplicates():
    data = _body()
    track_id = int(data.get("track_id") or 0)
    if not track_id:
        raise ApiError("缺少歌曲 ID")
    signature = duplicate_service.ignore_for_track(track_id, _paths())
    if not signature:
        raise ApiError("没有找到这个重复分组")
    return jsonify({"ok": True, "signature": signature, "ignored": db.ignored_duplicate_count(_paths())})


@bp.delete("/duplicates/ignored")
def clear_ignored_duplicates():
    db.set_meta("duplicates.ignored", "[]", _paths())
    return jsonify({"ok": True, "ignored": 0})


@bp.post("/duplicates/auto-clean")
def auto_clean_duplicates():
    cfg = _cfg()
    result = duplicate_service.clean_confident(cfg, _paths(), source="duplicates-auto")
    now = datetime.now().isoformat(timespec="seconds")
    cfg.set("duplicates.last_run_at", now)
    cfg.set("duplicates.last_ok", not result.get("errors"))
    cfg.set("duplicates.last_result", f"清理 {len(result.get('moved') or [])} 首，保留每组最佳音质")
    cfg.set("duplicates.last_count", len(result.get("moved") or []))
    cfg.save()
    return jsonify({"ok": True, **result, "config": cfg.get("duplicates") or {}})


@bp.post("/duplicates/trash")
def trash_duplicates():
    data = _body()
    ids = data.get("remove_ids") or []
    if not isinstance(ids, list) or not ids:
        raise ApiError("请选择要移入回收站的文件")
    if len(ids) > 100:
        raise ApiError("一次最多处理 100 个文件")
    cfg = _cfg()
    music_dir = cfg.music_dir
    if not music_dir:
        raise ApiError("尚未设置音乐目录")
    moved = []
    errors = []
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    for track_id in ids:
        track = db.get_track(int(track_id), _paths())
        if not track:
            errors.append({"id": track_id, "error": "记录不存在"})
            continue
        source = Path(track["path"])
        try:
            source.resolve().relative_to(music_dir.resolve())
        except (ValueError, OSError):
            errors.append({"id": track_id, "error": "文件不在音乐目录内"})
            continue
        if not source.is_file():
            errors.append({"id": track_id, "error": "文件不存在"})
            continue
        try:
            relative = source.resolve().relative_to(music_dir.resolve())
        except ValueError:
            relative = Path(source.name)
        target = _paths().trash_dir / stamp / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        counter = 1
        while target.exists():
            target = target.with_name(f"{target.stem} ({counter}){target.suffix}")
            counter += 1
        try:
            shutil.move(str(source), str(target))
            db.delete_track(int(track_id), _paths())
            moved.append({"id": track_id, "target": str(target), "title": track_display(track)})
        except OSError as exc:
            errors.append({"id": track_id, "error": str(exc)})
    if moved:
        db.log_activity(
            "移入回收站",
            "ok",
            f"移动 {len(moved)} 个文件到 {_paths().trash_dir / stamp}",
            source="web",
            paths=_paths(),
        )
    return jsonify({"ok": True, "moved": moved, "errors": errors, "trash_dir": str(_paths().trash_dir / stamp)})


def _trash_items(limit: Optional[int] = 200) -> List[Dict[str, Any]]:
    root = _paths().trash_dir
    if not root.is_dir():
        return []
    items: List[Dict[str, Any]] = []
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        rel = path.relative_to(root)
        if len(rel.parts) < 2:
            continue
        stamp = rel.parts[0]
        original = Path(*rel.parts[1:])
        try:
            stat = path.stat()
        except OSError:
            continue
        items.append({
            "id": rel.as_posix(),
            "stamp": stamp,
            "name": original.name,
            "original_path": original.as_posix(),
            "size": stat.st_size,
            "mtime": datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds"),
            "is_audio": original.suffix.lower() in {".flac", ".mp3", ".m4a", ".mp4", ".ogg", ".opus", ".wav", ".aiff", ".aif", ".ape", ".wv"},
        })
    items.sort(key=lambda item: item["mtime"], reverse=True)
    return items if limit is None else items[:limit]


@bp.get("/trash")
def list_trash():
    items = _trash_items(limit=None)
    total_size = sum(int(item["size"]) for item in items)
    return jsonify({"ok": True, "items": items[:200], "count": len(items), "size": total_size, "shown": len(items[:200]), "trash_dir": str(_paths().trash_dir)})


@bp.post("/trash/restore")
def restore_trash():
    body = _body()
    ids = body.get("items") if isinstance(body.get("items"), list) else []
    if not ids:
        raise ApiError("请选择要恢复的文件")
    root = _paths().trash_dir.resolve()
    music_dir = _cfg().music_dir
    if not music_dir:
        raise ApiError("尚未设置音乐目录")
    music_dir = Path(music_dir)
    restored: List[Dict[str, Any]] = []
    errors: List[Dict[str, Any]] = []
    for raw in ids[:200]:
        item_id = str(raw)
        source = (root / item_id).resolve()
        try:
            relative = source.relative_to(root)
        except ValueError:
            errors.append({"id": item_id, "error": "回收站路径不合法"})
            continue
        if len(relative.parts) < 2 or not source.is_file():
            errors.append({"id": item_id, "error": "文件不存在"})
            continue
        original = Path(*relative.parts[1:])
        target = music_dir / original
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            counter = 1
            while target.exists():
                target = target.with_name(f"{target.stem} (恢复{'' if counter == 1 else counter}){target.suffix}")
                counter += 1
        try:
            shutil.move(str(source), str(target))
            restored.append({"id": item_id, "path": str(target)})
        except OSError as exc:
            errors.append({"id": item_id, "error": str(exc)})
    if restored:
        try:
            jobs.start_scan(_cfg(), _paths())
        except Exception:
            pass
        db.log_activity("从回收站恢复", "ok", f"恢复了 {len(restored)} 个文件", source="web", paths=_paths())
    return jsonify({"ok": True, "restored": restored, "errors": errors})


def _trash_prune(root: Path, path: Path) -> None:
    current = path.parent
    while current != root and root in current.parents:
        try:
            current.rmdir()
        except OSError:
            break
        current = current.parent


@bp.post("/trash/delete")
def delete_trash():
    body = _body()
    ids = body.get("items") if isinstance(body.get("items"), list) else []
    if not ids:
        raise ApiError("请选择要永久删除的文件")
    root = _paths().trash_dir.resolve()
    removed: List[Dict[str, Any]] = []
    errors: List[Dict[str, Any]] = []
    for raw in ids[:500]:
        item_id = str(raw)
        source = (root / item_id).resolve()
        try:
            relative = source.relative_to(root)
        except ValueError:
            errors.append({"id": item_id, "error": "回收站路径不合法"})
            continue
        if len(relative.parts) < 2 or not source.is_file():
            errors.append({"id": item_id, "error": "文件不存在"})
            continue
        try:
            size = source.stat().st_size
            source.unlink()
            _trash_prune(root, source)
            removed.append({"id": item_id, "name": source.name, "size": size})
        except OSError as exc:
            errors.append({"id": item_id, "error": str(exc)})
    if removed:
        db.log_activity("永久删除回收站文件", "ok", f"永久删除 {len(removed)} 个文件", source="web", paths=_paths())
    items = _trash_items(limit=None)
    return jsonify({"ok": True, "removed": removed, "errors": errors,
                    "count": len(items), "size": sum(int(item["size"]) for item in items)})


@bp.post("/trash/clear")
def clear_trash():
    root = _paths().trash_dir.resolve()
    root.mkdir(parents=True, exist_ok=True)
    removed = 0
    total_size = 0
    if root.is_dir():
        for path in list(root.rglob("*")):
            if path.is_file():
                try:
                    total_size += path.stat().st_size
                    path.unlink()
                    removed += 1
                except OSError:
                    pass
        for path in sorted(root.iterdir(), key=lambda p: len(p.parts), reverse=True):
            try:
                if path.is_dir():
                    shutil.rmtree(path)
            except OSError:
                pass
    if removed:
        db.log_activity("清空回收站", "ok", f"清空 {removed} 个文件（{total_size} 字节）", source="web", paths=_paths())
    return jsonify({"ok": True, "removed": removed, "size": total_size, "count": 0, "remaining_size": 0})


@bp.get("/activity")
def activity():
    limit = int(request.args.get("limit", 40) or 40)
    return jsonify({"items": db.recent_activity(max(1, min(200, limit)), _paths())})


@bp.get("/logs")
def logs():
    limit = int(request.args.get("limit", 200) or 200)
    return jsonify({"lines": tail_log(_paths(), max(1, min(1000, limit)))})


@bp.get("/settings")
def get_settings():
    cfg = _cfg()
    return jsonify(
        {
            "config": cfg.as_dict(),
            "paths": cfg.paths.to_dict(),
            "providers": provider_catalog(),
            "has_password": cfg.has_web_password,
            "device_remember_days": get_device_remember_days(),
            "has_jellyfin_key": bool(cfg.get("jellyfin.api_key")),
            "music_dir": cfg.music_dir_str,
        }
    )


@bp.put("/settings")
def put_settings():
    data = _body()
    cfg = _cfg()
    patch = data.get("config") if isinstance(data.get("config"), dict) else data
    allowed = {"library", "repair", "providers", "playback", "conversion", "organization", "duplicates", "automation", "navidrome", "jellyfin", "ui"}
    clean: Dict[str, Any] = {}
    for key in allowed:
        if isinstance(patch.get(key), dict):
            clean[key] = patch[key]
    automation_patch = clean.get("automation")
    if isinstance(automation_patch, dict):
        for key in ("last_scan_at", "last_fix_at", "last_schedule_date"):
            automation_patch.pop(key, None)
    web_patch = patch.get("web") if isinstance(patch.get("web"), dict) else {}
    if web_patch.get("port") is not None:
        try:
            port = int(web_patch["port"])
            if not 1 <= port <= 65535:
                raise ValueError
            cfg.set("web.port", port)
        except (TypeError, ValueError):
            raise ApiError("端口必须是 1-65535 的整数")
    if web_patch.get("host"):
        cfg.set("web.host", str(web_patch["host"]))
    if web_patch.get("remember_days") is not None:
        try:
            days = int(web_patch["remember_days"])
            if not 0 <= days <= 365:
                raise ValueError
        except (TypeError, ValueError):
            raise ApiError("免密码登录天数必须是 0-365 的整数")
        # 免密码天数保存在当前设备的签名 Cookie 中，不写入全局配置，新设备仍需密码。
        set_device_remember_cookie(days)
        current_app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=max(1, days))
        if session.get("auth") is True:
            session["auth_at"] = time.time()
            session["remember_days"] = days
            session.permanent = days > 0
            session["page_seen"] = days > 0

    if "new_password" in data:
        password = str(data.get("new_password") or "")
        if len(password) < 4:
            raise ApiError("密码至少 4 位")
        cfg.set("web.password_hash", hash_password(password))
        # 当前会话已经通过验证，避免设置后立刻被踢下线；免登录天数仍按设置执行。
        days = get_device_remember_days()
        session["auth"] = True
        session["auth_at"] = time.time()
        session["remember_days"] = days
        session.permanent = days > 0
        session["page_seen"] = days > 0
    if data.get("clear_password"):
        cfg.set("web.password_hash", "")

    if isinstance(clean.get("providers"), dict):
        for key, registry in (("lyrics", LYRICS_PROVIDERS), ("cover", COVER_PROVIDERS)):
            names = clean["providers"].get(key)
            if names is None:
                continue
            if not isinstance(names, list) or not names:
                raise ApiError(f"至少保留一个{'歌词' if key == 'lyrics' else '封面'}数据源")
            unknown = [name for name in names if name not in registry]
            if unknown:
                raise ApiError(f"未知数据源：{', '.join(unknown)}")
    if isinstance(clean.get("navidrome"), dict):
        for key in ("password",):
            if key in clean["navidrome"] and clean["navidrome"][key] in (None, ""):
                clean["navidrome"].pop(key, None)
    if isinstance(clean.get("jellyfin"), dict):
        # 留空表示保持原 Key，避免用户每次保存都要重新粘贴
        if "api_key" in clean["jellyfin"] and clean["jellyfin"]["api_key"] in (None, ""):
            clean["jellyfin"].pop("api_key", None)

    cfg.update(clean, save=True)
    errors = cfg.validate()
    db.log_activity("更新设置", "ok" if not errors else "warn", "；".join(errors)[:300], source="web", paths=_paths())
    return jsonify({"ok": True, "config": cfg.as_dict(), "device_remember_days": get_device_remember_days(), "errors": errors})


@bp.post("/providers/test")
def test_providers():
    results = provider_self_test(_cfg())
    return jsonify({"ok": True, "results": results})


def _record_integration_status(prefix: str, ok: bool, message: str) -> Dict[str, Any]:
    cfg = _cfg()
    at = datetime.now().isoformat(timespec="seconds")
    cfg.set(f"{prefix}.last_sync_at", at)
    cfg.set(f"{prefix}.last_sync_ok", bool(ok))
    cfg.set(f"{prefix}.last_sync_message", str(message or "")[:300])
    cfg.save()
    return {"at": at, "ok": bool(ok), "message": str(message or "")[:300]}


@bp.get("/convert/preview")
def convert_preview():
    from .. import conversion

    items = conversion.candidates(_cfg(), _paths(), limit=200)
    return jsonify(
        {
            "ok": True,
            "count": len(items),
            "items": [
                {
                    "id": item.get("id"),
                    "title": item.get("title"),
                    "artist": item.get("artist"),
                    "path": item.get("path"),
                    "target": item.get("conversion_target"),
                }
                for item in items[:30]
            ],
        }
    )


@bp.post("/convert/run")
def convert_run():
    data = _body()
    ids = data.get("ids") if isinstance(data.get("ids"), list) else None
    job_id = jobs.start_convert(
        _cfg(),
        _paths(),
        _manager(),
        ids=ids,
        dry_run=bool(data.get("dry_run")),
        limit=max(0, min(2000, int(data.get("limit") or 0))),
        source="web",
    )
    return jsonify({"ok": True, "job_id": job_id, "count": 0 if job_id is None else None})


@bp.post("/navidrome/test")
def navidrome_test():
    from ..navidrome import check

    ok, info = check(_cfg(), _paths())
    return jsonify({"ok": True, "connected": ok, "info": info})


@bp.post("/navidrome/rescan")
def navidrome_rescan():
    from ..navidrome import ensure_sync, refresh_missing_artwork, remap_missing_files

    ok, message = ensure_sync(_cfg(), _paths(), full=True, allow_repair=True, force_repair=True)
    try:
        _remap_ok, remap_message = remap_missing_files(_cfg(), _paths())
        message = f"{message}；{remap_message}"
        _art_ok, art_message = refresh_missing_artwork(_cfg(), _paths())
        message = f"{message}；{art_message}"
    except Exception as exc:
        message = f"{message}；封面/缺失记录重试失败：{exc}"
    return jsonify({"ok": ok, "message": message, "last_sync": _record_integration_status("navidrome", ok, message)})


@bp.post("/jellyfin/test")
def jellyfin_test():
    from ..jellyfin import check

    data = _body()
    base = _cfg()
    cfg = Config(base.as_dict(include_secrets=True), base.paths)
    if data:
        patch = {"enabled": True}
        for key in ("url", "api_key"):
            if data.get(key):
                patch[key] = str(data[key])
        cfg.update({"jellyfin": patch}, save=False)
    ok, info = check(cfg, _paths())
    return jsonify({"ok": True, "connected": ok, "info": info})


@bp.post("/jellyfin/refresh")
def jellyfin_refresh():
    from ..jellyfin import refresh

    data = _body()
    base = _cfg()
    cfg = Config(base.as_dict(include_secrets=True), base.paths)
    if data:
        patch = {"enabled": True}
        for key in ("url", "api_key"):
            if data.get(key):
                patch[key] = str(data[key])
        cfg.update({"jellyfin": patch}, save=False)
    ok, message = refresh(cfg, _paths())
    return jsonify(
        {"ok": True, "refreshed": ok, "message": message, "last_sync": _record_integration_status("jellyfin", ok, message)}
    )


@bp.get("/lrc/scan")
def lrc_scan():
    from ..lrcfiles import scan_lrc_files

    try:
        data = scan_lrc_files(_cfg(), _paths())
    except FileNotFoundError as exc:
        raise ApiError(str(exc), 404)
    return jsonify(
        {
            "ok": True,
            "counts": data["counts"],
            "entries": [entry.to_dict() for entry in data["entries"]],
        }
    )


@bp.post("/lrc/clean")
def lrc_clean():
    from ..lrcfiles import clean_lrc_files, scan_lrc_files

    body = _body()
    statuses = body.get("statuses") or ["redundant", "orphan"]
    if not isinstance(statuses, list):
        raise ApiError("statuses 必须是数组")
    dry_run = bool(body.get("dry_run"))
    try:
        data = scan_lrc_files(_cfg(), _paths())
        result = clean_lrc_files(_cfg(), data["entries"], statuses, _paths(), dry_run=dry_run)
    except (ValueError, FileNotFoundError) as exc:
        raise ApiError(str(exc))
    return jsonify({"ok": True, **result})


@bp.post("/lrc/embed")
def lrc_embed():
    job_id = jobs.start_lrc_embed(_cfg(), _paths(), _manager())
    if not job_id:
        return jsonify({"ok": True, "job_id": "", "reason": "没有仅外置的 .lrc 需要嵌入"})
    return jsonify({"ok": True, "job_id": job_id})


@bp.post("/lrc/export")
def lrc_export():
    """把音频里已有的内嵌歌词导出成同名 .lrc，不修改音频。"""
    created = 0
    skipped = 0
    errors = []
    for track in db.all_tracks(_paths()):
        if not track.get("has_lyrics"):
            continue
        path = Path(track.get("path") or "")
        if not path.is_file():
            continue
        target = path.with_suffix(".lrc")
        if target.exists():
            skipped += 1
            continue
        try:
            text, _source = audio.read_lyrics(path)
            if not text.strip():
                skipped += 1
                continue
            audio.write_lrc_sidecar(path, text)
            created += 1
        except Exception as exc:
            errors.append({"id": track.get("id"), "error": str(exc)[:160]})
    return jsonify({"ok": True, "created": created, "skipped": skipped, "errors": errors})


@bp.get("/export/m3u")
def export_m3u():
    cfg = _cfg()
    filter_name = request.args.get("filter", "all")
    query = request.args.get("q", "").strip()
    tracks = db.all_tracks(_paths())
    if query:
        needle = query.casefold()
        tracks = [
            track
            for track in tracks
            if needle in (track.get("title") or "").casefold()
            or needle in (track.get("artist") or "").casefold()
            or needle in (track.get("album") or "").casefold()
            or needle in (track.get("filename") or "").casefold()
        ]
    if filter_name == "missing_cover":
        tracks = [track for track in tracks if not track.get("has_cover")]
    elif filter_name == "missing_lyrics":
        tracks = [track for track in tracks if not track.get("has_lyrics")]
    elif filter_name == "favorite":
        tracks = [track for track in tracks if track.get("favorite")]
    lines = ["#EXTM3U"]
    for track in tracks:
        lines.append(f"#EXTINF:{int(round(float(track.get('duration') or 0)))},{track.get('artist') or ''} - {_display_title(track)}")
        lines.append(track["path"])
    text = "\n".join(lines) + "\n"
    filename = f"morg-playlist-{datetime.now().strftime('%Y%m%d-%H%M')}.m3u"
    return Response(
        text,
        mimetype="audio/x-mpegurl",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------------------------------------------------------------------
# 媒体端点
# ---------------------------------------------------------------------------

def _fallback_cover(title: str) -> bytes:
    seed = sum(ord(ch) for ch in (title or "music"))
    palettes = [
        ("#1b2140", "#7c5cff", "#38e8ff"),
        ("#241426", "#ff5c8a", "#ffb648"),
        ("#0e2a2a", "#3ddc97", "#38e8ff"),
        ("#2b1a12", "#ff8a4c", "#ffd166"),
    ]
    a, b, c = palettes[seed % len(palettes)]
    letter = html.escape((title or "♪")[:1].upper())
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{b}"/></linearGradient></defs>
<rect width="600" height="600" fill="url(#g)"/>
<circle cx="300" cy="300" r="180" fill="none" stroke="{c}" stroke-opacity=".55" stroke-width="3"/>
<circle cx="300" cy="300" r="130" fill="none" stroke="{c}" stroke-opacity=".35" stroke-width="2"/>
<text x="300" y="330" text-anchor="middle" font-family="Arial, sans-serif" font-size="120" fill="#ffffff" fill-opacity=".92">{letter}</text>
</svg>"""
    return svg.encode("utf-8")


@media.get("/cover/<int:track_id>")
def media_cover(track_id: int):
    track = db.get_track(track_id, _paths())
    if not track:
        return Response(status=404)
    etag = f'"{int(float(track.get("mtime") or 0))}-{track.get("cover_size") or 0}"'
    if request.headers.get("If-None-Match") == etag:
        return Response(status=304)
    cover = audio.read_cover(track["path"])
    if cover:
        resp = Response(cover.data, mimetype=cover.mime or "image/jpeg")
    else:
        resp = Response(_fallback_cover(_display_title(track)), mimetype="image/svg+xml")
    resp.headers["Cache-Control"] = "public, max-age=3600"
    resp.headers["ETag"] = etag
    return resp


PLAYBACK_QUALITIES: Dict[str, tuple] = {
    "flac_48": ("audio/flac", ["-c:a", "flac", "-ar", "48000", "-f", "flac"]),
    "mp3_320": ("audio/mpeg", ["-c:a", "libmp3lame", "-b:a", "320k", "-f", "mp3"]),
    "mp3_192": ("audio/mpeg", ["-c:a", "libmp3lame", "-b:a", "192k", "-f", "mp3"]),
    "mp3_128": ("audio/mpeg", ["-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3"]),
    "aac_256": (
        "audio/mp4",
        ["-c:a", "aac", "-b:a", "256k", "-f", "mp4", "-movflags", "frag_keyframe+empty_moov"],
    ),
    "opus_192": ("audio/ogg", ["-c:a", "libopus", "-b:a", "192k", "-f", "ogg"]),
}


def _transcoded_response(path: Path, quality: str):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return Response("系统未安装 ffmpeg，无法转码播放", status=503, mimetype="text/plain")
    mimetype, codec_args = PLAYBACK_QUALITIES[quality]

    def generate():
        proc = subprocess.Popen(
            [
                ffmpeg,
                "-hide_banner",
                "-loglevel",
                "error",
                "-nostdin",
                "-i",
                str(path),
                "-map",
                "0:a",
                "-map_metadata",
                "0",
                "-vn",
                *codec_args,
                "pipe:1",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )
        try:
            assert proc.stdout is not None
            while True:
                chunk = proc.stdout.read(64 * 1024)
                if not chunk:
                    break
                yield chunk
        finally:
            if proc.poll() is None:
                proc.kill()
            try:
                proc.wait(timeout=2)
            except Exception:
                pass

    resp = Response(stream_with_context(generate()), mimetype=mimetype)
    resp.headers["Cache-Control"] = "no-store"
    resp.headers["Accept-Ranges"] = "none"
    resp.headers["X-Playback-Quality"] = quality
    return resp


@media.get("/stream/<int:track_id>")
def media_stream(track_id: int):
    track = db.get_track(track_id, _paths())
    if not track:
        return Response(status=404)
    path = Path(track["path"])
    if not path.is_file():
        return Response(status=404)
    requested_quality = str(request.args.get("quality") or (_cfg().get("playback.quality") or "original"))
    if requested_quality in PLAYBACK_QUALITIES:
        return _transcoded_response(path, requested_quality)
    mimetypes = {
        ".flac": "audio/flac",
        ".mp3": "audio/mpeg",
        ".m4a": "audio/mp4",
        ".mp4": "audio/mp4",
        ".ogg": "audio/ogg",
        ".opus": "audio/ogg",
        ".wav": "audio/wav",
        ".aiff": "audio/aiff",
        ".aif": "audio/aiff",
        ".aac": "audio/aac",
        ".ape": "audio/x-ape",
        ".wv": "audio/x-wavpack",
    }
    resp = send_file(
        path,
        mimetype=mimetypes.get(path.suffix.lower(), "application/octet-stream"),
        conditional=True,
        etag=True,
        last_modified=path.stat().st_mtime,
        max_age=0,
    )
    resp.headers["Accept-Ranges"] = "bytes"
    # 原文件直通，不做转码/压缩；no-transform 避免中间代理二次处理
    resp.headers["Cache-Control"] = "public, max-age=0, no-transform"
    return resp


@media.get("/preview")
def media_preview():
    from ..providers import download_image, is_allowed_image_url

    url = request.args.get("url", "")
    referer = request.args.get("referer", "")
    if not is_allowed_image_url(url):
        return Response(status=403)
    try:
        data, mime = download_image(url, referer=referer, config=_cfg())
    except Exception:
        return Response(_fallback_cover(url), mimetype="image/svg+xml")
    resp = Response(data, mimetype=mime or "image/jpeg")
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp


# ---------------------------------------------------------------------------
# 错误处理
# ---------------------------------------------------------------------------

@bp.errorhandler(ApiError)
def handle_api_error(exc: ApiError):
    return jsonify({"ok": False, "error": exc.message}), exc.status


@bp.errorhandler(Exception)
def handle_unexpected(exc: Exception):
    log.exception("API 未处理异常：%s", exc)
    return jsonify({"ok": False, "error": f"服务器错误：{exc}"}), 500
