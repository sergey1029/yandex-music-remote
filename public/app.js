'use strict';

const $ = (sel) => document.querySelector(sel);

const el = {
  status: $('#status'),
  statusText: $('#status-text'),
  cover: $('#cover'),
  coverPh: $('#cover-ph'),
  title: $('#title'),
  artist: $('#artist'),
  seek: $('#seek'),
  pos: $('#pos'),
  dur: $('#dur'),
  toggle: $('#toggle'),
  prev: $('#prev'),
  next: $('#next'),
  shuffle: $('#shuffle'),
  repeat: $('#repeat'),
  volume: $('#volume'),
  volPct: $('#vol-pct'),
  mute: $('#mute'),
  q: $('#q'),
  clearQ: $('#clear-q'),
  form: $('#search-form'),
  results: $('#results'),
  empty: $('#results-empty'),
  artists: $('#artists-strip'),
  viewLikes: $('#view-likes'),
  likesList: $('#likes-list'),
  likesEmpty: $('#likes-empty'),
  likesCount: $('#likes-count'),
  likesMore: $('#likes-more'),
  artistBack: $('#artist-back'),
  artistPhoto: $('#artist-photo'),
  artistPh: $('#artist-ph'),
  artistName: $('#artist-name'),
  artistMeta: $('#artist-meta'),
  artistTracks: $('#artist-tracks'),
  toast: $('#toast'),
  pinScreen: $('#pin-screen'),
  pinInput: $('#pin-input'),
  pinSubmit: $('#pin-submit'),
};

let pin = localStorage.getItem('ymr.pin') || '';
let state = {
  ok: false, playing: false, position: 0, duration: 0,
  volume: 1, title: '', artist: '', artwork: '', shuffle: false, repeat: 'off',
};
let posAt = 0;
let connected = false;
let draggingSeek = false;
let draggingVol = false;
let results = [];
let searchTimer = null;
let searchSeq = 0;
let volTimer = null;
let es = null;
let toastTimer = null;

/* ---------------- утилиты ---------------- */

const fmt = (sec) => {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};

function toast(text) {
  el.toast.textContent = text;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2200);
}

function buzz(ms = 8) {
  try { navigator.vibrate && navigator.vibrate(ms); } catch {}
}

async function api(path, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  if (opts.body) headers['Content-Type'] = 'application/json';
  if (pin) headers['x-pin'] = pin;
  const res = await fetch(path, Object.assign({}, opts, { headers }));
  if (res.status === 401) {
    showPin();
    throw new Error('pin');
  }
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
  return data;
}

/* ---------------- отрисовка ---------------- */

function setStatus(ok, text) {
  connected = ok;
  el.status.classList.toggle('online', ok);
  el.status.classList.toggle('offline', !ok);
  el.statusText.textContent = text || (ok ? 'на связи' : 'нет связи');
}

function displayedPosition() {
  if (!state.playing || draggingSeek) return state.position;
  const dt = (performance.now() - posAt) / 1000;
  const v = state.position + dt;
  return state.duration ? Math.min(state.duration, v) : v;
}

function setFill(input, ratio) {
  const pct = Math.max(0, Math.min(1, Number(ratio) || 0)) * 100;
  input.style.setProperty('--fill', pct.toFixed(2) + '%');
}

function setCover(url) {
  if (url && url !== el.cover.dataset.src) {
    el.cover.dataset.src = url;
    el.cover.src = url;
    el.cover.hidden = false;
    el.coverPh.style.display = 'none';
  } else if (!url && el.cover.dataset.src) {
    el.cover.dataset.src = '';
    el.cover.removeAttribute('src');
    el.cover.hidden = true;
    el.coverPh.style.display = '';
  }
}

function renderTransport() {
  const use = el.toggle.querySelector('use');
  use.setAttribute('href', state.playing ? '#i-pause' : '#i-play');
  el.toggle.setAttribute('aria-label', state.playing ? 'Пауза' : 'Играть');

  el.shuffle.classList.toggle('on', !!state.shuffle);
  el.shuffle.classList.toggle('off', !state.shuffle);

  const rep = state.repeat || 'off';
  el.repeat.classList.toggle('on', rep !== 'off');
  el.repeat.classList.toggle('off', rep === 'off');
  el.repeat.querySelector('use').setAttribute('href', rep === 'one' ? '#i-repeat-one' : '#i-repeat');
}

