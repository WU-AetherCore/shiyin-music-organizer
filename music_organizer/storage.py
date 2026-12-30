"""外接存储浏览、智能复制/导入与后台传输进度。"""

from __future__ import annotations

import copy
import json
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
from collections import deque
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from . import audio, jobs
from .filemanager import AUDIO_EXTS, IMAGE_EXTS, TEXT_EXTS, FileManager
from .importing import identity_from_meta, library_identity_keys
from .textutil import normalize_key, safe_filename

TRANSFERS: Dict[str, Dict[str, Any]] = {}
_TRANSFER_LOCK = threading.Lock()
_PENDING: deque[Tuple[str, Dict[str, Any]]] = deque()
_WORKER_LOCK = threading.Lock()
_WORKER_RUNNING = False
HIDDEN = {".", "..", "System Volume Information", "$RECYCLE.BIN", "lost+found"}
COMPANION_EXTS = {".lrc", ".jpg", ".jpeg", ".png", ".webp"}
MOUNTABLE_FSTYPES = {
    "ext2", "ext3", "ext4", "f2fs", "xfs", "btrfs", "jfs",
    "ntfs", "ntfs3", "vfat", "exfat", "msdos", "hfsplus", "udf", "iso9660",
}
LSBLK_FIELDS = "NAME,PATH,TYPE,TRAN,RM,HOTPLUG,FSTYPE,LABEL,UUID,MOUNTPOINTS,SIZE"


class StorageError(Exception):
    pass


def _is_within(path: Path, root: Path) -> bool:
    try:
        path.resolve().relative_to(root.resolve())
        return True
    except (OSError, ValueError):
        return False


def _disk(path: Path) -> Dict[str, int]:
    try:
        usage = shutil.disk_usage(str(path))
        return {"total": usage.total, "used": usage.used, "free": usage.free}
    except OSError:
        return {"total": 0, "used": 0, "free": 0}


def _mount_table() -> Dict[str, str]:
    result: Dict[str, str] = {}
    try:
        for line in Path("/proc/mounts").read_text(encoding="utf-8", errors="ignore").splitlines():
            parts = line.split()
            if len(parts) >= 2:
                mount = (
                    parts[1]
                    .replace("\\040", " ")
                    .replace("\\011", "\t")
                    .replace("\\012", "\n")
                    .replace("\\134", "\\")
                )
                result.setdefault(mount, parts[0])
    except OSError:
        pass
    return result


def _unmounted_external_devices() -> List[Dict[str, Any]]:
    """检测 U 盘/移动硬盘上已安全弹出、尚未挂载的分区。"""
    if os.name == "nt":
        return []
    lsblk = shutil.which("lsblk") or ("/usr/bin/lsblk" if Path("/usr/bin/lsblk").is_file() else "")
    if not lsblk:
        return []
    try:
        proc = subprocess.run(
            [lsblk, "--json", "--bytes", "-o", LSBLK_FIELDS],
            capture_output=True,
            text=True,
            timeout=8,
        )
        if proc.returncode != 0:
            return []
        payload = json.loads(proc.stdout or "{}")
    except (OSError, subprocess.TimeoutExpired, ValueError):
        return []
    result: List[Dict[str, Any]] = []

    def mountpoints(node: Dict[str, Any]) -> List[str]:
        values = node.get("mountpoints")
        if isinstance(values, list):
            return [str(item) for item in values if item]
        single = node.get("mountpoint")
        return [str(single)] if single else []

    def walk(node: Dict[str, Any], parent_external: bool = False) -> None:
        transport = str(node.get("tran") or "").lower()
        external = parent_external or transport == "usb" or bool(node.get("rm")) or bool(node.get("hotplug"))
        filesystem = str(node.get("fstype") or "").lower()
        mounted_points = mountpoints(node)
        node_type = str(node.get("type") or "")
        if (
            external
            and node_type in ("part", "disk")
            and filesystem in MOUNTABLE_FSTYPES
            and not mounted_points
        ):
            path = str(node.get("path") or "")
            if not path and node.get("name"):
                path = f"/dev/{node.get('name')}"
            if path:
                size = int(node.get("size") or 0)
                label = str(node.get("label") or node.get("uuid") or node.get("name") or path.rsplit("/", 1)[-1])
                result.append({
                    "id": f"ejected:{path}",
                    "name": label,
                    "label": label,
                    "path": "",
                    "mounted": False,
                    "device": path,
                    "filesystem": filesystem,
                    "size": size,
                    "used": 0,
                    "free": 0,
                    "can_eject": False,
                    "can_mount": True,
                    "transport": transport,
                })
        for child in node.get("children") or []:
            if isinstance(child, dict):
                walk(child, external)

    for device in payload.get("blockdevices") or []:
        if isinstance(device, dict):
            walk(device)
    return result


