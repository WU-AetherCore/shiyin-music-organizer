"""按设备保存“免密码登录天数”的签名 Cookie。"""

from __future__ import annotations

from typing import Optional

from flask import current_app, request
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

REMEMBER_COOKIE = "morg_remember_days"
REMEMBER_MAX_AGE = 365 * 24 * 3600
COOKIE_MAX_AGE = 365 * 24 * 3600


def _serializer() -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(current_app.secret_key, salt="morg-remember-days")


def get_device_remember_days() -> int:
    raw = request.cookies.get(REMEMBER_COOKIE)
    if not raw:
        return 0
    try:
        value = _serializer().loads(raw, max_age=COOKIE_MAX_AGE)
        return max(0, min(365, int(value)))
    except (BadSignature, SignatureExpired, TypeError, ValueError):
        return 0


def encode_device_remember_days(days: int) -> str:
    return _serializer().dumps(max(0, min(365, int(days))))


def set_device_remember_cookie(days: int) -> None:
    """在当前请求的 after_request 阶段写入或删除设备 Cookie。"""
    from flask import g

    g.set_device_remember_days = max(0, min(365, int(days)))


def get_pending_device_days() -> Optional[int]:
    from flask import g

    return getattr(g, "set_device_remember_days", None)
