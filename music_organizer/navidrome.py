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
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from .config import Config
from .paths import AppPaths, get_paths
from .providers.http import HttpClient, HttpError


_SYNC_LOCK = threading.Lock()
_REPAIR_LOCK = threading.Lock()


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