def external_roots() -> List[Path]:
    """返回 Linux 挂载目录或 Windows 非系统盘，以及 MORG_EXTERNAL_ROOTS 中的测试目录。"""
    roots: List[Path] = []
    extra = os.environ.get("MORG_EXTERNAL_ROOTS", "")
    for item in extra.split(os.pathsep):
        if item.strip():
            candidate = Path(item).expanduser()
            if candidate.is_dir():
                roots.append(candidate.resolve())
    if os.name == "nt":
        system_drive = (os.environ.get("SystemDrive") or "C:").upper()
        for letter in "ABCDEFGHIJKLMNOPQRSTUVWXYZ":
            drive = Path(f"{letter}:\\")
            if f"{letter}:" == system_drive or not drive.exists():
                continue
            try:
                roots.append(drive.resolve())
            except OSError:
                pass
    else:
        mounts = _mount_table()
        bases = (Path("/media"), Path("/run/media"), Path("/mnt"))
        # 以实际挂载点为准，避免 U 盘拔出后残留的空目录继续显示成设备。
        for mount in mounts:
            path = Path(mount)
            if path in bases or not any(path == base or base in path.parents for base in bases):
                continue
            try:
                if path.is_dir():
                    roots.append(path.resolve())
            except OSError:
                continue
    seen = set()
    result = []
    for path in roots:
        key = str(path)
        if key not in seen:
            seen.add(key)
            result.append(path)
    return result


def list_devices() -> List[Dict[str, Any]]:
    result = []
    mounts = _mount_table() if os.name != "nt" else {}
    udisksctl = shutil.which("udisksctl") or ""
    if not udisksctl and os.name != "nt" and Path("/usr/bin/udisksctl").is_file():
        udisksctl = "/usr/bin/udisksctl"
    for root in external_roots():
        try:
            stat = root.stat()
            if not root.is_dir():
                continue
            usage = _disk(root)
            source = mounts.get(str(root), "")
            result.append({
                "id": str(root),
                "name": root.name or str(root),
                "label": root.name or str(root),
                "path": str(root),
                "mounted": True,
                "size": usage["total"],
                "used": usage["used"],
                "free": usage["free"],
                "mtime": stat.st_mtime,
                "device": source,
                "can_mount": False,
                # 只有 Linux 下由 UDisks 管理的块设备才支持从网页安全卸载。
                "can_eject": bool(udisksctl and source.startswith("/dev/")),
            })
        except OSError:
            continue
    mounted_sources = {str(item.get("device") or "") for item in result if item.get("device")}
    for item in _unmounted_external_devices():
        if item.get("device") in mounted_sources:
            continue
        result.append(item)
    result.sort(key=lambda item: (
        item.get("mounted", True) is False,
        str(item.get("name") or "").casefold(),
        str(item.get("path") or item.get("device") or ""),
    ))
    return result


def _safe_name(name: str, fallback: str = "未命名") -> str:
    value = str(name or "").strip().replace("\\", "/").split("/")[-1]
    value = value.replace("\x00", "").strip().strip(".")
    value = safe_filename(value or fallback, max_len=180).strip(" .")
    return value or fallback


def _kind(path: Path) -> str:
    if path.is_dir():
        return "folder"
    ext = path.suffix.lower()
    if ext in AUDIO_EXTS:
        return "audio"
    if ext in IMAGE_EXTS:
        return "image"
    if ext in TEXT_EXTS:
        return "text"
    return "other"


def _unique_target(target: Path) -> Path:
    if not target.exists():
        return target
    index = 2
    while True:
        candidate = target.with_name(f"{target.stem} ({index}){target.suffix}")
        if not candidate.exists():
            return candidate
        index += 1


def _unique_group_target(target: Path, companion_suffixes: Iterable[str], reserved: Optional[set] = None) -> Path:
    suffixes = {str(suffix).lower() for suffix in companion_suffixes if suffix}
    reserved = reserved or set()

    def is_free(candidate: Path) -> bool:
        if candidate.exists() or str(candidate) in reserved:
            return False
        return not any(
            candidate.with_suffix(suffix).exists() or str(candidate.with_suffix(suffix)) in reserved
            for suffix in suffixes
        )

    if is_free(target):
        return target
    index = 2
    while True:
        candidate = target.with_name(f"{target.stem} ({index}){target.suffix}")
        if is_free(candidate):
            return candidate
        index += 1


def _stem_key(name: str) -> str:
    stem = Path(name).stem
    stem = re.sub(r"^\s*\d+\s*[-_.、\s]+", "", stem)
    return normalize_key(stem)


def active_transfer_using(path: Path) -> Optional[Dict[str, str]]:
    """返回正在使用该挂载点的传输任务摘要。"""
    root = Path(path).resolve()
    with _TRANSFER_LOCK:
        for record in TRANSFERS.values():
            if record.get("status") not in ("queued", "running", "starting"):
                continue
            candidates: List[str] = []
            dest = (record.get("dest") or {}).get("path")
            if dest:
                candidates.append(str(dest))
            candidates.extend(str(item) for item in (record.get("source_paths") or []) if item)
            if any(_is_within(Path(item), root) for item in candidates):
                return {"id": str(record.get("id") or ""), "status": str(record.get("status") or "")}
    return None