function renderProgress() {
  const dur = state.duration || 0;
  const pos = displayedPosition();
  if (Number(el.seek.max) !== dur) el.seek.max = String(dur || 0);
  if (!draggingSeek) el.seek.value = String(Math.min(pos, dur || pos));
  el.pos.textContent = fmt(draggingSeek ? Number(el.seek.value) : pos);
  el.dur.textContent = fmt(dur);
  setFill(el.seek, dur ? (draggingSeek ? Number(el.seek.value) : pos) / dur : 0);
}

function renderVolume() {
  const v = state.volume;
  if (!draggingVol) el.volume.value = String(v);
  setFill(el.volume, draggingVol ? Number(el.volume.value) : v);
  el.volPct.textContent = Math.round((draggingVol ? Number(el.volume.value) : v) * 100) + '%';
  el.mute.querySelector('use').setAttribute('href', v <= 0.001 ? '#i-mute' : '#i-vol');
}

function render() {
  if (state.ok) {
    el.title.textContent = state.title || 'Ничего не играет';
    el.artist.textContent = state.artist || '';
  } else {
    el.title.textContent = state.title || 'Нет связи с Яндекс Музыкой';
    el.artist.textContent = state.artist || 'На компьютере запустите start.bat';
  }
  setCover(state.artwork || '');
  renderTransport();
  renderProgress();
  renderVolume();
}

function applyState(s) {
  if (!s) return;
  if (!s.ok) {
    state.ok = false;
    setStatus(false, s.error === 'no-app' ? 'приложение не под управлением' : 'нет связи');
    render();
    return;
  }
  state.ok = true;
  state.playing = !!s.playing;
  state.title = s.title || '';
  state.artist = s.artist || '';
  state.artwork = s.artwork || '';
  state.duration = s.duration || 0;
  state.shuffle = !!s.shuffle;
  state.repeat = s.repeat || 'off';
  if (!draggingVol) state.volume = typeof s.volume === 'number' ? s.volume : state.volume;
  if (!draggingSeek) {
    if (Math.abs((s.position || 0) - state.position) > 1.5 || !state.playing || !s.playing) {
      state.position = s.position || 0;
      posAt = performance.now();
    } else {
      state.position = s.position || 0;
      posAt = performance.now();
    }
  }
  setStatus(true);
  render();
}

/* ---------------- события плеера ---------------- */

function startEvents() {
  if (es) { es.close(); es = null; }
  const url = '/api/events' + (pin ? `?pin=${encodeURIComponent(pin)}` : '');
  es = new EventSource(url);
  es.onopen = () => setStatus(true, 'на связи');
  es.onmessage = (ev) => {
    let s = null;
    try { s = JSON.parse(ev.data); } catch { return; }
    applyState(s);
  };
  es.onerror = () => {
    setStatus(false, 'нет связи');
    // если сервер ответил 401 — попросим PIN
    fetch('/api/state' + (pin ? `?pin=${encodeURIComponent(pin)}` : ''))
      .then((r) => { if (r.status === 401) showPin(); })
      .catch(() => {});
  };
}

async function act(action, value) {
  try {
    const r = await api('/api/action', { method: 'POST', body: JSON.stringify({ action, value }) });
    if (!r || !r.ok) {
      toast((r && r.error) || 'Не получилось');
      return null;
    }
    return r;
  } catch (e) {
    if (e.message !== 'pin') toast('Ошибка: ' + e.message);
    return null;
  }
}

/* ---------------- управление ---------------- */

function bindPress(button, onTap) {
  button.addEventListener('click', (e) => {
    e.preventDefault();
    buzz();
    onTap();
  });
}

bindPress(el.toggle, async () => {
  const wasPlaying = state.playing;
  state.playing = !wasPlaying;
  renderTransport();
  const r = await act('toggle');
  if (!r) { state.playing = wasPlaying; renderTransport(); }
});

bindPress(el.next, () => act('next'));
bindPress(el.prev, () => act('prev'));
bindPress(el.mute, () => act('mute'));

bindPress(el.shuffle, async () => {
  state.shuffle = !state.shuffle;
  renderTransport();
  const r = await act('shuffle');
  if (!r) { state.shuffle = !state.shuffle; renderTransport(); }
});

