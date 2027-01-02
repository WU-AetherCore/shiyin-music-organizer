"""Navidrome 联动：通过 Subsonic API 触发媒体库重新扫描。

整理插件把歌词/封面写回文件后，Navidrome 不会自动感知，需要一次 rescan。
配置里填好地址与账号即可在设置页一键触发，也支持“修复完成后自动扫描”。
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import threading
import time
import urllib.parse
import urllib.request
import uuid
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from .config import Config
from .paths import AppPaths, get_paths
from .providers.http import HttpClient, HttpError


_SYNC_LOCK = threading.Lock()
_REPAIR_LOCK = threading.Lock()
_ARTIST_SYNC_LOCK = threading.Lock()
_ARTIST_PLACEHOLDERS = {
    "[unknown artist]", "unknown artist", "未知歌手", "未知艺术家",
    "various artists", "群星", "va",
}


def _client(config: Config) -> HttpClient:
    return HttpClient(timeout=8, retries=1, proxy=str(config.get("providers.proxy") or ""))


def _auth_params(config: Config) -> Dict[str, str]:
    username = str(config.get("navidrome.username") or "")
    password = str(config.get("navidrome.password") or "")
    token = hashlib.md5((password + "morg-salt").encode("utf-8")).hexdigest()
    # Navidrome 支持明文密码参数 p= 或 token+salt；这里用 p 保持兼容（局域网内）。
    return {
        "u": username,
        "p": password,
        "v": "1.16.1",
        "c": "MusicOrganizer",
        "f": "json",
    }


def _base_url(config: Config) -> str:
    url = str(config.get("navidrome.url") or "").strip().rstrip("/")
    if url and not url.endswith("/rest"):
        url += "/rest"
    return url


def check(config: Config, paths: Optional[AppPaths] = None) -> Tuple[bool, Dict[str, Any]]:
    """测试连接并返回服务器信息。"""
    if not config.get("navidrome.enabled"):
        return False, {"error": "未启用 Navidrome 联动"}
    base = _base_url(config)
    if not base:
        return False, {"error": "未配置 Navidrome 地址"}
    params = _auth_params(config)
    params["f"] = "json"
    try:
        payload = _client(config).get_json(f"{base}/ping.view", params=params)
    except Exception as exc:
        return False, {"error": str(exc)[:200]}
    sub = payload.get("subsonic-response") or {}
    if sub.get("status") != "ok":
        return False, {"error": sub.get("error", {}).get("message") or "鉴权失败", "raw": sub}
    info: Dict[str, Any] = {"version": sub.get("version"), "server": sub.get("server"), "type": sub.get("type")}
    try:
        scan = _client(config).get_json(f"{base}/getScanStatus.view", params=params)
        info["scan"] = (scan.get("subsonic-response") or {}).get("scanStatus") or {}
    except Exception:
        pass
    return True, info


def trigger_rescan(config: Config, paths: Optional[AppPaths] = None, full: bool = True) -> Tuple[bool, str]:
    if not config.get("navidrome.enabled"):
        return False, "未启用 Navidrome 联动"
    base = _base_url(config)
    if not base:
        return False, "未配置 Navidrome 地址"
    params = _auth_params(config)
    if full:
        params["fullScan"] = "true"
    try:
        payload = _client(config).get_json(f"{base}/startScan.view", params=params)
    except HttpError as exc:
        return False, str(exc)
    except Exception as exc:
        return False, str(exc)[:200]
    sub = payload.get("subsonic-response") or {}
    if sub.get("status") == "ok":
        return True, "已通知 Navidrome 开始扫描"
    return False, (sub.get("error") or {}).get("message") or "未知错误"


def _docker_container(config: Config) -> Tuple[Optional[str], Optional[str]]:
    docker = shutil.which("docker")
    if not docker:
        return None, "未找到 docker 命令"
    container = str(config.get("navidrome.container") or "").strip()
    if container:
        return docker, container
    try:
        listed = subprocess.run(
            [docker, "ps", "--format", "{{.Names}}\t{{.Image}}"],
            capture_output=True,
            text=True,
            timeout=15,
        )
        for line in (listed.stdout or "").splitlines():
            name, _, image = line.partition("\t")
            if "navidrome" in (name + image).casefold():
                return docker, name.strip()
    except Exception as exc:
        return None, f"发现 Navidrome 容器失败：{str(exc)[:120]}"
    return None, "未找到 Navidrome 容器"


def _normalize_text(value: str) -> str:
    text = str(value or "").strip()
    # 旧记录常带 "歌手 - " 前缀；去掉后再比较
    text = re.sub(r"^.*?\s+-\s+", "", text)
    try:
        import zhconv

        text = zhconv.convert(text, "zh-cn")
    except Exception:
        pass
    return re.sub(r"[\W_]+", "", text, flags=re.UNICODE).casefold()


def _wait_for_scan(config: Config, timeout: float = 20.0) -> None:
    """Navidrome startScan 是异步的；等扫描结束再 remap，目标文件才在库中。"""
    deadline = time.time() + timeout
    time.sleep(0.8)
    while time.time() < deadline:
        try:
            status = scan_status(config)
            if not status.get("scanning"):
                return
        except Exception:
            return
        time.sleep(0.8)


def remap_missing_files(config: Config, paths: Optional[AppPaths] = None) -> Tuple[bool, str]:
    """把 Navidrome 的幽灵记录重新映射到同名同歌手的现有文件。

    文件被整理移动/改标签后，Navidrome 可能留下 missing=1 的旧记录和空专辑，
    表现为默认蓝色封面。这里用官方 ``navidrome missing fix`` 按标题+歌手匹配。
    """
    if not config.get("navidrome.remap_missing", True):
        return True, "未开启缺失记录重映射"
    docker, container = _docker_container(config)
    if not docker or not container:
        return False, str(container or "未找到 docker")
    try:
        listed = subprocess.run(
            [docker, "exec", container, "navidrome", "missing", "list", "--format", "json"],
            capture_output=True,
            text=True,
            timeout=30,
        )
    except Exception as exc:
        return False, f"读取缺失记录失败：{str(exc)[:120]}"
    raw = (listed.stdout or "").strip()
    start = raw.find("[")
    if listed.returncode != 0 or start < 0:
        detail = (listed.stderr or raw).strip().replace("\n", " ")[-160:]
        return False, f"读取缺失记录失败：{detail or '退出码 ' + str(listed.returncode)}"
    try:
        missing = json.loads(raw[start:])
    except Exception as exc:
        return False, f"解析缺失记录失败：{str(exc)[:120]}"
    if not missing:
        return True, "没有需要重映射的缺失记录"
    from . import db

    _wait_for_scan(config)
    music_dir = config.music_dir
    if not music_dir:
        return False, "未配置音乐目录"
    index: Dict[Tuple[str, str], list] = {}
    by_title: Dict[str, list] = {}
    for track in db.all_tracks(paths or get_paths()):
        title_key = _normalize_text(str(track.get("title") or ""))
        artist_key = _normalize_text(str(track.get("artist") or ""))
        if title_key and Path(track.get("path") or "").is_file():
            by_title.setdefault(title_key, []).append(track)
        if title_key and artist_key and Path(track.get("path") or "").is_file():
            index.setdefault((title_key, artist_key), []).append(track)
    fixed = 0
    failed = 0
    for entry in missing:
        title_key = _normalize_text(str(entry.get("title") or ""))
        key = (title_key, _normalize_text(str(entry.get("artist") or "")))
        candidates = index.get(key) or []
        if not candidates:
            # 老记录可能是 [Unknown Artist]；标题唯一时按标题兜底
            title_candidates = by_title.get(title_key) or []
            if len(title_candidates) == 1:
                candidates = title_candidates
        album = _normalize_text(str(entry.get("album") or ""))
        exact = [t for t in candidates if _normalize_text(str(t.get("album") or "")) == album]
        target = exact[0] if len(exact) == 1 else (candidates[0] if len(candidates) == 1 else None)
        if target is None:
            continue
        try:
            relative = Path(os.path.relpath(str(target["path"]), str(music_dir)))
        except ValueError:
            continue
        if str(relative).startswith(".."):
            continue
        proc = subprocess.run(
            [
                docker,
                "exec",
                container,
                "navidrome",
                "missing",
                "fix",
                str(entry.get("id") or ""),
                str(relative),
            ],
            capture_output=True,
            text=True,
            timeout=30,
        )
        if proc.returncode == 0:
            fixed += 1
        else:
            failed += 1
    message = f"缺失记录重映射：成功 {fixed}，失败 {failed}"
    return True, message


def refresh_missing_artwork(config: Config, paths: Optional[AppPaths] = None) -> Tuple[bool, str]:
    """让 Navidrome 重试“无封面”缓存。

    全量扫描不会自动重试已判定为 absent 的专辑封面，这是 Navidrome 的设计。
    这里调用它的官方 CLI：navidrome artwork reprocess --kind al --source absent -y。
    仅在配置了容器名，或本机 docker 可发现 Navidrome 容器时执行。
    """
    if not config.get("navidrome.refresh_artwork", True):
        return True, "未开启封面缓存重试"
    docker, container = _docker_container(config)
    if not docker or not container:
        return False, str(container or "未找到 docker")
    try:
        proc = subprocess.run(
            [
                docker,
                "exec",
                container,
                "navidrome",
                "artwork",
                "reprocess",
                "--kind",
                "al",
                "--source",
                "absent",
                "-y",
            ],
            capture_output=True,
            text=True,
            timeout=120,
        )
    except Exception as exc:
        return False, f"封面缓存重试失败：{str(exc)[:120]}"
    if proc.returncode == 0:
        return True, "已让 Navidrome 重试缺失的专辑封面"
    detail = (proc.stderr or proc.stdout or "").strip().replace("\n", " ")[-180:]
    return False, f"封面缓存重试失败：{detail or '退出码 ' + str(proc.returncode)}"


def scan_status(config: Config, paths: Optional[AppPaths] = None) -> Dict[str, Any]:
    base = _base_url(config)
    params = _auth_params(config)
    try:
        payload = _client(config).get_json(f"{base}/getScanStatus.view", params=params)
        return (payload.get("subsonic-response") or {}).get("scanStatus") or {}
    except Exception as exc:
        return {"error": str(exc)[:160]}


# ---------------------------------------------------------------------------
# 曲库对齐、数据库损坏检测与自动修复
# ---------------------------------------------------------------------------

def _library_total(paths: AppPaths) -> int:
    from . import db

    try:
        return len(db.all_tracks(paths))
    except Exception:
        return 0


def _status_count(status: Dict[str, Any]) -> Optional[int]:
    try:
        value = status.get("count")
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _looks_corrupt(message: Any) -> bool:
    text = str(message or "").lower()
    return "malformed" in text or "database disk image" in text or "database corrupt" in text


def _container_info(config: Config) -> Tuple[Optional[Dict[str, Any]], str]:
    """读取 Navidrome 容器镜像、数据目录和绑定挂载来源。"""
    docker, container = _docker_container(config)
    if not docker or not container:
        return None, str(container or "未找到 docker")
    try:
        proc = subprocess.run(
            [docker, "inspect", container],
            capture_output=True, text=True, timeout=20,
        )
        if proc.returncode != 0:
            return None, (proc.stderr or "inspect 失败").strip()[:160]
        payload = json.loads(proc.stdout or "[]")
        item = payload[0] if isinstance(payload, list) and payload else payload
        if not isinstance(item, dict):
            return None, "无法解析容器信息"
        env: Dict[str, str] = {}
        for entry in (item.get("Config") or {}).get("Env") or []:
            text = str(entry)
            if "=" in text:
                key, value = text.split("=", 1)
                env[key] = value
        data_dir = (env.get("ND_DATAFOLDER") or "/data").rstrip("/") or "/"
        mount = None
        for candidate in item.get("Mounts") or []:
            if (
                isinstance(candidate, dict)
                and candidate.get("Destination") == data_dir
                and candidate.get("Type") == "bind"
            ):
                mount = candidate
                break
        return {
            "docker": docker,
            "container": container,
            "image": str((item.get("Config") or {}).get("Image") or ""),
            "running": bool((item.get("State") or {}).get("Running")),
            "data_dir": data_dir,
            "db_path": (data_dir.rstrip("/") or "") + "/navidrome.db",
            "source": str((mount or {}).get("Source") or ""),
        }, ""
    except Exception as exc:
        return None, str(exc)[:160]


def _sqlite_integrity(config: Config, info: Optional[Dict[str, Any]] = None) -> Optional[bool]:
    """返回 True=完整、False=损坏、None=无法检查。"""
    if info is None:
        info, _error = _container_info(config)
    if not info or not info.get("running"):
        return None
    try:
        proc = subprocess.run(
            [info["docker"], "exec", info["container"], "sqlite3", "-readonly", info["db_path"], "PRAGMA quick_check;"],
            capture_output=True, text=True, timeout=30,
        )
    except Exception:
        return None
    output = (proc.stdout or "").strip()
    if proc.returncode == 0 and output.lower() == "ok":
        return True
    if output:
        return False
    return None


def _wait_api_ready(config: Config, timeout: float = 60.0) -> bool:
    deadline = time.time() + timeout
    base = _base_url(config)
    params = _auth_params(config)
    while time.time() < deadline:
        try:
            payload = _client(config).get_json(f"{base}/ping.view", params=params)
            if (payload.get("subsonic-response") or {}).get("status") == "ok":
                return True
        except Exception:
            pass
        time.sleep(0.8)
    return False


def _trigger_and_wait(
    config: Config,
    paths: Optional[AppPaths] = None,
    full: bool = True,
    timeout: float = 180.0,
) -> Tuple[Optional[Dict[str, Any]], str]:
    """触发一次扫描并等到扫描结束；返回 (scanStatus, 错误信息)。"""
    before = str(scan_status(config, paths).get("lastScan") or "")
    ok, message = trigger_rescan(config, paths, full=full)
    if not ok:
        return None, message
    deadline = time.time() + timeout
    started = time.time()
    saw_scanning = False
    time.sleep(0.6)
    while time.time() < deadline:
        status = scan_status(config, paths)
        if status.get("scanning"):
            saw_scanning = True
        finished = saw_scanning or str(status.get("lastScan") or "") != before or time.time() - started > 5.0
        if finished and not status.get("scanning"):
            return status, ""
        time.sleep(0.8)
    return None, "Navidrome 扫描超时"


def _repair_cooldown(config: Config, seconds: float = 600.0) -> bool:
    raw = str(config.get("navidrome.last_repair_attempt_at") or "")
    if not raw:
        return False
    try:
        return (datetime.now() - datetime.fromisoformat(raw)).total_seconds() < seconds
    except Exception:
        return False


def repair_database(config: Config) -> Tuple[bool, str]:
    """备份损坏的 Navidrome 数据库，re-dump 重建（失败则 REINDEX），保留播放记录。"""
    if not config.get("navidrome.enabled"):
        return False, "未启用 Navidrome 联动"
    if not _REPAIR_LOCK.acquire(blocking=False):
        return False, "Navidrome 数据库修复正在进行中"
    try:
        info, error = _container_info(config)
        if not info:
            return False, f"无法定位 Navidrome 容器：{error}"
        if not info["image"]:
            return False, "无法读取 Navidrome 镜像信息"
        if not info["source"]:
            return False, "Navidrome 数据目录不是绑定挂载，无法自动修复"
        docker, container, image = info["docker"], info["container"], info["image"]
        data_dir = info["data_dir"]
        was_running = bool(info["running"])
        stamp = time.strftime("%Y%m%d-%H%M%S")
        backup_rel = f"backup/corrupt-{stamp}"
        if was_running:
            proc = subprocess.run(
                [docker, "stop", "-t", "30", container],
                capture_output=True, text=True, timeout=90,
            )
            if proc.returncode != 0:
                detail = (proc.stderr or proc.stdout or "").strip()[:160]
                return False, f"停止 Navidrome 容器失败：{detail}"
        script = f"""set -e
