'use strict';

// Вся логика общения со страницей Яндекс Музыки.
// Никаких селекторов в одном месте не гарантируется: приложение может
// обновиться, поэтому у каждого действия есть запасные варианты.

const BAR = '[data-test-id="PLAYERBAR_DESKTOP"]';

function q(sel) { return JSON.stringify(sel); }

// --- чтение состояния ---
const STATE_EXPR = `(() => {
  const bar = document.querySelector(${q(BAR)});
  const pauseBtn = bar && bar.querySelector('[data-test-id="PAUSE_BUTTON"]');
  const playBtn = bar && bar.querySelector('[data-test-id="PLAY_BUTTON"]');
  const seek = document.querySelector('[data-test-id="TIMECODE_SLIDER"]');
  const vol = document.querySelector('[data-test-id="CHANGE_VOLUME_SLIDER"]');
  const md = (navigator.mediaSession && navigator.mediaSession.metadata) || null;
  const ms = (navigator.mediaSession && navigator.mediaSession.playbackState) || 'none';

  // Обложка: берём самый крупный вариант из srcset и просим у аватарок 600x600.
  const upscale = (u) => (u ? String(u).replace(/\\/(\\d+)x(\\d+)$/, '/600x600') : '');
  const bestFrom = (img) => {
    if (!img) return '';
    const srcset = img.getAttribute('srcset') || '';
    const parts = srcset.split(',').map((s) => s.trim().split(/\\s+/)[0]).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : (img.getAttribute('src') || '');
  };
  let artwork = bestFrom(document.querySelector('[data-test-id="PLAYERBAR_DESKTOP_COVER_CONTAINER"] img'))
             || bestFrom(document.querySelector('[data-test-id="VIBE_ALBUM_COVER"] img'));
  if (!artwork && md && md.artwork && md.artwork.length) {
    artwork = md.artwork[md.artwork.length - 1].src || '';
  }
  artwork = upscale(artwork);

  let position = 0, duration = 0;
  if (seek) {
    position = Number(seek.value) || 0;
    duration = Number(seek.max) || 0;
  } else {
    const st = document.querySelector('[data-test-id="TIMECODE_TIME_START"]');
    const en = document.querySelector('[data-test-id="TIMECODE_TIME_END"]');
    const parse = (s) => {
      if (!s) return 0;
      const p = String(s).trim().split(':').map(Number);
      if (p.some((n) => Number.isNaN(n))) return 0;
      return p.reduce((a, b) => a * 60 + b, 0);
    };
    position = parse(st && st.textContent);
    duration = parse(en && en.textContent);
  }

  const title = (md && md.title) || '';
  const artist = (md && md.artist) || '';
  if (!title) {
    const t = document.querySelector('[data-test-id="VIBE_PLAYERBAR_TRACK_NAME"]');
    if (t) return { ok: true, hasBar: !!bar, playing: false, title: (t.innerText || '').split('\\n')[0] };
  }

  const shuffleBtn = document.querySelector('[data-test-id="SHUFFLE_BUTTON"]');
  let repeat = 'off';
  if (document.querySelector('[data-test-id="REPEAT_BUTTON_NO_REPEAT"]')) repeat = 'off';
  else if (document.querySelector('[data-test-id="REPEAT_BUTTON_REPEAT_ONE"]')) repeat = 'one';
  else if (document.querySelector('[data-test-id="REPEAT_BUTTON_REPEAT_ALL"]')) repeat = 'all';

  return {
    ok: true,
    hasBar: !!bar,
    playing: !!pauseBtn || ms === 'playing',
    title: title,
    artist: artist,
    album: (md && md.album) || '',
    artwork: artwork,
    position: Math.round(position),
    duration: Math.round(duration),
    volume: vol ? Math.max(0, Math.min(1, Number(vol.value) || 0)) : 0,
    hasVolume: !!vol,
    shuffle: !!(shuffleBtn && shuffleBtn.getAttribute('aria-pressed') === 'true'),
    repeat: repeat,
    page: location.href,
  };
})()`;

