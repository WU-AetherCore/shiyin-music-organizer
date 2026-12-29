"""酷我音乐歌词 / 封面数据源。"""

from __future__ import annotations

import ast
import html
import re
from typing import Any, Dict, List

from ..textutil import clean_lyrics_text, clean_spaces, count_timestamps, similarity
from .base import CoverHit, CoverProvider, LyricsHit, LyricsProvider, TrackQuery, join_artists, safe_float

_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    "Referer": "https://www.kuwo.cn/",
}
_SEARCH_URL = "https://search.kuwo.cn/r.s"
_LYRIC_URL = "https://m.kuwo.cn/newh5/singles/songinfoandlrc"
_COVER_URL = "http://img1.kwcdn.kuwo.cn/star/albumcover/500/{path}"


class _KuwoBase:
    name = "kuwo"
    label = "酷我音乐"

    def _search_songs(self, query: TrackQuery, limit: int) -> List[Dict[str, Any]]:
        raw = self.client.get_text(
            _SEARCH_URL + "?all=" + __import__("urllib.parse", fromlist=["quote"]).quote(query.search_text)
            + "&ft=music&itemset=web_2013&client=kt&pn=0&rn=" + str(max(10, min(30, limit)))
            + "&rformat=json&encoding=utf8",
            headers=_HEADERS,
        )
        try:
            payload = ast.literal_eval(raw)
        except Exception:
            return []
        songs = payload.get("abslist") or payload.get("data") or []
        return [song for song in songs if isinstance(song, dict) and song.get("MUSICRID")]

    @staticmethod
    def _title_match(query: TrackQuery, title: str) -> bool:
        if not title:
            return False
        for candidate, _artist in query.pairs:
            if candidate and similarity(title, candidate) >= 0.45:
                return True
        return similarity(title, query.title) >= 0.45


class KuwoLyricsProvider(_KuwoBase, LyricsProvider):
    def search(self, query: TrackQuery, limit: int = 8) -> List[LyricsHit]:
        hits: List[LyricsHit] = []
        for song in self._search_songs(query, limit):
            title = clean_spaces(html.unescape(str(song.get("SONGNAME") or "")))
            if not self._title_match(query, title):
                continue
            music_id = str(song.get("MUSICRID") or "").replace("MUSIC_", "")
            try:
                payload = self.client.get_json(
                    _LYRIC_URL,
                    headers=_HEADERS,
                    params={"musicId": music_id},
                )
            except Exception:
                continue
            lines = ((payload.get("data") or {}).get("lrclist") or [])
            text_parts = []
            for line in lines:
                stamp = safe_float(line.get("time"))
                lyric = str(line.get("lineLyric") or "").strip()
                if not lyric:
                    continue
                minutes = int(stamp // 60)
                seconds = stamp - minutes * 60
                text_parts.append(f"[{minutes:02d}:{seconds:05.2f}]{html.unescape(lyric)}")
            text = clean_lyrics_text("\n".join(text_parts))
            if len(text) < 12:
                continue
            hits.append(LyricsHit(
                provider=self.name,
                title=title,
                artist=html.unescape(str(song.get("ARTIST") or "")),
                album=clean_spaces(html.unescape(str(song.get("ALBUM") or ""))),
                duration=round(safe_float(song.get("DURATION")), 1),
                text=text,
                synced=count_timestamps(text) >= 3,
                detail="酷我音乐",
                extra={"id": music_id},
            ))
            if len(hits) >= limit:
                break
        return hits


class KuwoCoverProvider(_KuwoBase, CoverProvider):
    def search(self, query: TrackQuery, limit: int = 8) -> List[CoverHit]:
        hits: List[CoverHit] = []
        for song in self._search_songs(query, limit):
            title = clean_spaces(html.unescape(str(song.get("SONGNAME") or "")))
            if not self._title_match(query, title):
                continue
            pic = str(song.get("web_albumpic_short") or "").strip()
            if not pic:
                continue
            pic = re.sub(r"^(?:\d+/)+", "", pic.lstrip("/"))
            hits.append(CoverHit(
                provider=self.name,
                title=title,
                artist=join_artists(html.unescape(str(song.get("ARTIST") or ""))),
                album=clean_spaces(html.unescape(str(song.get("ALBUM") or ""))),
                duration=round(safe_float(song.get("DURATION")), 1),
                url=_COVER_URL.format(path=pic),
                detail="酷我音乐",
                extra={"referer": "https://www.kuwo.cn/"},
            ))
            if len(hits) >= limit:
                break
        return hits
