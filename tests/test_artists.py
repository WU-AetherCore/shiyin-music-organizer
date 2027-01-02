from music_organizer.artists import artist_key, group_artist_tracks


def test_blackpink_is_not_merged_into_ink():
    tracks = [
        {"artist": "BLACKPINK", "title": "a", "path": "/a.flac"},
        {"artist": "IN-K", "title": "b", "path": "/b.flac"},
    ]
    groups = group_artist_tracks(tracks)
    assert "blackpink" in groups
    assert "ink" in groups
    assert len(groups["blackpink"]["tracks"]) == 1
    assert len(groups["ink"]["tracks"]) == 1


def test_gem_prefix_cjk_artist_still_merges():
    tracks = [
        {"artist": "G.E.M.邓紫棋", "title": "a", "path": "/a.flac"},
        {"artist": "邓紫棋", "title": "b", "path": "/b.flac"},
    ]
    groups = group_artist_tracks(tracks)
    target = groups.get(artist_key("邓紫棋"))
    assert target is not None
    assert len(target["tracks"]) == 2
    assert "G.E.M.邓紫棋" in target["names"]
    assert len(groups) == 1