// --- команды ---
function commandExpr(action, value) {
  const a = JSON.stringify(action);
  const v = JSON.stringify(value === undefined ? null : value);
  return `(() => {
  const bar = document.querySelector(${q(BAR)});
  const byId = (id) => document.querySelector('[data-test-id="' + id + '"]');
  const inBar = (id) => (bar ? bar.querySelector('[data-test-id="' + id + '"]') : null);
  const fire = (el) => { if (!el) return false; el.click(); return true; };
  const setRange = (el, val) => {
    if (!el) return false;
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(val));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  const action = ${a};
  const value = ${v};
  const done = (extra) => Object.assign({ ok: true, action: action }, extra || {});
  const fail = (error) => ({ ok: false, action: action, error: error });

  switch (action) {
    case 'toggle': {
      if (fire(inBar('PAUSE_BUTTON'))) return done({ playing: false });
      if (fire(inBar('PLAY_BUTTON'))) return done({ playing: true });
      return fail('кнопка воспроизведения не найдена');
    }
    case 'play': {
      if (fire(inBar('PLAY_BUTTON'))) return done({ playing: true });
      return fail('уже играет или кнопка не найдена');
    }
    case 'pause': {
      if (fire(inBar('PAUSE_BUTTON'))) return done({ playing: true });
      return fail('уже на паузе или кнопка не найдена');
    }
    case 'next': {
      if (fire(byId('NEXT_TRACK_BUTTON'))) return done();
      return fail('кнопка «следующий» не найдена');
    }
    case 'prev': {
      if (fire(byId('PREVIOUS_TRACK_BUTTON'))) return done();
      return fail('кнопка «предыдущий» не найдена');
    }
    case 'volume': {
      const el = byId('CHANGE_VOLUME_SLIDER');
      if (!setRange(el, value)) return fail('регулятор громкости не найден');
      return done({ volume: Number(value) });
    }
    case 'seek': {
      const el = byId('TIMECODE_SLIDER');
      if (!setRange(el, value)) return fail('полоса перемотки не найдена');
      return done({ position: Number(value) });
    }
    case 'mute': {
      if (fire(byId('CHANGE_VOLUME_BUTTON'))) return done();
      return fail('кнопка «выключить звук» не найдена');
    }
    case 'shuffle': {
      if (fire(byId('SHUFFLE_BUTTON'))) return done();
      return fail('кнопка «перемешать» не найдена');
    }
    case 'repeat': {
      const el = byId('REPEAT_BUTTON_NO_REPEAT') || byId('REPEAT_BUTTON_REPEAT_ALL') || byId('REPEAT_BUTTON_REPEAT_ONE');
      if (fire(el)) return done();
      return fail('кнопка «повтор» не найдена');
    }
    case 'like': {
      if (fire(inBar('LIKE_BUTTON'))) return done();
      return fail('кнопка «нравится» не найдена');
    }
    default:
      return fail('неизвестное действие: ' + action);
  }
})()`;
}