cd {shlex.quote(data_dir)}
mkdir -p {shlex.quote(backup_rel)}
for f in navidrome.db navidrome.db-wal navidrome.db-shm; do
  if [ -f "$f" ]; then cp -a "$f" {shlex.quote(backup_rel)}/; fi
done
rm -f navidrome-recovered.db
if sqlite3 navidrome.db ".dump" > backup/repair-dump.sql 2> backup/repair-dump.err; then
  if sqlite3 navidrome-recovered.db < backup/repair-dump.sql 2> backup/repair-import.err; then
    check=$(sqlite3 navidrome-recovered.db "PRAGMA integrity_check;")
    if [ "$check" = "ok" ]; then
      mv navidrome.db {shlex.quote(backup_rel)}/navidrome.db.old
      rm -f navidrome.db-wal navidrome.db-shm
      mv navidrome-recovered.db navidrome.db
      rm -f backup/repair-dump.sql backup/repair-dump.err backup/repair-import.err
      echo "REPAIRED_BY_DUMP $(sqlite3 navidrome.db 'SELECT COUNT(*) FROM media_file;')"
      exit 0
    fi
  fi
fi
cp -a {shlex.quote(backup_rel)}/navidrome.db navidrome.db
rm -f navidrome.db-wal navidrome.db-shm navidrome-recovered.db
sqlite3 navidrome.db "REINDEX;"
check=$(sqlite3 navidrome.db "PRAGMA integrity_check;")
if [ "$check" = "ok" ]; then
  rm -f backup/repair-dump.sql backup/repair-dump.err backup/repair-import.err
  echo "REPAIRED_BY_REINDEX $(sqlite3 navidrome.db 'SELECT COUNT(*) FROM media_file;')"
  exit 0
