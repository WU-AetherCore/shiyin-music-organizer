"""酷狗音乐歌词 / 封面数据源。"""

from __future__ import annotations

import base64
from typing import Any, Dict, List

from ..textutil import clean_lyrics_text, clean_spaces, count_timestamps, similarity
from .base import CoverHit, CoverProvider, LyricsHit, LyricsProvider, TrackQuery, join_artists, safe_float

_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    "Referer": "https://www.kugou.com/",
}
_SEARCH_URL = "https://mobiles.kugou.com/api/v3/search/song"
_LYRIC_SEARCH_URL = "https://krcs.kugou.com/search"
_LYRIC_DOWNLOAD_URL = "https://lyrics.kugou.com/download"
_SONG_INFO_URL = "https://m.kugou.com/app/i/getSongInfo.php"


class _KugouBase:
    name = "kugou"
    label = "酷狗音乐"

    def _search_songs(self, query: TrackQuery, limit: int) -> List[Dict[str, Any]]:
        payload = self.client.get_json(
            _SEARCH_URL,
            headers=_HEADERS,
            params={
                "format": "json",
                "keyword": query.search_text,
                "page": 1,
                "pagesize": max(10, min(30, limit)),
                "showtype": 1,
            },
        )
        data = payload.get("data") or {}
        return [item for item in (data.get("info") or []) if item.get("hash")]

    @staticmethod
    def _title_match(query: TrackQuery, title: str) -> bool:
        if not title:
            return False
        for candidate, _artist in query.pairs:
            if candidate and similarity(title, candidate) >= 0.45:
                return True
        return similarity(title, query.title) >= 0.45


class KugouLyricsProvider(_KugouBase, LyricsProvider):
    def search(self, query: TrackQuery, limit: int = 8) -> List[LyricsHit]:
        hits: List[LyricsHit] = []
        for song in self._search_songs(query, limit):
            title = clean_spaces(song.get("songname") or song.get("filename") or "")
            if not self._title_match(query, title):
                continue
            song_hash = str(song.get("hash") or "")
            try:
                candidate_payload = self.client.get_json(
                    _LYRIC_SEARCH_URL,
                    headers=_HEADERS,
                    params={
                        "ver": 1,
                        "man": "yes",
                        "client": "mobi",
                        "keyword": str(song.get("filename") or title),
                        "hash": song_hash,
                        "duration": str(song.get("duration") or ""),
                    },
                )
            except Exception:
                continue
            candidates = candidate_payload.get("candidates") or []
            for candidate in candidates[:2]:
                try:
                    downloaded = self.client.get_json(
                        _LYRIC_DOWNLOAD_URL,
                        headers=_HEADERS,
                        params={
                            "ver": 1,
                            "client": "pc",
                            "id": candidate.get("id"),
                            "accesskey": candidate.get("accesskey"),
                            "fmt": "lrc",
                            "charset": "utf8",
                        },
                    )
                    content = base64.b64decode(str(downloaded.get("content") or "")).decode("utf-8", "ignore")
                except Exception:
                    continue
                text = clean_lyrics_text(content)
                if len(text) < 12:
                    continue
                hits.append(LyricsHit(
                    provider=self.name,
                    title=title,
                    artist=join_artists(song.get("singername") or ""),
                    album=clean_spaces(song.get("album_name") or ""),
                    duration=round(safe_float(song.get("duration")), 1),
                    text=text,
                    synced=count_timestamps(text) >= 3,
                    detail="酷狗音乐",
                    extra={"id": song_hash},
                ))
                break
            if len(hits) >= limit:
                break
        return hits


class KugouCoverProvider(_KugouBase, CoverProvider):
    def search(self, query: TrackQuery, limit: int = 8) -> List[CoverHit]:
        hits: List[CoverHit] = []
        for song in self._search_songs(query, limit):
            title = clean_spaces(song.get("songname") or song.get("filename") or "")
            if not self._title_match(query, title):
                continue
            song_hash = str(song.get("hash") or "")
            try:
                info = self.client.get_json(
                    _SONG_INFO_URL,
                    headers=_HEADERS,
                    params={"cmd": "playInfo", "hash": song_hash},
                )
            except Exception:
                continue
            cover = str(info.get("album_img") or info.get("imgUrl") or info.get("singerHead") or "")
            if not cover:
                continue
            cover = cover.replace("{size}", "400").replace("http://", "https://")
            hits.append(CoverHit(
                provider=self.name,
                title=title,
                artist=join_artists(song.get("singername") or ""),
                album=clean_spaces(song.get("album_name") or ""),
                duration=round(safe_float(song.get("duration")), 1),
                url=cover,
                detail="酷狗音乐",
                extra={"referer": "https://www.kugou.com/"},
            ))
            if len(hits) >= limit:
                break
        return hits