// --- поиск ---
function searchExpr(query) {
  return `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const v = fn();
      if (v) return v;
      await sleep(120);
    }
    return null;
  };
  const inputSel = '[data-test-id="SEARCH_PAGE_SEARCH_INPUT"]';
  let input = document.querySelector(inputSel);
  if (!input) {
    const nav = document.querySelector('[data-test-id="NAVBAR_NAVIGATION_ITEM_SEARCH"]');
    if (nav) nav.click();
    input = await waitFor(() => document.querySelector(inputSel), 5000);
  }
  if (!input) return { ok: false, error: 'не удалось открыть страницу поиска' };

  input.focus();
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, ${JSON.stringify(query)});
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));

  // Ждём, пока приложение реально применит запрос: оно обновляет ?text= в адресе.
  const wanted = ${JSON.stringify(query)};
  const urlMatches = () => {
    const m = location.search.match(/[?&]text=([^&]*)/);
    if (!m) return false;
    let v = m[1];
    try { v = decodeURIComponent(v.replace(/\\+/g, ' ')); } catch (e) { v = m[1]; }
    return v === wanted;
  };
  await waitFor(() => urlMatches(), 6000);
  await sleep(700);

  const found = await waitFor(() => {
    const cards = document.querySelectorAll('[data-test-id="SEARCH_TRACK_CARD"]');
    return cards.length ? cards : null;
  }, 5000);
  if (!found) return { ok: false, error: 'ничего не найдено' };
  await sleep(300);

  const items = [...document.querySelectorAll('[data-test-id="SEARCH_TRACK_CARD"]')].map((card, i) => {
    const titleEl = card.querySelector('[data-test-id="TRACK_TITLE"]');
    const artists = [...card.querySelectorAll('[data-test-id="SEPARATED_ARTIST_TITLE"]')]
      .map((a) => (a.innerText || '').trim())
      .filter(Boolean)
      .join(', ');
    const durEl = card.querySelector('[data-test-id="TRACK_DURATION"]');
    const img = card.querySelector('img');
    const verEl = card.querySelector('[data-test-id="TRACK_VERSION"]');
    let cover = '';
    if (img) {
      const srcset = img.getAttribute('srcset') || '';
      const parts = srcset.split(',').map((s) => s.trim().split(/\\s+/)[0]).filter(Boolean);
      cover = parts.length ? parts[parts.length - 1] : (img.getAttribute('src') || '');
      cover = cover.replace(/\\/(\\d+)x(\\d+)$/, '/200x200');
    }
    return {
      i,
      title: titleEl ? (titleEl.innerText || '').trim() : '',
      artists,
      version: verEl ? (verEl.innerText || '').trim() : '',
      duration: durEl ? (durEl.innerText || '').trim() : '',
      cover,
    };
  }).filter((x) => x.title);

  // Артисты из выдачи — чтобы можно было открыть страницу артиста.
  const seenArtists = new Set();
  const artistsList = [];
  for (const card of document.querySelectorAll('[data-test-id="ARTIST_ITEM"], [data-test-id="HORIZONTAL_ARTIST_CARD"]')) {
    const link = card.tagName === 'A' ? card : card.querySelector('a[href*="artistId="]');
    const href = link ? link.getAttribute('href') : '';
    const m = href && href.match(/artistId=(\\d+)/);
    if (!m || seenArtists.has(m[1])) continue;
    seenArtists.add(m[1]);

    const titleEl = card.querySelector('[data-test-id="ARTIST_TITLE"]') || link;
    let name = titleEl ? (titleEl.getAttribute('aria-label') || titleEl.textContent || '') : '';
    name = name.replace(/^Артист\\s+/i, '').replace(/\\s+/g, ' ').trim();

    const img = card.querySelector('img');
    let cover = '';
    if (img) {
      const srcset = img.getAttribute('srcset') || '';
      const parts = srcset.split(',').map((s) => s.trim().split(/\\s+/)[0]).filter(Boolean);
      cover = parts.length ? parts[parts.length - 1] : (img.getAttribute('src') || '');
      cover = cover.replace(/\\/(\\d+)x(\\d+)$/, '/200x200');
    }
    if (name) artistsList.push({ id: m[1], name: name, cover: cover });
  }

  return { ok: true, query: ${JSON.stringify(query)}, items: items.slice(0, 30), artists: artistsList.slice(0, 12), url: location.href };
})()`;
}

