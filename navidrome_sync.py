#!/usr/bin/env python3
"""把拾音歌手的头像写入 Navidrome ArtistImageFolder 并刷新头像缓存。

由 systemd timer 调用（部署在 /opt/music-organizer/navidrome_sync.py）。
直接读取本地配置 / 曲库数据库，不依赖需要登录的 Web 接口。
"""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from music_organizer import navidrome  # noqa: E402
from music_organizer.config import Config  # noqa: E402
from music_organizer.paths import get_paths  # noqa: E402


def main() -> int:
    paths = get_paths()
    config = Config.load(paths)
    ok, message = navidrome.sync_artist_images(config, paths)
    print(message)
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