class StorageService:
    def __init__(self, config, paths) -> None:
        self.config = config
        self.paths = paths

    def music_root(self) -> Path:
        raw = self.config.music_dir
        if not raw:
            raise StorageError("尚未设置音乐目录")
        root = Path(raw).resolve()
        if not root.is_dir():
            raise StorageError("音乐目录不存在")
        return root

    def external_roots(self) -> List[Path]:
        return external_roots()

    def _external_root(self, path: Path) -> Path:
        candidates = [root for root in self.external_roots() if _is_within(path, root)]
        if not candidates:
            raise StorageError("路径不在外接存储设备内")
        return max(candidates, key=lambda item: len(str(item)))

    def resolve_external(self, path: str, must_exist: bool = False) -> Path:
        target = Path(str(path or "")).expanduser()
        if not target.is_absolute():
            raise StorageError("外接存储路径必须是绝对路径")
        self._external_root(target)
        if must_exist and not target.exists():
            raise StorageError("文件或文件夹不存在")
        return target.resolve()

    def resolve_local(self, rel: str, must_exist: bool = False) -> Path:
        root = self.music_root()
        target = (root / str(rel or "").replace("\\", "/").strip()).resolve()
        if not _is_within(target, root):
            raise StorageError("路径超出音乐目录")
        if must_exist and not target.exists():
            raise StorageError("文件或文件夹不存在")
        return target

    def resolve_host(self, path: str, must_exist: bool = False) -> Path:
        raw = str(path or "").strip()
        if not raw:
            raise StorageError("请选择要导入的文件夹")
        target = Path(raw).expanduser()
        if not target.is_absolute():
            raise StorageError("本机文件夹必须是绝对路径")
        try:
            target = target.resolve()
        except OSError as exc:
            raise StorageError("路径无法解析") from exc
        if must_exist and not target.exists():
            raise StorageError("文件夹不存在")
        return target

    def devices(self) -> List[Dict[str, Any]]:
        return list_devices()

    def list_dir(self, path: str, query: str = "", sort: str = "name") -> Dict[str, Any]:
        current = self.resolve_external(path, must_exist=True)
        if not current.is_dir():
            raise StorageError("不是文件夹")
        root = self._external_root(current)
        entries = []
        for item in sorted(current.iterdir(), key=lambda p: (not p.is_dir(), p.name.casefold())):
            if item.name.startswith(".") or item.name in HIDDEN:
                continue
            if item.is_symlink():
                continue
            try:
                stat = item.stat()
            except OSError:
                continue
            kind = _kind(item)
            ext = "" if item.is_dir() else item.suffix.lower()
            if query and query.casefold() not in item.name.casefold():
                continue
            entries.append({
                "path": str(item),
                "name": item.name,
                "is_dir": item.is_dir(),
                "size": 0 if item.is_dir() else stat.st_size,
                "mtime": stat.st_mtime,
                "modified": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(stat.st_mtime)),
                "ext": ext,
                "kind": kind,
                "writable": os.access(item, os.W_OK),
            })
        if sort == "size":
            entries.sort(key=lambda x: (not x["is_dir"], -x["size"], x["name"].casefold()))
        elif sort == "modified":
            entries.sort(key=lambda x: (not x["is_dir"], -x["mtime"], x["name"].casefold()))
        elif sort == "type":
            entries.sort(key=lambda x: (not x["is_dir"], x["kind"], x["name"].casefold()))
        else:
            entries.sort(key=lambda x: (not x["is_dir"], x["name"].casefold()))
        breadcrumbs = [{"name": root.name or str(root), "path": str(root)}]
        built = current.relative_to(root)
        if str(built) != ".":
            acc = root
            for part in built.parts:
                acc /= part
                breadcrumbs.append({"name": part, "path": str(acc)})
        return {
            "root": str(root),
            "path": str(current),
            "breadcrumbs": breadcrumbs,
            "entries": entries,
            "dirs": sum(1 for item in entries if item["is_dir"]),
            "files": sum(1 for item in entries if not item["is_dir"]),
            "disk": _disk(root),
            "writable": os.access(current, os.W_OK),
        }

    def mkdir(self, parent: str, name: str) -> Dict[str, Any]:
        folder = self.resolve_external(parent, must_exist=True)
        if not folder.is_dir():
            raise StorageError("目标不是文件夹")
        clean = _safe_name(name, "新建文件夹")
        target = folder / clean
        if target.exists():
            raise StorageError("同名文件或文件夹已存在")
        target.mkdir(parents=False)
        return {"path": str(target), "name": clean}

    def rename(self, path: str, name: str) -> Dict[str, Any]:
        source = self.resolve_external(path, must_exist=True)
        if source == self._external_root(source):
            raise StorageError("不能重命名存储设备根目录")
        clean = _safe_name(name, source.name)
        target = source.with_name(clean)
        if target.exists():
            raise StorageError("同名文件或文件夹已存在")
        source.rename(target)
        return {"path": str(target)}

    def delete(self, paths: Sequence[str]) -> Dict[str, Any]:
        removed = []
        for raw in paths:
            path = self.resolve_external(str(raw), must_exist=True)
            if path == self._external_root(path):
                raise StorageError("不能删除存储设备根目录")
            if path.is_dir():
                shutil.rmtree(str(path))
            else:
                path.unlink()
            removed.append(str(path))
        return {"removed": removed, "count": len(removed)}

    def eject(self, path: str) -> Dict[str, Any]:
        """同步并安全卸载外接块设备；不会在仍有传输时弹出。"""
        wanted = Path(str(path or "")).expanduser().resolve()
        devices = list_devices()
        device = next(
            (item for item in devices if Path(item["path"]).resolve() == wanted),
            None,
        )
        if not device:
            raise StorageError("外接存储设备不存在或已经弹出")
        root = Path(device["path"]).resolve()
        if not device.get("can_eject"):
            raise StorageError("该挂载点不是可安全弹出的块设备")
        try:
            music_root = self.music_root()
        except StorageError:
            music_root = None
        if music_root is not None and _is_within(music_root, root):
            raise StorageError("音乐目录位于该设备上，不能从插件中弹出")
        active = active_transfer_using(root)
        if active:
            raise StorageError("该设备有传输任务正在进行，请等待完成后再弹出")
        source = str(device.get("device") or "")
        if os.name != "posix" or not source.startswith("/dev/"):
            raise StorageError("当前系统不支持从网页安全弹出该设备")
        udisksctl = shutil.which("udisksctl") or ""
        if not udisksctl and Path("/usr/bin/udisksctl").is_file():
            udisksctl = "/usr/bin/udisksctl"
        if not udisksctl:
            raise StorageError("系统缺少安全弹出所需的 UDisks 组件")
        if hasattr(os, "sync"):
            os.sync()
        try:
            proc = subprocess.run(
                [udisksctl, "unmount", "--block-device", source, "--no-user-interaction"],
                capture_output=True,
                text=True,
                timeout=30,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise StorageError("安全弹出失败：" + str(exc)[:160])
        if proc.returncode != 0:
            detail = (proc.stderr or proc.stdout or "").strip()
            low = detail.lower()
            if any(word in low for word in ("busy", "in use", "正在使用", "占用")):
                message = "设备正在使用中，请等待传输结束并关闭占用该设备的程序后重试"
            elif any(word in low for word in ("not authorized", "authentication", "permission", "权限", "认证")):
                message = "系统没有授权安全弹出操作，请检查 UDisks 的 polkit 权限"
            else:
                message = detail[:240] or "安全弹出失败"
            raise StorageError(message)
        if os.path.ismount(str(root)):
            raise StorageError("安全卸载未完成，设备仍然处于挂载状态")
        return {
            "ejected": True,
            "path": str(root),
            "name": device.get("label") or device.get("name") or root.name,
        }

    def mount(self, device: str) -> Dict[str, Any]:
        """重新挂载一块已安全弹出但仍连接着的外接存储。"""
        wanted = str(device or "")
        devices = list_devices()
        item = next(
            (
                candidate for candidate in devices
                if candidate.get("device") == wanted
                and candidate.get("mounted") is False
                and candidate.get("can_mount")
            ),
            None,
        )
        if not item:
            already = next(
                (
                    candidate for candidate in devices
                    if candidate.get("device") == wanted and candidate.get("mounted", True)
                ),
                None,
            )
            if already:
                return {
                    "mounted": True,
                    "path": already["path"],
                    "device": wanted,
                    "devices": devices,
                }
            raise StorageError("没有找到已安全弹出、仍连接着的外接存储设备")
        if os.name != "posix":
            raise StorageError("当前系统不支持从网页重新挂载该设备")
        udisksctl = shutil.which("udisksctl") or ""
        if not udisksctl and Path("/usr/bin/udisksctl").is_file():
            udisksctl = "/usr/bin/udisksctl"
        if not udisksctl:
            raise StorageError("系统缺少重新挂载所需的 UDisks 组件")

        def currently_mounted() -> Optional[Dict[str, Any]]:
            return next(
                (
                    candidate for candidate in list_devices()
                    if candidate.get("device") == wanted and candidate.get("mounted", True)
                ),
                None,
            )

        try:
            proc = subprocess.run(
                [udisksctl, "mount", "--block-device", wanted, "--no-user-interaction"],
                capture_output=True,
                text=True,
                timeout=30,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise StorageError("重新挂载失败：" + str(exc)[:160])
        if proc.returncode != 0 and not currently_mounted():
            detail = (proc.stderr or proc.stdout or "").strip()
            low = detail.lower()
            if any(word in low for word in ("not authorized", "authentication", "permission", "权限", "认证")):
                message = "系统没有授权重新挂载操作，请检查 UDisks 的 polkit 权限"
            elif any(word in low for word in ("busy", "in use", "already mounted", "正在使用", "占用")):
                message = "设备正在使用或已经挂载，请稍后重新扫描"
            else:
                message = detail[:240] or "重新挂载失败"
            raise StorageError(message)
        mounted = currently_mounted()
        for _ in range(16):
            if mounted:
                break
            time.sleep(0.25)
            mounted = currently_mounted()
        if not mounted:
            raise StorageError("重新挂载命令已执行，但暂未读取到挂载目录，请稍后点击扫描")
        return {
            "mounted": True,
            "path": mounted["path"],
            "device": wanted,
            "devices": list_devices(),
        }

    # ------------------------------------------------------------------ 传输
    def _resolve_scope(self, scope: str, path: str, must_exist: bool = True) -> Path:
        if scope == "local":
            return self.resolve_local(path, must_exist=must_exist)
        if scope == "external":
            return self.resolve_external(path, must_exist=must_exist)
        if scope == "host":
            return self.resolve_host(path, must_exist=must_exist)
        raise StorageError("未知的来源类型")

    def _walk_sources(self, sources: Sequence[Dict[str, Any]]) -> List[Tuple[Path, Path]]:
        """返回 (源绝对路径, 相对源父目录的路径)。"""
        rows: List[Tuple[Path, Path]] = []
        for source in sources:
            if not isinstance(source, dict):
                continue
            scope = str(source.get("scope") or "external")
            raw_path = str(source.get("path") or "")
            src = self._resolve_scope(scope, raw_path, must_exist=True)
            # “整个音乐库”直接复制目录内容，不再额外套一层音乐目录名。
            rel_base = src if scope == "local" and not raw_path.strip() else src.parent
            if src.is_dir():
                for current, dirs, files in os.walk(str(src)):
                    dirs[:] = sorted(d for d in dirs if d not in HIDDEN and not d.startswith("."))
                    base = Path(current)
                    for filename in files:
                        if filename.startswith("."):
                            continue
                        file_path = base / filename
                        rows.append((file_path, file_path.relative_to(rel_base)))
                    if not files and not dirs:
                        rows.append((base, base.relative_to(rel_base)))
            else:
                rows.append((src, Path(src.name)))
        return rows

    def plan(
        self,
        sources: Sequence[Dict[str, Any]],
        dest_scope: str,
        dest_path: str,
        strategy: str = "skip",
        mode: str = "copy",
        audio_only: bool = False,
        auto_classify: bool = False,
        classify_mode: str = "artist_album",
        only_existing: bool = True,
    ) -> Dict[str, Any]:
        if strategy not in ("skip", "overwrite", "rename"):
            raise StorageError("未知的重复文件处理方式")
        if mode not in ("copy", "move"):
            raise StorageError("未知的传输方式")
        if classify_mode not in ("artist_album", "artist", "album", "genre", "year", "keep"):
            raise StorageError("未知的分类方式")
        dest = self._resolve_scope(dest_scope, dest_path, must_exist=False)
        if dest.exists():
            if not dest.is_dir():
                raise StorageError("目标不是文件夹")
        elif dest_scope == "local":
            raise StorageError("目标文件夹不存在")
        # 外接设备上的目标目录允许尚不存在（例如首次导出到 U 盘/音乐），
        # 传输线程开始时会自动创建。
        source_paths: List[Path] = []
        for source in sources:
            if not isinstance(source, dict):
                continue
            src = self._resolve_scope(
                str(source.get("scope") or "external"),
                str(source.get("path") or ""),
                must_exist=True,
            )
            source_paths.append(src)
            if src.is_dir():
                if _is_within(dest, src):
                    raise StorageError("不能把文件夹复制或移动到它自身内部")
        source_dirs = [str(path) for path in source_paths if path.is_dir()]
        if dest_scope == "external":
            index_root = self._external_root(dest)
        else:
            index_root = self.music_root()
        classifier = None
        if auto_classify and dest_scope == "local" and classify_mode != "keep":
            classifier = FileManager(self.config, self.paths)
        source_scopes = {
            str(item.get("scope") or "external")
            for item in sources
            if isinstance(item, dict)
        }
        identity_keys = None
        if strategy == "skip" and dest_scope == "local" and "local" not in source_scopes:
            identity_keys = library_identity_keys(self.paths)
        identity_cache: Dict[Path, Optional[Tuple[str, str, str, int]]] = {}
        meta_cache: Dict[Path, Dict[str, Any]] = {}

        def get_meta(source: Path) -> Dict[str, Any]:
            cached = meta_cache.get(source)
            if cached is None:
                try:
                    cached = audio.read_meta(source)
                except Exception:
                    cached = {}
                meta_cache[source] = cached
            return cached

        def get_identity(source: Path) -> Optional[Tuple[str, str, str, int]]:
            if identity_keys is None:
                return None
            if source not in identity_cache:
                identity_cache[source] = identity_from_meta(source, get_meta(source))
            return identity_cache[source]

        # 对目标设备/曲库建立音频索引，用于“智能跳过重复歌曲”
        excluded_dirs = {path for path in source_paths if path.is_dir()}
        excluded_files = {path for path in source_paths if path.is_file()}
        audio_index: set = set()
        for current, dirs, files in os.walk(str(index_root)):
            dirs[:] = [
                name for name in dirs
                if name not in HIDDEN
                and not name.startswith(".")
                and (Path(current) / name).resolve() not in excluded_dirs
            ]
            for filename in files:
                path = Path(current) / filename
                # 同一块 U 盘内复制文件夹时，不要把源文件自己当成“已有重复歌曲”。
                if path.resolve() in excluded_files:
                    continue
                if path.suffix.lower() in AUDIO_EXTS:
                    try:
                        audio_index.add((_stem_key(filename), path.stat().st_size))
                    except OSError:
                        pass
        tasks: List[Dict[str, Any]] = []
        planned_targets: set = set()
        skipped: List[Dict[str, Any]] = []
        total_bytes = 0
        dir_tasks: List[Tuple[Path, Path]] = []
        rows = self._walk_sources(sources)

        def group_key(source: Path) -> Tuple[Path, str]:
            return (source.parent, source.stem.casefold())

        audio_rows: List[Tuple[Path, Path]] = []
        other_rows: List[Tuple[Path, Path]] = []
        audio_keys: set = set()
        for source, rel in rows:
            if not source.is_dir() and source.suffix.lower() in AUDIO_EXTS:
                audio_rows.append((source, rel))
                audio_keys.add(group_key(source))
            else:
                other_rows.append((source, rel))

        # 文件和同名的歌词/封面组成一个整体：歌曲因重复被跳过时，
        # 它的歌词和封面也不应单独导入留下孤立文件；歌曲自动改名时，
        # 歌词和封面也跟随同一个新文件名。
        companion_rows: Dict[Tuple[Path, str], List[Tuple[Path, Path]]] = {}
        standalone_rows: List[Tuple[Path, Path]] = []
        for source, rel in other_rows:
            if (
                not source.is_dir()
                and source.suffix.lower() in COMPANION_EXTS
                and group_key(source) in audio_keys
            ):
                companion_rows.setdefault(group_key(source), []).append((source, rel))
            else:
                standalone_rows.append((source, rel))

        outcomes: Dict[Tuple[Path, str], List[Optional[Path]]] = {}

        def add_file_task(source: Path, target: Path, size: int, is_audio: bool = False) -> None:
            nonlocal total_bytes
            tasks.append({"source": str(source), "target": str(target), "size": size, "move": mode == "move"})
            planned_targets.add(str(target))
            total_bytes += size
            if is_audio:
                audio_index.add((_stem_key(source.name), size))
                if identity_keys is not None:
                    ident = get_identity(source)
                    if ident is not None:
                        identity_keys.add(ident)

        for source, rel in audio_rows:
            key = group_key(source)
            key_outcomes = outcomes.setdefault(key, [])
            try:
                size = source.stat().st_size
            except OSError:
                key_outcomes.append(None)
                continue
            target = dest / rel
            if classifier is not None:
                try:
                    target = classifier.classify_target(
                        source,
                        classify_mode,
                        only_existing=only_existing,
                        root=dest,
                        meta=get_meta(source),
                    )
                except Exception:
                    target = dest / rel
            reason = ""
            if strategy == "skip":
                if target.exists():
                    reason = "目标位置已存在同名文件"
                elif str(target) in planned_targets:
                    reason = "本次导入中已有同名目标文件"
                elif (_stem_key(source.name), size) in audio_index:
                    reason = "目标设备已有同名同大小歌曲"
                elif identity_keys is not None:
                    ident = get_identity(source)
                    if ident is not None and ident in identity_keys:
                        reason = "音乐库已有同歌手、同专辑、同名歌曲"
            if reason:
                skipped.append({"name": source.name, "reason": reason})
                key_outcomes.append(None)
                continue
            if strategy == "rename":
                # 同时检查同名歌词/封面的占用，保证一组文件使用同一个新名字。
                target = _unique_group_target(
                    target,
                    [companion.suffix for companion, _ in companion_rows.get(key, [])],
                    reserved=planned_targets,
                )
            if target == source:
                skipped.append({"name": source.name, "reason": "源和目标相同"})
                key_outcomes.append(None)
                continue
            add_file_task(source, target, size, is_audio=True)
            key_outcomes.append(target)

        for key, rows_for_key in companion_rows.items():
            chosen = next((item for item in outcomes.get(key, []) if item is not None), None)
            for source, rel in rows_for_key:
                try:
                    size = source.stat().st_size
                except OSError:
                    continue
                if chosen is None:
                    skipped.append({"name": source.name, "reason": "关联歌曲已跳过"})
                    continue
                target = chosen.with_suffix(source.suffix)
                if target == source:
                    skipped.append({"name": source.name, "reason": "源和目标相同"})
                    continue
                if strategy == "skip" and target.exists():
                    skipped.append({"name": source.name, "reason": "目标位置已存在同名文件"})
                    continue
                if strategy == "rename" and target.exists():
                    target = _unique_target(target)
                add_file_task(source, target, size)

        for source, rel in standalone_rows:
            if source.is_dir():
                if classifier is not None:
                    continue
                dir_tasks.append((source, dest / rel))
                continue
            if classifier is not None:
                skipped.append({"name": source.name, "reason": "自动分类时忽略零散文件"})
                continue
            if audio_only and source.suffix.lower() not in (AUDIO_EXTS | COMPANION_EXTS):
                skipped.append({"name": source.name, "reason": "非音频文件"})
                continue
            target = dest / rel
            try:
                size = source.stat().st_size
            except OSError:
                continue
            if strategy == "skip" and target.exists():
                skipped.append({"name": source.name, "reason": "目标位置已存在同名文件"})
                continue
            if target.exists() and strategy == "rename":
                target = _unique_target(target)
            if target == source:
                skipped.append({"name": source.name, "reason": "源和目标相同"})
                continue
            add_file_task(source, target, size)
        # Ensure selected folders (including empty folders) are created.
        for source, target in dir_tasks:
            tasks.insert(0, {"source": str(source), "target": str(target), "size": 0, "move": False, "directory": True})
        return {
            "sources": len(sources), "dest": {"scope": dest_scope, "path": str(dest)},
            "strategy": strategy, "mode": mode, "tasks": tasks, "skipped": skipped,
            "auto_classify": classifier is not None, "classify_mode": classify_mode,
            "only_existing": only_existing,
            "source_dirs": source_dirs, "source_paths": [str(path) for path in source_paths],
            "files": sum(1 for task in tasks if not task.get("directory")),
            "bytes": total_bytes, "total": total_bytes,
        }

    def _prune_empty_source_dirs(self, root: Path) -> None:
        for current, dirs, _files in os.walk(str(root), topdown=False, followlinks=False):
            for name in dirs:
                try:
                    (Path(current) / name).rmdir()
                except OSError:
                    pass
            try:
                Path(current).rmdir()
            except OSError:
                pass

    def _allowed_source_dir(self, path: Path) -> bool:
        try:
            if _is_within(path, self.music_root()):
                return True
        except StorageError:
            pass
        try:
            self._external_root(path)
            return True
        except StorageError:
            return False

    def _is_root_dir(self, path: Path) -> bool:
        resolved = path.resolve()
        try:
            if resolved == self.music_root():
                return True
        except StorageError:
            pass
        return any(resolved == root.resolve() for root in self.external_roots())

    def _transfer_worker(self) -> None:
        global _WORKER_RUNNING
        while True:
            with _WORKER_LOCK:
                if not _PENDING:
                    _WORKER_RUNNING = False
                    return
                transfer_id, plan = _PENDING.popleft()
            try:
                self._run_transfer(transfer_id, plan)
            except Exception:
                # 单个任务异常不能让整个串行传输队列停住。
                continue

    def start_transfer(self, plan: Dict[str, Any]) -> str:
        global _WORKER_RUNNING
        transfer_id = uuid.uuid4().hex[:16]
        dest_info = plan.get("dest") or {}
        mode = plan.get("mode") or "copy"
        dest_scope = str(dest_info.get("scope") or "")
        label = str(plan.get("label") or "").strip()[:80]
        if not label:
            if mode == "move":
                label = "移动到外接存储" if dest_scope == "external" else "移动到音乐库文件夹"
            else:
                label = "复制到外接存储" if dest_scope == "external" else "导入到音乐库"
        record = {
            "id": transfer_id, "status": "queued", "created": time.time(),
            "started": 0.0, "finished": 0.0,
            "total_files": sum(1 for task in (plan.get("tasks") or []) if not task.get("directory")),
            "done_files": 0, "total_bytes": int(plan.get("bytes") or 0),
            "done_bytes": 0, "skipped": len(plan.get("skipped") or []), "skipped_items": plan.get("skipped") or [],
            "errors": [], "current": "", "percent": 0, "speed": 0, "eta": 0,
            "dest": dest_info, "mode": mode, "label": label,
            "source_paths": plan.get("source_paths") or [],
            "strategy": plan.get("strategy") or "skip",
        }
        with _TRANSFER_LOCK:
            TRANSFERS[transfer_id] = record
            # 只清理已经结束的旧记录，不能把排队/进行中的任务裁掉。
            finished = sorted(
                (
                    item for item in TRANSFERS.values()
                    if item.get("id") != transfer_id
                    and item.get("status") in ("done", "done_with_errors", "error", "cancelled")
                ),
                key=lambda item: item.get("created", 0),
            )
            while len(TRANSFERS) > 30 and finished:
                old = finished.pop(0)
                TRANSFERS.pop(old.get("id"), None)
        with _WORKER_LOCK:
            _PENDING.append((transfer_id, plan))
            if not _WORKER_RUNNING:
                _WORKER_RUNNING = True
                threading.Thread(target=self._transfer_worker, daemon=True).start()
        return transfer_id

    def _run_transfer(self, transfer_id: str, plan: Dict[str, Any]) -> None:
        with _TRANSFER_LOCK:
            record = TRANSFERS.get(transfer_id)
            if record is None:
                return
            if record.get("cancelled") or record.get("status") == "cancelled":
                # 排队期间已经被终止：不再开始复制，也不覆盖完成时间。
                record.update(
                    status="cancelled",
                    finished=record.get("finished") or time.time(),
                    speed=0.0,
                    eta=0.0,
                )
                return
            record.update(status="running", started=time.time())
            started = record["started"]
            total_bytes = int(record.get("total_bytes") or 0)
            total_files = int(record.get("total_files") or 0)
        tasks = plan.get("tasks") or []
        dest_info = plan.get("dest") or {}
        dest_scope = str(dest_info.get("scope") or "")
        try:
            local_root: Optional[Path] = self.music_root()
        except StorageError:
            local_root = None
        touched_local = dest_scope == "local"
        done_bytes = 0
        done_files = 0
        current = ""
        cancelled = False
        errors: List[Dict[str, Any]] = []
        last = started

        def publish(progress_bytes: int, force: bool = False) -> None:
            nonlocal last
            now = time.time()
            if not force and now - last < 0.3:
                return
            elapsed = max(0.01, now - started)
            speed = progress_bytes / elapsed if progress_bytes > 0 else 0.0
            if total_bytes > 0:
                percent = round(100.0 * progress_bytes / total_bytes, 1)
            else:
                percent = 100.0 if force else 0.0
            percent = min(100.0, max(0.0, percent))
            eta = (
                max(0.0, (total_bytes - progress_bytes) / speed)
                if speed > 0 and total_bytes > progress_bytes
                else 0.0
            )
            with _TRANSFER_LOCK:
                record.update(
                    done_bytes=progress_bytes,
                    done_files=done_files,
                    total_bytes=total_bytes,
                    total_files=total_files,
                    percent=percent,
                    speed=speed,
                    eta=eta,
                    current=current,
                    updated=now,
                )
                record["progress"] = {
                    "done_bytes": progress_bytes,
                    "total_bytes": total_bytes,
                    "done_files": done_files,
                    "total_files": total_files,
                    "percent": percent,
                    "speed": speed,
                    "eta": eta,
                    "current": current,
                }
            last = now

        try:
            dest_path = str(dest_info.get("path") or "")
            if dest_path:
                Path(dest_path).mkdir(parents=True, exist_ok=True)
            for task in tasks:
                with _TRANSFER_LOCK:
                    cancelled = bool(record.get("cancelled"))
                if cancelled:
                    break
                target = Path(task["target"])
                current = target.name
                temp: Optional[Path] = None
                source: Optional[Path] = None
                if task.get("directory"):
                    try:
                        target.mkdir(parents=True, exist_ok=True)
                    except Exception as exc:
                        errors.append({"name": target.name, "error": str(exc)[:180]})
                else:
                    source = Path(task["source"])
                    # 独立临时文件，避免覆盖目标目录里本来就存在的同名 .copying 文件。
                    temp = target.with_name(f".morg-{uuid.uuid4().hex[:12]}.part")
                    file_bytes = 0
                    try:
                        target.parent.mkdir(parents=True, exist_ok=True)
                        with open(source, "rb") as src_fh, open(temp, "wb") as dst_fh:
                            while True:
                                with _TRANSFER_LOCK:
                                    cancelled = bool(record.get("cancelled"))
                                if cancelled:
                                    break
                                chunk = src_fh.read(1024 * 1024)
                                if not chunk:
                                    break
                                dst_fh.write(chunk)
                                file_bytes += len(chunk)
                                publish(done_bytes + file_bytes)
                        if cancelled:
                            try:
                                temp.unlink(missing_ok=True)
                            except Exception:
                                pass
                            break
                        if target.exists():
                            target.unlink()
                        os.replace(temp, target)
                        try:
                            shutil.copystat(str(source), str(target))
                        except OSError:
                            pass
                        if task.get("move"):
                            source.unlink()
                        done_bytes += file_bytes
                        done_files += 1
                    except Exception as exc:
                        errors.append({"name": source.name, "error": str(exc)[:180]})
                        publish(done_bytes, force=True)
                        try:
                            if temp is not None:
                                temp.unlink(missing_ok=True)
                        except Exception:
                            pass
                if local_root is not None:
                    if task.get("move") and source is not None and _is_within(source, local_root):
                        touched_local = True
                    if _is_within(target, local_root):
                        touched_local = True
                publish(done_bytes, force=True)
            if plan.get("mode") == "move" and not errors and not cancelled:
                for raw in plan.get("source_dirs") or []:
                    try:
                        folder = Path(raw)
                        if self._allowed_source_dir(folder) and not self._is_root_dir(folder):
                            self._prune_empty_source_dirs(folder)
                    except OSError:
                        pass
        except Exception as exc:
            errors.append({"name": "传输任务", "error": str(exc)[:180]})
        finally:
            publish(done_bytes, force=True)
            status = "cancelled" if cancelled else ("done_with_errors" if errors else "done")
            with _TRANSFER_LOCK:
                record.update(
                    done_bytes=done_bytes,
                    done_files=done_files,
                    current=current,
                    errors=errors,
                    status=status,
                    finished=time.time(),
                )
                record["progress"] = {
                    "done_bytes": done_bytes,
                    "total_bytes": total_bytes,
                    "done_files": done_files,
                    "total_files": total_files,
                    "percent": float(record.get("percent") or 0),
                    "speed": float(record.get("speed") or 0),
                    "eta": 0,
                    "current": current,
                }
            if touched_local:
                try:
                    jobs.start_scan(self.config, self.paths, full=False)
                except Exception:
                    pass


def get_transfer(transfer_id: str) -> Optional[Dict[str, Any]]:
    with _TRANSFER_LOCK:
        record = TRANSFERS.get(transfer_id)
        return copy.deepcopy(record) if record else None


def cancel_transfer(transfer_id: str) -> Optional[Dict[str, Any]]:
    """请求终止传输。

    排队中的任务立即标为已取消并移出等待队列；正在运行的任务会在当前
    1MB 分片写入结束后停止，已经完整写入的文件保留，临时 .part 文件清理。
    """
    remove_from_pending = False
    with _TRANSFER_LOCK:
        record = TRANSFERS.get(transfer_id)
        if record is None:
            return None
        if record.get("status") in ("done", "done_with_errors", "error", "cancelled"):
            return copy.deepcopy(record)
        record["cancelled"] = True
        record["cancel_requested"] = time.time()
        if record.get("status") == "queued":
            record.update(
                status="cancelled",
                finished=time.time(),
                speed=0.0,
                eta=0.0,
                current="",
            )
            record["progress"] = {
                "done_bytes": int(record.get("done_bytes") or 0),
                "total_bytes": int(record.get("total_bytes") or 0),
                "done_files": int(record.get("done_files") or 0),
                "total_files": int(record.get("total_files") or 0),
                "percent": float(record.get("percent") or 0),
                "speed": 0.0,
                "eta": 0.0,
                "current": "",
            }
            remove_from_pending = True
    if remove_from_pending:
        with _WORKER_LOCK:
            remaining = [item for item in _PENDING if item[0] != transfer_id]
            _PENDING.clear()
            _PENDING.extend(remaining)
    return get_transfer(transfer_id)


def list_transfers() -> List[Dict[str, Any]]:
    with _TRANSFER_LOCK:
        ordered = sorted(TRANSFERS.values(), key=lambda x: x.get("created", 0), reverse=True)[:30]
        return [copy.deepcopy(item) for item in ordered]


def inject_test_roots(roots: Sequence[str]) -> None:
    os.environ["MORG_EXTERNAL_ROOTS"] = os.pathsep.join(str(item) for item in roots)