function playCardExpr({ index = 0, title = '', artists = '' } = {}) {
  return `(() => {
  const cards = [...document.querySelectorAll('[data-test-id="SEARCH_TRACK_CARD"]')];
  if (!cards.length) return { ok: false, error: 'результаты поиска не открыты' };
  const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  const titleOf = (c) => {
    const t = c.querySelector('[data-test-id="TRACK_TITLE"]');
    return t ? norm(t.innerText) : '';
  };
  const artistsOf = (c) => norm(
    [...c.querySelectorAll('[data-test-id="SEPARATED_ARTIST_TITLE"]')]
      .map((a) => (a.innerText || '').trim())
      .filter(Boolean)
      .join(', ')
  );

  const wantTitle = norm(${JSON.stringify(title)});
  const wantArtists = norm(${JSON.stringify(artists)});
  const idx = ${Number(index) || 0};
  let card = null;

  if (wantTitle) {
    const sameTitle = cards.filter((c) => titleOf(c) === wantTitle);
    if (wantArtists) card = sameTitle.find((c) => artistsOf(c) === wantArtists) || null;
    if (!card && sameTitle.length === 1) card = sameTitle[0];
    // одинаковые названия — ориентируемся на позицию в списке
    if (!card && cards[idx] && titleOf(cards[idx]) === wantTitle) card = cards[idx];
    if (!card && sameTitle.length) card = sameTitle[0];
  }
  if (!card) card = cards[idx] || null;
  if (!card) return { ok: false, error: 'трек не найден в результатах' };

  const btn = card.querySelector('[data-test-id="PLAY_BUTTON"]')
           || card.querySelector('[data-test-id="PLAY_BUTTON_WITH_COVER"]');
  if (btn) { btn.click(); return { ok: true, clicked: 'play', title: titleOf(card), artists: artistsOf(card) }; }
  card.click();
  return { ok: true, clicked: 'card', title: titleOf(card), artists: artistsOf(card) };
})()`;
}

// --- страница артиста и лайки ---

// Общий кусок: найти строку трека по названию (и исполнителю) в текущем списке.
const FIND_ROW = `
  const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  const wantTitle = norm(__TITLE__);
  const wantArtists = norm(__ARTISTS__);
  const titleOf = (r) => {
    const t = r.querySelector('[data-test-id="TRACK_TITLE"]');
    return t ? norm(t.innerText) : '';
  };
  const artistsOf = (r) => norm(
    [...r.querySelectorAll('[data-test-id="SEPARATED_ARTIST_TITLE"]')]
      .map((a) => (a.innerText || '').trim())
      .filter(Boolean)
      .join(', ')
  );
  const pick = () => {
    const rows = [...document.querySelectorAll('[data-test-id="TRACK_PLAYLIST"]')];
    let row = rows.find((r) => titleOf(r) === wantTitle && (!wantArtists || artistsOf(r).includes(wantArtists)));
    if (!row) row = rows.find((r) => titleOf(r) === wantTitle);
    return row || null;
  };
`;

function findRowCode(title, artists) {
  return FIND_ROW
    .replace('__TITLE__', () => JSON.stringify(String(title || '')))
    .replace('__ARTISTS__', () => JSON.stringify(String(artists || '')));
}

function playArtistTrackExpr(title, artists) {
  return `(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    ${findRowCode(title, artists)}
    let row = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 7000) {
      row = pick();
      if (row) break;
      await sleep(200);
    }
    if (!row) return { ok: false, error: 'трек не найден на странице артиста' };
    const btn = row.querySelector('[data-test-id="PLAY_BUTTON"]');
    if (btn) { btn.click(); return { ok: true, title: titleOf(row) }; }
    row.click();
    return { ok: true, title: titleOf(row) };
  })()`;
}