bindPress(el.repeat, () => act('repeat'));

/* перемотка */
el.seek.addEventListener('pointerdown', () => { draggingSeek = true; });
el.seek.addEventListener('input', () => {
  el.pos.textContent = fmt(Number(el.seek.value));
  setFill(el.seek, state.duration ? Number(el.seek.value) / state.duration : 0);
});
el.seek.addEventListener('change', async () => {
  const value = Number(el.seek.value);
  draggingSeek = false;
  state.position = value;
  posAt = performance.now();
  buzz();
  await act('seek', value);
});

/* громкость */
el.volume.addEventListener('pointerdown', () => { draggingVol = true; });
el.volume.addEventListener('input', () => {
  const v = Number(el.volume.value);
  setFill(el.volume, v);
  el.volPct.textContent = Math.round(v * 100) + '%';
  clearTimeout(volTimer);
  volTimer = setTimeout(() => act('volume', v), 180);
});
el.volume.addEventListener('change', () => {
  const v = Number(el.volume.value);
  draggingVol = false;
  state.volume = v;
  clearTimeout(volTimer);
  act('volume', v);
});

/* ---------------- поиск ---------------- */

function plural(n, one, few, many) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

function makeRow(item, onPick) {
  const row = document.createElement('button');
  row.className = 'result';
  row.type = 'button';
  row.innerHTML =
    `<img class="result-cover" alt="" loading="lazy">` +
    `<div class="result-meta">` +
    `<div class="result-title"></div>` +
    `<div class="result-artist"></div>` +
    `</div>` +
    `<span class="result-dur"></span>` +
    `<span class="result-play"><svg><use href="#i-play"/></svg></span>`;

  const img = row.querySelector('.result-cover');
  if (item.cover) img.src = item.cover; else img.style.visibility = 'hidden';
  row.querySelector('.result-title').textContent = item.title;
  row.querySelector('.result-artist').textContent = [item.artists, item.version].filter(Boolean).join(' · ');
  row.querySelector('.result-dur').textContent =
    typeof item.duration === 'number' ? fmt(item.duration) : (item.duration || '');

  row.addEventListener('click', () => onPick(item));
  return row;
}

function renderResults(list, query) {
  el.results.querySelectorAll('.result').forEach((n) => n.remove());

  if (!list || !list.length) {
    el.empty.style.display = '';
    el.empty.querySelector('div').textContent = query
      ? 'Ничего не найдено'
      : 'Начните вводить название — результаты появятся здесь и на компьютере';
    return;
  }
  el.empty.style.display = 'none';

  const frag = document.createDocumentFragment();
  list.forEach((item) => frag.appendChild(makeRow(item, playTrack)));
  el.results.appendChild(frag);
}

function renderArtists(list) {
  const strip = el.artists;
  strip.querySelectorAll('.artist-chip').forEach((n) => n.remove());
  if (!list || !list.length) {
    strip.hidden = true;
    return;
  }
  strip.hidden = false;
  const frag = document.createDocumentFragment();
  list.forEach((a) => {
    const chip = document.createElement('button');
    chip.className = 'artist-chip';
    chip.type = 'button';

    let media;
    if (a.cover) {
      media = document.createElement('img');
      media.className = 'chip-photo';
      media.loading = 'lazy';
      media.alt = '';
      media.src = a.cover;
    } else {
      media = document.createElement('span');
      media.className = 'chip-ph';
      media.innerHTML = '<svg><use href="#i-mic"/></svg>';
    }
    const name = document.createElement('span');
    name.textContent = a.name;

    chip.append(media, name);
    chip.addEventListener('click', () => openArtist(a.id));
    frag.appendChild(chip);
  });
  strip.appendChild(frag);
}

async function playTrack(item) {
  buzz(12);
  try {
    const r = await api('/api/play', {
      method: 'POST',
      body: JSON.stringify({ index: item.i, title: item.title, artists: item.artists }),
    });
    if (!r || !r.ok) {
      toast((r && r.error) || 'Не удалось включить');
      return;
    }
    switchTab('player');
    toast('Включаю: ' + item.title);
  } catch (e) {
    if (e.message !== 'pin') toast('Ошибка: ' + e.message);
  }
}

/* ---------------- лайки ---------------- */

let likesState = { offset: 0, total: 0, loading: false, loaded: false };

