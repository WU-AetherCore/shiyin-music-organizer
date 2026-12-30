"""外接存储设备浏览、文件操作和后台复制 API。"""

from __future__ import annotations

from typing import Any, Dict, List

from flask import Blueprint, current_app, jsonify, request, send_file

from .. import storage

bp = Blueprint("storage_api", __name__)


class StorageApiError(Exception):
    pass


def _service() -> storage.StorageService:
    return storage.StorageService(current_app.config["MORG_CONFIG"], current_app.config["MORG_PATHS"])


def _body() -> Dict[str, Any]:
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def _error(exc: Exception):
    status = 400 if isinstance(exc, (storage.StorageError, StorageApiError)) else 500
    return jsonify({"ok": False, "error": str(exc)[:300]}), status


@bp.get("/api/storage/devices")
def devices():
    try:
        items = storage.list_devices()
        return jsonify({"ok": True, "devices": items, "count": len(items)})
    except Exception as exc:
        return _error(exc)


@bp.get("/api/storage/list")
def list_storage():
    try:
        return jsonify({"ok": True, **_service().list_dir(
            request.args.get("path", ""), request.args.get("q", ""), request.args.get("sort", "name")
        )})
    except Exception as exc:
        return _error(exc)


@bp.post("/api/storage/mkdir")
def mkdir_storage():
    try:
        data = _body()
        return jsonify({"ok": True, **_service().mkdir(str(data.get("path") or ""), str(data.get("name") or ""))})
    except Exception as exc:
        return _error(exc)


@bp.post("/api/storage/rename")
def rename_storage():
    try:
        data = _body()
        return jsonify({"ok": True, **_service().rename(str(data.get("path") or ""), str(data.get("name") or ""))})
    except Exception as exc:
        return _error(exc)


@bp.post("/api/storage/delete")
def delete_storage():
    try:
        data = _body()
        paths = data.get("paths") if isinstance(data.get("paths"), list) else []
        if not paths:
            raise StorageApiError("请选择要删除的文件")
        return jsonify({"ok": True, **_service().delete([str(item) for item in paths])})
    except Exception as exc:
        return _error(exc)


@bp.post("/api/storage/eject")
def eject_storage():
    try:
        data = _body()
        return jsonify({"ok": True, **_service().eject(str(data.get("path") or ""))})
    except Exception as exc:
        return _error(exc)


@bp.post("/api/storage/mount")
def mount_storage():
    try:
        data = _body()
        return jsonify({"ok": True, **_service().mount(str(data.get("device") or ""))})
    except Exception as exc:
        return _error(exc)


@bp.get("/api/storage/download")
def download_storage():
    try:
        path = _service().resolve_external(request.args.get("path", ""), must_exist=True)
        if not path.is_file():
            raise StorageApiError("只能下载文件")
        return send_file(path, as_attachment=True, download_name=path.name, conditional=True)
    except Exception as exc:
        return _error(exc)


@bp.post("/api/storage/transfer/preview")
def preview_transfer():
    try:
        data = _body()
        service = _service()
        plan = service.plan(
            data.get("sources") if isinstance(data.get("sources"), list) else [],
            str(data.get("dest_scope") or "local"),
            str(data.get("dest_path") or ""),
            str(data.get("strategy") or "skip"),
            str(data.get("mode") or "copy"),
            bool(data.get("audio_only")),
            bool(data.get("auto_classify")),
            str(data.get("classify_mode") or "artist_album"),
            data.get("only_existing", True) not in (False, 0, "0", "false", "off"),
        )
        return jsonify({
            "ok": True, "sources": plan["sources"], "files": plan["files"], "bytes": plan["bytes"],
            "skipped": len(plan["skipped"]), "skipped_items": plan["skipped"][:20],
            "dest": plan["dest"], "strategy": plan["strategy"], "mode": plan["mode"],
        })
    except Exception as exc:
        return _error(exc)


@bp.post("/api/storage/transfer")
def start_transfer():
    try:
        data = _body()
        service = _service()
        plan = service.plan(
            data.get("sources") if isinstance(data.get("sources"), list) else [],
            str(data.get("dest_scope") or "local"),
            str(data.get("dest_path") or ""),
            str(data.get("strategy") or "skip"),
            str(data.get("mode") or "copy"),
            bool(data.get("audio_only")),
            bool(data.get("auto_classify")),
            str(data.get("classify_mode") or "artist_album"),
            data.get("only_existing", True) not in (False, 0, "0", "false", "off"),
        )
        plan["label"] = str(data.get("label") or "").strip()[:80]
        if not plan["tasks"]:
            return jsonify({"ok": True, "transfer_id": "", "plan": {
                "files": 0, "bytes": plan["bytes"], "skipped": len(plan["skipped"]),
                "skipped_items": plan["skipped"][:20],
            }})
        transfer_id = service.start_transfer(plan)
        return jsonify({"ok": True, "transfer_id": transfer_id, "plan": {
            "files": plan["files"], "bytes": plan["bytes"], "skipped": len(plan["skipped"]),
            "skipped_items": plan["skipped"][:20],
        }})
    except Exception as exc:
        return _error(exc)


@bp.get("/api/storage/transfer/<transfer_id>")
def transfer_status(transfer_id: str):
    record = storage.get_transfer(transfer_id)
    if not record:
        raise StorageApiError("传输任务不存在")
    return jsonify({"ok": True, "transfer": record})


@bp.post("/api/storage/transfer/<transfer_id>/cancel")
def transfer_cancel(transfer_id: str):
    try:
        record = storage.cancel_transfer(transfer_id)
        if not record:
            raise StorageApiError("传输任务不存在")
        return jsonify({"ok": True, "transfer": record})
    except Exception as exc:
        return _error(exc)


@bp.get("/api/storage/transfers")
def transfer_list():
    return jsonify({"ok": True, "items": storage.list_transfers()})