function playLikedExpr(title, artists) {
  return `(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    ${findRowCode(title, artists)}
    const input = document.querySelector('[data-test-id="SEARCH_PLAYLIST_INPUT"]');
    if (!input) return { ok: false, error: 'не открыт плейлист «Мне нравится»' };
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(String(title || ''))});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));

    let row = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 9000) {
      row = pick();
      if (row) break;
      await sleep(250);
    }
    if (!row) return { ok: false, error: 'трек не найден в лайках' };
    const btn = row.querySelector('[data-test-id="PLAY_BUTTON"]');
    if (btn) { btn.click(); return { ok: true, title: titleOf(row) }; }
    row.click();
    return { ok: true, title: titleOf(row) };
  })()`;
}

const NAVIGATE_EXPR = (path) => `(() => {
  const a = document.createElement('a');
  a.href = ${JSON.stringify(path)};
  document.body.appendChild(a);
  a.click();
  a.remove();
  return location.href;
})()`;

const HAS_EXPR = (marker) => `!!document.querySelector('[data-test-id="${marker}"]')`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Player {
  constructor(cdp) {
    this.cdp = cdp;
    this.lastQuery = '';
    this.lastSearchAt = 0;
  }

  async getState() {
    const s = await this.cdp.evaluate(STATE_EXPR, { timeout: 4000 });
    return s || { ok: false, error: 'пустой ответ страницы' };
  }

  async action(action, value) {
    const r = await this.cdp.evaluate(commandExpr(action, value), { timeout: 6000 });
    return r || { ok: false, error: 'пустой ответ страницы' };
  }

  async search(query) {
    const q = String(query || '').trim();
    if (!q) return { ok: false, error: 'пустой запрос' };
    const r = await this.cdp.evaluate(searchExpr(q), { timeout: 15000 });
    if (r && r.ok) {
      this.lastQuery = q;
      this.lastSearchAt = Date.now();
    }
    return r || { ok: false, error: 'пустой ответ страницы' };
  }

  async playSearchResult(opts) {
    const r = await this.cdp.evaluate(playCardExpr(opts), { timeout: 6000 });
    return r || { ok: false, error: 'пустой ответ страницы' };
  }

  // Открывает внутреннюю страницу приложения, если она ещё не открыта.
  async ensurePage(path, marker, timeout = 9000) {
    const key = path.includes('?') ? path.split('?')[1] : path;
    let current = '';
    try { current = String(await this.cdp.evaluate('location.href', { timeout: 4000 })); } catch {}
    if (!current.includes(key)) {
      try { await this.cdp.evaluate(NAVIGATE_EXPR(path), { timeout: 4000 }); } catch {}
    }
    const started = Date.now();
    while (Date.now() - started < timeout) {
      let has = false;
      try { has = await this.cdp.evaluate(HAS_EXPR(marker), { timeout: 3000 }); } catch {}
      if (has) return true;
      await sleep(250);
    }
    return false;
  }

  async openArtist(artistId) {
    const ok = await this.ensurePage(`/artist?artistId=${artistId}`, 'ARTIST_PAGE');
    return ok ? { ok: true } : { ok: false, error: 'не удалось открыть страницу артиста' };
  }

  async playArtistTrack(artistId, title, artists) {
    const ready = await this.ensurePage(`/artist?artistId=${artistId}`, 'ARTIST_PAGE');
    if (!ready) return { ok: false, error: 'не удалось открыть страницу артиста' };
    const r = await this.cdp.evaluate(playArtistTrackExpr(title, artists), { timeout: 15000 });
    return r || { ok: false, error: 'пустой ответ страницы' };
  }

  async playLikedTrack(title, artists, playlistUuid) {
    if (playlistUuid) {
      const ready = await this.ensurePage(`/playlists?playlistUuid=${playlistUuid}`, 'SEARCH_PLAYLIST_INPUT');
      if (!ready) return { ok: false, error: 'не удалось открыть «Мне нравится»' };
    }
    const r = await this.cdp.evaluate(playLikedExpr(title, artists), { timeout: 18000 });
    return r || { ok: false, error: 'пустой ответ страницы' };
  }
}

module.exports = { Player, STATE_EXPR, commandExpr, searchExpr, playCardExpr };