async function playLiked(item) {
  buzz(12);
  try {
    const r = await api('/api/play', {
      method: 'POST',
      body: JSON.stringify({ source: 'likes', title: item.title, artists: item.artists }),
    });
    if (!r || !r.ok) {
      toast((r && r.error) || 'Не удалось включить');
      return;
    }
    switchTab('player');
    toast('Включаю: ' + item.title);
  } catch (e) {
    if (e.message !== 'pin') toast('Ошибка: ' + e.message);
  }
}

async function loadLikes(reset = false) {
  if (likesState.loading) return;
  if (!reset && likesState.loaded && likesState.offset >= likesState.total) return;

  likesState.loading = true;
  if (reset) {
    el.likesList.querySelectorAll('.result').forEach((n) => n.remove());
    el.likesEmpty.style.display = '';
    el.likesEmpty.querySelector('div').textContent = 'Загружаю лайки…';
    likesState.offset = 0;
    likesState.total = 0;
    likesState.loaded = false;
  } else {
    el.likesMore.hidden = false;
  }

  try {
    const offset = reset ? 0 : likesState.offset;
    const r = await api(`/api/likes?offset=${offset}&limit=40`);
    if (!r || !r.ok) {
      el.likesEmpty.querySelector('div').textContent = (r && r.error) || 'Не удалось загрузить лайки';
      el.likesEmpty.style.display = '';
      return;
    }
    likesState.total = r.total || 0;
    likesState.offset = offset + (r.items ? r.items.length : 0);
    likesState.loaded = true;

    el.likesCount.textContent = `${r.total} ${plural(r.total, 'трек', 'трека', 'треков')}`;

    if (r.items && r.items.length) {
      el.likesEmpty.style.display = 'none';
      const frag = document.createDocumentFragment();
      r.items.forEach((item) => frag.appendChild(makeRow(item, playLiked)));
      el.likesList.appendChild(frag);
    } else if (offset === 0) {
      el.likesEmpty.querySelector('div').textContent = 'В лайках пока пусто';
      el.likesEmpty.style.display = '';
    }
  } catch (e) {
    if (e.message !== 'pin') toast('Не удалось загрузить лайки');
  } finally {
    likesState.loading = false;
    el.likesMore.hidden = true;
  }
}

/* ---------------- артист ---------------- */

let currentArtist = null;

async function openArtist(id) {
  buzz(6);
  currentArtist = { id: String(id) };
  switchTab('artist');

  el.artistName.textContent = 'Загрузка…';
  el.artistMeta.textContent = '';
  el.artistPhoto.hidden = true;
  el.artistPh.style.display = '';
  el.artistTracks.innerHTML = '';
  el.viewArtist = el.viewArtist || $('#view-artist');
  if (el.viewArtist) el.viewArtist.scrollTop = 0;

  // пусть приложение откроет страницу артиста — будет и на компьютере
  api('/api/artist/open', { method: 'POST', body: JSON.stringify({ id: String(id) }) }).catch(() => {});

  try {
    const r = await api('/api/artist?id=' + encodeURIComponent(id));
    if (!r || !r.ok) {
      toast((r && r.error) || 'Не удалось загрузить артиста');
      el.artistName.textContent = 'Не удалось загрузить';
      return;
    }
    renderArtist(r);
  } catch (e) {
    if (e.message !== 'pin') toast('Ошибка: ' + e.message);
  }
}

function renderArtist(data) {
  currentArtist = data;
  el.artistName.textContent = data.name || '';

  const parts = [];
  const c = data.counts || {};
  if (c.tracks) parts.push(`${c.tracks} ${plural(c.tracks, 'трек', 'трека', 'треков')}`);
  if (c.directAlbums) parts.push(`${c.directAlbums} ${plural(c.directAlbums, 'альбом', 'альбома', 'альбомов')}`);
  el.artistMeta.textContent = parts.join(' · ');

  if (data.cover) {
    el.artistPhoto.src = data.cover;
    el.artistPhoto.hidden = false;
    el.artistPh.style.display = 'none';
  }

  el.artistTracks.innerHTML = '';
  const frag = document.createDocumentFragment();
  (data.tracks || []).forEach((item) => frag.appendChild(makeRow(item, playArtistTrack)));
  el.artistTracks.appendChild(frag);
}