fi
cp -a {shlex.quote(backup_rel)}/navidrome.db navidrome.db
if [ -f {shlex.quote(backup_rel)}/navidrome.db-wal ]; then cp -a {shlex.quote(backup_rel)}/navidrome.db-wal navidrome.db-wal; fi
if [ -f {shlex.quote(backup_rel)}/navidrome.db-shm ]; then cp -a {shlex.quote(backup_rel)}/navidrome.db-shm navidrome.db-shm; fi
echo "REPAIR_FAILED: $check" >&2
exit 4
"""
        config.set("navidrome.last_repair_attempt_at", datetime.now().isoformat(timespec="seconds")).save()
        try:
            proc = subprocess.run(
                [docker, "run", "--rm", "--entrypoint", "sh", "-v", f"{info['source']}:{data_dir}", image, "-c", script],
                capture_output=True, text=True, timeout=600,
            )
        except Exception as exc:
            result, detail = False, str(exc)[:160]
        else:
            result = proc.returncode == 0 and "REPAIRED_BY_" in (proc.stdout or "")
            detail = ((proc.stderr or proc.stdout or "").strip().replace("\n", " "))[-200:]
        if not result:
            if was_running:
                subprocess.run([docker, "start", container], capture_output=True, text=True, timeout=60)
            message = f"Navidrome 数据库自动修复失败：{detail or '未知错误'}"
            config.set("navidrome.last_repair_message", message[:300]).save()
            return False, message
        start = subprocess.run([docker, "start", container], capture_output=True, text=True, timeout=90)
        if start.returncode != 0:
            detail = (start.stderr or start.stdout or "").strip()[:160]
            message = f"Navidrome 数据库已重建，但启动容器失败：{detail}（原库备份在 {data_dir}/{backup_rel}）"
            config.set("navidrome.last_repair_message", message[:300]).save()
            return False, message
        if not _wait_api_ready(config, 60.0):
            message = f"Navidrome 数据库已重建并启动，但 60 秒内 API 未就绪（备份：{data_dir}/{backup_rel}）"
            config.set("navidrome.last_repair_message", message[:300]).save()
            return False, message
        mode = "re-dump 重建" if "REPAIRED_BY_DUMP" in (proc.stdout or "") else "索引重建"
        message = f"已自动备份并修复损坏的 Navidrome 数据库（{mode}，备份：{data_dir}/{backup_rel}）"
        config.set("navidrome.last_repair_at", datetime.now().isoformat(timespec="seconds"))
        config.set("navidrome.last_repair_message", message[:300]).save()
        return True, message
    finally:
        _REPAIR_LOCK.release()


def ensure_sync(
    config: Config,
    paths: Optional[AppPaths] = None,
    full: bool = True,
    allow_repair: bool = True,
    force_repair: bool = False,
    timeout: float = 180.0,
) -> Tuple[bool, str]:
    """确保 Navidrome 曲目数与本地曲库一致；数据库损坏时自动备份修复并重扫。"""
    if not config.get("navidrome.enabled"):
        return False, "未启用 Navidrome 联动"
    if not _base_url(config):
        return False, "未配置 Navidrome 地址"
    paths = paths or get_paths()
    if not _SYNC_LOCK.acquire(blocking=False):
        return False, "Navidrome 同步检查正在进行中"
    try:
        app_total = _library_total(paths)
        status = scan_status(config, paths)
        if status.get("scanning"):
            deadline = time.time() + min(timeout, 120.0)
            while status.get("scanning") and time.time() < deadline:
                time.sleep(0.8)
                status = scan_status(config, paths)
            if status.get("scanning"):
                return False, "Navidrome 正在扫描，稍后再检查"
        server_total = _status_count(status)
        scan_error = str(status.get("error") or "").strip()
        repaired = False
        integrity: Optional[bool] = None

        def needs_work() -> bool:
            return bool(scan_error) or (server_total is not None and server_total != app_total)

        if not needs_work():
            # 数量对得上也定期做一次完整性检查，提前发现还没影响扫描的损坏。
            integrity = _sqlite_integrity(config)
            if integrity is False:
                scan_error = "数据库完整性检查失败（PRAGMA quick_check）"
        if needs_work():
            if integrity is None:
                integrity = _sqlite_integrity(config)
            corrupt = _looks_corrupt(scan_error) or integrity is False
            if corrupt:
                if not allow_repair:
                    return False, f"Navidrome 数据库损坏（{scan_error or '完整性检查失败'}），已关闭自动修复"
                if not force_repair and _repair_cooldown(config):
                    return False, "Navidrome 数据库仍损坏，10 分钟内已尝试自动修复，稍后会重试"
                ok, message = repair_database(config)
                if not ok:
                    return False, message
                repaired = True
                status, message = _trigger_and_wait(config, paths, full=True, timeout=timeout)
                if status is None:
                    return False, message
                server_total = _status_count(status)
                scan_error = str(status.get("error") or "").strip()
            elif not repaired:
                before_error = scan_error
                status, message = _trigger_and_wait(config, paths, full=True, timeout=timeout)
                if status is None:
                    return False, message
                server_total = _status_count(status)
                scan_error = str(status.get("error") or "").strip()
                if (_looks_corrupt(scan_error) or _looks_corrupt(before_error)) and allow_repair:
                    if not force_repair and _repair_cooldown(config):
                        return False, "Navidrome 数据库仍损坏，10 分钟内已尝试自动修复，稍后会重试"
                    ok, message = repair_database(config)
                    if not ok:
                        return False, message
                    repaired = True
                    status, message = _trigger_and_wait(config, paths, full=True, timeout=timeout)
                    if status is None:
                        return False, message
                    server_total = _status_count(status)
                    scan_error = str(status.get("error") or "").strip()

        app_total = _library_total(paths)
        if scan_error:
            return False, (
                f"Navidrome 扫描仍有错误：{scan_error[:140]}（曲库 {app_total} 首，"
                f"Navidrome {server_total if server_total is not None else '未知'} 首）"
            )
        if server_total is not None and server_total != app_total:
            diff = app_total - server_total
            detail = f"缺少 {diff} 首" if diff > 0 else f"多出 {-diff} 首"
            return False, f"Navidrome 未完全同步：曲库 {app_total} 首，Navidrome {server_total} 首（{detail}）"
        prefix = "已自动修复 Navidrome 数据库并重新扫描；" if repaired else ""
        return True, f"{prefix}Navidrome 已同步：曲库 {app_total} 首 / Navidrome {server_total if server_total is not None else app_total} 首"
    finally:
        _SYNC_LOCK.release()


# ---------------------------------------------------------------------------
# 歌手头像：写入 Navidrome ArtistImageFolder，并让 Navidrome 刷新头像缓存
# ---------------------------------------------------------------------------

def _safe_artist_file_name(name: str) -> str:
    return re.sub(r'[\\/:*?"<>|]', "_", str(name or "")).strip()[:120]


def _artist_image_existing(folder: Path, name: str) -> Optional[Path]:
    base = _safe_artist_file_name(name)
    if not base:
        return None
    for ext in (".jpg", ".jpeg", ".png", ".webp", ".gif"):
        target = folder / (base + ext)
        try:
            if target.is_file() and target.stat().st_size > 256:
                return target
        except OSError:
            continue
    return None


def _image_ext(data: bytes, mime: str = "") -> str:
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    if str(mime or "").lower().startswith("image/"):
        return ".jpg"
    return ""


def _navidrome_artists(config: Config) -> Optional[List[Tuple[str, str]]]:
    info, _error = _container_info(config)
    if not info or not info.get("running"):
        return None
    try:
        proc = subprocess.run(
            [
                info["docker"], "exec", info["container"], "sqlite3", "-readonly", info["db_path"],
                "SELECT id || char(9) || name FROM artist;",
            ],
            capture_output=True, text=True, timeout=30,
        )
        if proc.returncode != 0:
            return None
        rows: List[Tuple[str, str]] = []
        for line in (proc.stdout or "").splitlines():
            if "\t" not in line:
                continue
            artist_id, name = line.split("\t", 1)
            name = name.strip()
            if name:
                rows.append((artist_id.strip(), name))
        return rows or None
    except Exception:
        return None


def _navidrome_artist_rows(config: Config) -> Optional[List[Tuple[str, str, str]]]:
    """返回 (id, name, uploaded_image)。"""
    info, _error = _container_info(config)
    if not info or not info.get("running"):
        return None
    try:
        proc = subprocess.run(
            [
                info["docker"], "exec", info["container"], "sqlite3", "-readonly", info["db_path"],
                "SELECT id || char(9) || name || char(9) || coalesce(uploaded_image, '') FROM artist;",
            ],
            capture_output=True, text=True, timeout=30,
        )
        if proc.returncode != 0:
            return None
        rows: List[Tuple[str, str, str]] = []
        for line in (proc.stdout or "").splitlines():
            parts = line.split("\t")
            if len(parts) < 2:
                continue
            artist_id = parts[0].strip()
            name = parts[1].strip()
            uploaded = parts[2].strip() if len(parts) > 2 else ""
            if artist_id and name:
                rows.append((artist_id, name, uploaded))
        return rows or None
    except Exception:
        return None


def _navidrome_root_url(config: Config) -> str:
    root = str(config.get("navidrome.url") or "").strip().rstrip("/")
    if root.endswith("/rest"):
        root = root[:-5]
    return root


def _navidrome_login(config: Config) -> str:
    root = _navidrome_root_url(config)
    username = str(config.get("navidrome.username") or "")
    password = str(config.get("navidrome.password") or "")
    if not root or not username:
        return ""
    try:
        request = urllib.request.Request(
            root + "/auth/login",
            data=json.dumps({"username": username, "password": password}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=15) as response:
            payload = json.loads(response.read().decode("utf-8"))
        return str(payload.get("token") or payload.get("jwt") or "")
    except Exception:
        return ""


def _upload_artist_image(config: Config, token: str, artist_id: str, data: bytes, ext: str) -> bool:
    if not data or len(data) > 10 * 1024 * 1024:
        return False
    mime = {
        ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif",
    }.get(ext.lower(), "image/jpeg")
    boundary = uuid.uuid4().hex
    head = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="image"; filename="artist{ext or ".jpg"}"\r\n'
        f"Content-Type: {mime}\r\n\r\n"
    ).encode("utf-8")
    body = head + data + f"\r\n--{boundary}--\r\n".encode("utf-8")
    try:
        request = urllib.request.Request(
            _navidrome_root_url(config) + f"/api/artist/{artist_id}/image",
            data=body,
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "X-ND-Authorization": f"Bearer {token}",
            },
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            return 200 <= response.status < 300
    except Exception:
        return False


def _upload_path_artist_images(
    config: Config,
    folder: Path,
) -> Tuple[int, int]:
    """带 / 等路径分隔符的合并歌手名无法用文件夹图片匹配，改用 Navidrome 上传接口。"""
    rows = _navidrome_artist_rows(config)
    if not rows:
        return 0, 0
    pending = [
        (artist_id, name)
        for artist_id, name, uploaded in rows
        if not uploaded and ("/" in name or "\\" in name) and name.casefold() not in _ARTIST_PLACEHOLDERS
    ]
    if not pending:
        return 0, 0
    token = _navidrome_login(config)
    if not token:
        return 0, len(pending)
    uploaded_count = 0
    failed = 0
    for artist_id, name in pending:
        image = _artist_image_existing(folder, name)
        if not image:
            continue
        try:
            data = image.read_bytes()
        except OSError:
            failed += 1
            continue
        if _upload_artist_image(config, token, artist_id, data, image.suffix):
            uploaded_count += 1
        else:
            failed += 1
    return uploaded_count, failed


def _artist_names_from_library(paths: AppPaths) -> Tuple[set, Dict[str, List[str]]]:
    from . import db
    from .artists import display_artist, group_artist_tracks

    tracks = db.all_tracks(paths)
    names: set = set()
    track_map: Dict[str, List[str]] = {}
    for track in tracks:
        for field in ("artist", "album_artist"):
            value = display_artist(str(track.get(field) or ""))
            if not value:
                continue
            parts = [value] + [
                part.strip()
                for part in re.split(r"\s+/\s+|;|；|、|\s+(?:feat\.?|ft\.?)\s+", value, flags=re.IGNORECASE)
                if part.strip()
            ]
            for part in parts:
                names.add(part)
                track_map.setdefault(part, []).append(str(track.get("path") or ""))
    for group in group_artist_tracks(tracks).values():
        name = str(group.get("name") or "")
        group_paths = [str(item.get("path") or "") for item in group.get("tracks") or []]
        if name:
            names.add(name)
            track_map.setdefault(name, []).extend(group_paths)
        for variant in (group.get("names") or {}):
            if variant:
                track_map.setdefault(str(variant), []).extend(group_paths)
    return names, track_map


def _fetch_artist_image_bytes(url: str) -> Optional[Tuple[bytes, str]]:
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 Chrome/148.0 Safari/537.36",
            "Referer": "https://music.163.com/",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=18) as response:
            data = response.read(8 * 1024 * 1024)
            mime = str(response.headers.get("Content-Type") or "")
    except Exception:
        return None
    if len(data) <= 512:
        return None
    ext = _image_ext(data, mime)
    if not ext:
        return None
    return data, ext


def _write_artist_image(folder: Path, name: str, data: bytes, ext: str) -> Optional[Path]:
    base = _safe_artist_file_name(name)
    if not base:
        return None
    temp = folder / f".morg-artist-{uuid.uuid4().hex}{ext}"
    target = folder / (base + ext)
    try:
        temp.write_bytes(data)
        os.chmod(temp, 0o644)
        os.replace(temp, target)
        return target
    except OSError:
        try:
            temp.unlink(missing_ok=True)
        except OSError:
            pass
        return None


def _refresh_artist_artwork(config: Config, names: List[str]) -> None:
    info, _error = _container_info(config)
    if not info or not info.get("running"):
        return
    docker, container = info["docker"], info["container"]
    rows = _navidrome_artists(config) or []
    wanted = set(names)
    ids = [artist_id for artist_id, name in rows if artist_id and name in wanted]
    for start in range(0, len(ids), 40):
        chunk = ids[start:start + 40]
        try:
            subprocess.run(
                [docker, "exec", container, "navidrome", "artwork", "refresh", "ar", *chunk],
                capture_output=True, text=True, timeout=90,
            )
        except Exception:
            break
    # 让此前被判定“无图”的歌手重新尝试一次，确保新写入的本地头像被采用。
    try:
        subprocess.run(
            [
                docker, "exec", container, "navidrome", "artwork", "reprocess",
                "--kind", "ar", "--source", "absent", "-y",
            ],
            capture_output=True, text=True, timeout=90,
        )
    except Exception:
        pass


def sync_artist_images(
    config: Config,
    paths: Optional[AppPaths] = None,
    refresh_artwork: bool = True,
) -> Tuple[bool, str]:
    """为曲库全部歌手补齐 Navidrome 头像文件；新歌手也会由定时任务自动补图。"""
    if not config.get("navidrome.enabled"):
        return False, "未启用 Navidrome 联动"
    music_dir = config.music_dir
    if not music_dir:
        return False, "未配置音乐目录"
    paths = paths or get_paths()
    if not _ARTIST_SYNC_LOCK.acquire(blocking=False):
        return False, "歌手头像同步正在进行中"
    lock_handle = None
    try:
        try:
            import fcntl

            lock_path = paths.home / "artist-images.lock"
            lock_path.parent.mkdir(parents=True, exist_ok=True)
            lock_handle = open(lock_path, "w")
            fcntl.flock(lock_handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except ImportError:
            lock_handle = None
        except OSError:
            return False, "歌手头像同步正在进行中"
        folder = Path(music_dir) / "artist-images"
        folder.mkdir(parents=True, exist_ok=True)
        local_names, track_map = _artist_names_from_library(paths)
        nav_rows = _navidrome_artists(config) or []
        names = set(local_names) | {name for _id, name in nav_rows}
        targets = sorted(
            {
                str(name).strip()
                for name in names
                if str(name).strip() and str(name).strip().casefold() not in _ARTIST_PLACEHOLDERS
            },
            key=str.casefold,
        )
        existing = 0
        missing: List[str] = []
        for name in targets:
            if _artist_image_existing(folder, name):
                existing += 1
            else:
                missing.append(name)
        if not missing:
            uploaded_api, upload_failed = (0, 0)
            if refresh_artwork:
                try:
                    uploaded_api, upload_failed = _upload_path_artist_images(config, folder)
                except Exception:
                    upload_failed = 1
            message = f"歌手头像已齐全：{existing} 位"
            if uploaded_api:
                message += f"；合并歌手接口补传 {uploaded_api}"
            if upload_failed:
                message += f"；接口补传失败 {upload_failed}"
            return not upload_failed, message
        from . import audio, db
        from .artists import artist_key, fetch_artist_image, group_artist_tracks, load_image_cache

        try:
            groups = group_artist_tracks(db.all_tracks(paths))
        except Exception:
            groups = {}
        cache = load_image_cache(paths)

        def fallback_cover(name: str) -> Optional[Tuple[bytes, str]]:
            candidates = track_map.get(name) or []
            if not candidates:
                group = groups.get(artist_key(name))
                if group:
                    candidates = [str(item.get("path") or "") for item in group.get("tracks") or []]
            for track_path in candidates[:5]:
                if not track_path:
                    continue
                try:
                    cover = audio.read_cover(track_path)
                except Exception:
                    cover = None
                data = getattr(cover, "data", None)
                if data and len(data) > 512:
                    ext = _image_ext(bytes(data), getattr(cover, "mime", ""))
                    if ext:
                        return bytes(data), ext
            return None

        def resolve_url(name: str) -> str:
            url = str(cache.get(artist_key(name)) or "")
            if url.startswith("http"):
                return url
            try:
                return str(fetch_artist_image(name, paths) or "")
            except Exception:
                return ""

        def work(name: str) -> Tuple[str, str]:
            url = resolve_url(name)
            if url.startswith("http"):
                for _attempt in range(2):
                    payload = _fetch_artist_image_bytes(url)
                    if payload:
                        if _write_artist_image(folder, name, payload[0], payload[1]):
                            return "added", name
                        break
                    time.sleep(0.3)
                return "failed", name
            fallback = fallback_cover(name)
            if fallback and _write_artist_image(folder, name, fallback[0], fallback[1]):
                return "fallback", name
            return "failed", name

        added: List[str] = []
        fallback_names: List[str] = []
        failed: List[str] = []
        try:
            with ThreadPoolExecutor(max_workers=4, thread_name_prefix="morg-artist-img") as pool:
                for kind, name in pool.map(work, missing):
                    if kind == "added":
                        added.append(name)
                    elif kind == "fallback":
                        fallback_names.append(name)
                    else:
                        failed.append(name)
        except Exception as exc:
            failed.append(f"批量处理异常：{str(exc)[:80]}")
        changed = added + fallback_names
        uploaded_api = 0
        upload_failed = 0
        if changed and refresh_artwork:
            try:
                _refresh_artist_artwork(config, changed)
            except Exception:
                pass
        if refresh_artwork:
            try:
                uploaded_api, upload_failed = _upload_path_artist_images(config, folder)
            except Exception:
                upload_failed = 1
        message = (
            f"歌手头像：新增 {len(added)}，相册封面兜底 {len(fallback_names)}，接口补传 {uploaded_api}，"
            f"已有 {existing}，失败 {len(failed) + upload_failed}（共 {len(targets)} 位）"
        )
        if failed:
            message += f"；失败示例：{', '.join(str(item) for item in failed[:5])}"
        return not (failed or upload_failed), message
    finally:
        if lock_handle is not None:
            try:
                import fcntl

                fcntl.flock(lock_handle.fileno(), fcntl.LOCK_UN)
            except Exception:
                pass
            try:
                lock_handle.close()
            except Exception:
                pass
        _ARTIST_SYNC_LOCK.release()
