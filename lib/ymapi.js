'use strict';

// Клиент официального API Яндекс Музыки. Токен берём из самого приложения —
// он лежит в localStorage страницы, к которой у нас уже есть доступ по CDP.

const BASE = 'https://api.music.yandex.net';
const CLIENT = 'YandexMusicDesktop/5.129.0';
const LIKES_TTL = 5 * 60 * 1000;
const CREDS_TTL = 10 * 60 * 1000;

function coverUrl(uri, size = '400x400') {
  if (!uri) return '';
  return 'https://' + String(uri).replace('%%', size);
}

function normalizeTrack(t, ref) {
  if (!t) return null;
  const album = (t.albums && t.albums[0]) || {};
  const artist = (t.artists && t.artists[0]) || {};
  return {
    id: String(t.id),
    title: t.title || '',
    artists: (t.artists || []).map((a) => a.name).filter(Boolean).join(', '),
    artistId: artist.id ? String(artist.id) : null,
    album: album.title || '',
    albumId: album.id ? String(album.id) : (ref && ref.albumId ? String(ref.albumId) : null),
    cover: coverUrl(t.coverUri || album.coverUri),
    duration: Math.round((t.durationMs || 0) / 1000),
    available: t.available !== false,
  };
}

class YmApi {
  constructor(cdp) {
    this.cdp = cdp;
    this.creds = null;
    this.credsAt = 0;
    this.likes = null;
    this.likesAt = 0;
  }

  async getCreds(force = false) {
    if (!force && this.creds && Date.now() - this.credsAt < CREDS_TTL) return this.creds;
    const c = await this.cdp.evaluate(`(() => {
      const o = JSON.parse(localStorage.getItem('oauth') || '{}');
      const u = JSON.parse(localStorage.getItem('ymUid') || '{}');
      return { token: o.value || '', uid: u.value || null };
    })()`, { timeout: 5000 });
    if (!c || !c.token) throw new Error('в приложении не найден токен — войдите в аккаунт');
    this.creds = c;
    this.credsAt = Date.now();
    return c;
  }

  async raw(path, retry = true) {
    const { token } = await this.getCreds();
    const res = await fetch(BASE + path, {
      headers: {
        Authorization: 'OAuth ' + token,
        'X-Yandex-Music-Client': CLIENT,
        'User-Agent': 'Mozilla/5.0',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (res.status === 401 && retry) {
      await this.getCreds(true);
      return this.raw(path, false);
    }
    if (!res.ok) throw new Error('Яндекс API ответил ' + res.status);
    return res.json();
  }

  async likesRefs(force = false) {
    if (!force && this.likes && Date.now() - this.likesAt < LIKES_TTL) return this.likes;
    const { uid } = await this.getCreds();
    const data = await this.raw(`/users/${uid}/likes/tracks`);
    const lib = data && data.result && data.result.library;
    if (!lib) throw new Error('не удалось прочитать библиотеку');
    this.likes = {
      playlistUuid: lib.playlistUuid,
      tracks: Array.isArray(lib.tracks) ? lib.tracks : [],
    };
    this.likesAt = Date.now();
    return this.likes;
  }

  async tracksByIds(trackIds, albumIds) {
    if (!trackIds.length) return [];
    const q = new URLSearchParams({
      'track-ids': trackIds.join(','),
      'album-ids': [...new Set(albumIds.filter(Boolean))].join(','),
    });
    const data = await this.raw('/tracks?' + q.toString());
    return (data && data.result) || [];
  }

  async likesPage(offset = 0, limit = 40) {
    const refs = await this.likesRefs();
    const slice = refs.tracks.slice(offset, offset + limit);
    const full = await this.tracksByIds(
      slice.map((t) => t.id),
      slice.map((t) => t.albumId)
    );
    const map = new Map(full.map((t) => [String(t.id), t]));
    const items = slice
      .map((ref) => normalizeTrack(map.get(String(ref.id)), ref))
      .filter((t) => t && t.available);
    return {
      ok: true,
      total: refs.tracks.length,
      offset,
      limit,
      playlistUuid: refs.playlistUuid,
      items,
    };
  }

  async artist(id) {
    const [brief, tracks] = await Promise.all([
      this.raw(`/artists/${id}/brief-info`),
      this.raw(`/artists/${id}/tracks?page=0&page-size=25`),
    ]);
    const a = brief && brief.result && brief.result.artist;
    if (!a) throw new Error('артист не найден');
    const list = (tracks && tracks.result && tracks.result.tracks) || [];
    return {
      ok: true,
      id: String(a.id),
      name: a.name,
      cover: coverUrl(a.cover && a.cover.uri, '600x600'),
      genres: a.genres || [],
      counts: a.counts || {},
      tracks: list.map((t) => normalizeTrack(t)).filter((t) => t && t.available),
    };
  }
}

module.exports = { YmApi, normalizeTrack, coverUrl };