async function playArtistTrack(item) {
  buzz(12);
  if (!currentArtist || !currentArtist.id) return;
  try {
    const r = await api('/api/play', {
      method: 'POST',
      body: JSON.stringify({
        source: 'artist',
        artistId: currentArtist.id,
        title: item.title,
        artists: item.artists,
      }),
    });
    if (!r || !r.ok) {
      toast((r && r.error) || 'Не удалось включить');
      return;
    }
    switchTab('player');
    toast('Включаю: ' + item.title);
  } catch (e) {
    if (e.message !== 'pin') toast('Ошибка: ' + e.message);
  }
}

async function runSearch(q) {
  const seq = ++searchSeq;
  if (!q || q.length < 2) {
    results = [];
    renderResults([], '');
    renderArtists([]);
    return;
  }
  el.empty.style.display = 'none';
  try {
    const r = await api('/api/search', { method: 'POST', body: JSON.stringify({ q }) });
    if (seq !== searchSeq) return;
    if (!r || !r.ok) {
      renderResults([], q);
      renderArtists([]);
      if (r && r.error) toast(r.error);
      return;
    }
    results = r.items || [];
    renderResults(results, q);
    renderArtists(r.artists || []);
  } catch (e) {
    if (seq !== searchSeq) return;
    if (e.message !== 'pin') toast('Ошибка поиска');
  }
}

el.q.addEventListener('input', () => {
  const q = el.q.value.trim();
  el.clearQ.hidden = !q;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(q), 550);
});

el.form.addEventListener('submit', (e) => {
  e.preventDefault();
  clearTimeout(searchTimer);
  el.q.blur();
  runSearch(el.q.value.trim());
});

el.clearQ.addEventListener('click', () => {
  el.q.value = '';
  el.clearQ.hidden = true;
  runSearch('');
  el.q.focus();
});

/* ---------------- вкладки ---------------- */

function switchTab(name, updateHash = true) {
  const tabFor = name === 'artist' ? 'search' : name;
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === tabFor));
  if (updateHash) {
    const hash = name === 'search' || name === 'artist' ? '#search' : name === 'likes' ? '#likes' : '#player';
    try { history.replaceState(null, '', hash); } catch {}
  }
}

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    buzz(5);
    const name = tab.dataset.view;
    switchTab(name);
    if (name === 'search') setTimeout(() => el.q.focus(), 120);
    if (name === 'likes' && !likesState.loaded) loadLikes(true);
  });
});

el.artistBack.addEventListener('click', () => {
  buzz(5);
  switchTab('search');
});

el.viewLikes.addEventListener('scroll', () => {
  const nearBottom = el.viewLikes.scrollTop + el.viewLikes.clientHeight > el.viewLikes.scrollHeight - 420;
  if (nearBottom) loadLikes(false);
});

/* ---------------- PIN ---------------- */

function showPin() {
  el.pinScreen.classList.remove('hidden');
  setTimeout(() => el.pinInput.focus(), 100);
}

function hidePin() {
  el.pinScreen.classList.add('hidden');
}

async function submitPin() {
  const value = el.pinInput.value.trim();
  if (!value) return;
  pin = value;
  try {
    const res = await fetch('/api/state', { headers: { 'x-pin': pin } });
    if (res.status === 401) { toast('Неверный PIN'); return; }
    localStorage.setItem('ymr.pin', pin);
    hidePin();
    startEvents();
  } catch {
    toast('Сервер недоступен');
  }
}

el.pinSubmit.addEventListener('click', submitPin);
el.pinInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitPin(); });

/* ---------------- прочее ---------------- */

setInterval(() => { if (state.ok) renderProgress(); }, 250);

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) startEvents();
});

async function keepAwake() {
  try {
    if ('wakeLock' in navigator) {
      await navigator.wakeLock.request('screen');
    }
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });

/* ---------------- запуск ---------------- */

(async () => {
  if (location.hash === '#search') switchTab('search', false);
  else if (location.hash === '#likes') {
    switchTab('likes', false);
    loadLikes(true);
  }

  if (pin) {
    try {
      const res = await fetch('/api/state', { headers: { 'x-pin': pin } });
      if (res.status === 401) showPin();
    } catch {}
  }
  startEvents();
  render();
  keepAwake();

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
})();
