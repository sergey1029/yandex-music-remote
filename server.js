'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { Cdp } = require('./lib/cdp');
const { Player } = require('./lib/player');
const { YmApi } = require('./lib/ymapi');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const CONFIG_PATH = path.join(ROOT, 'config.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.cer': 'application/x-x509-ca-cert',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function loadConfig() {
  const defaults = {
    port: 8080,
    httpsPort: 8443,
    https: false,
    pin: '',
    debugPort: 9222,
    appPath: '',
  };
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return Object.assign(defaults, JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')));
    }
  } catch (e) {
    console.warn('[config] не удалось прочитать config.json:', e.message);
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(defaults, null, 2), 'utf8');
  return defaults;
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function safeJoin(base, urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const clean = path.normalize(decoded).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(base, clean);
  if (!full.startsWith(base)) return null;
  return full;
}

function sendFile(res, filePath) {
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const isServiceWorker = path.basename(filePath) === 'sw.js';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': isServiceWorker ? 'no-cache' : 'public, max-age=300',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

class StateHub {
  constructor(player, intervalMs = 1000) {
    this.player = player;
    this.intervalMs = intervalMs;
    this.clients = new Set();
    this.timer = null;
    this.busy = false;
    this.last = '';
    this.lastSentAt = 0;
  }

  add(res) {
    this.clients.add(res);
    if (this.timer === null) {
      this.timer = setInterval(() => this.tick(), this.intervalMs);
    }
    if (this.last) {
      try { res.write(`data: ${this.last}\n\n`); } catch {}
    } else {
      this.tick();
    }
  }

  remove(res) {
    this.clients.delete(res);
    if (this.clients.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  broadcast(str) {
    for (const res of this.clients) {
      try { res.write(`data: ${str}\n\n`); } catch { this.clients.delete(res); }
    }
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const state = await this.player.getState();
      state.ts = Date.now();
      const str = JSON.stringify(state);
      if (str !== this.last) {
        this.last = str;
        this.broadcast(str);
      }
      this.lastSentAt = Date.now();
    } catch (e) {
      const state = { ok: false, error: 'no-app', message: e.message, ts: Date.now() };
      const str = JSON.stringify(state);
      if (str !== this.last) {
        this.last = str;
        this.broadcast(str);
      }
    } finally {
      this.busy = false;
    }
  }
}

function makeHandler(ctx) {
  const { config, player, hub, api } = ctx;

  function checkPin(req) {
    if (!config.pin) return true;
    const hdr = req.headers['x-pin'];
    if (hdr && String(hdr) === String(config.pin)) return true;
    const url = new URL(req.url, 'http://local');
    const q = url.searchParams.get('pin');
    return !!q && q === String(config.pin);
  }

  return async function handler(req, res) {
    const url = new URL(req.url, 'http://local');
    const pathname = url.pathname;

    try {
      if (pathname.startsWith('/api/')) {
        if (!checkPin(req)) return json(res, 401, { ok: false, error: 'pin required' });
      }

      if (pathname === '/api/health' && req.method === 'GET') {
        let app = false;
        try {
          const r = await fetch(`http://127.0.0.1:${config.debugPort}/json/version`, {
            signal: AbortSignal.timeout(1500),
          });
          app = r.ok;
        } catch { app = false; }
        return json(res, 200, { ok: true, app, uptime: process.uptime() });
      }

      if (pathname === '/api/state' && req.method === 'GET') {
        try {
          const state = await player.getState();
          state.ts = Date.now();
          return json(res, 200, state);
        } catch (e) {
          return json(res, 200, { ok: false, error: 'no-app', message: e.message, ts: Date.now() });
        }
      }

      if (pathname === '/api/action' && req.method === 'POST') {
        const body = await readBody(req);
        const action = String(body.action || '');
        if (!action) return json(res, 400, { ok: false, error: 'action required' });
        const result = await player.action(action, body.value);
        return json(res, 200, result);
      }

      if (pathname === '/api/search' && req.method === 'POST') {
        const body = await readBody(req);
        const result = await player.search(body.q);
        return json(res, 200, result);
      }

      if (pathname === '/api/play' && req.method === 'POST') {
        const body = await readBody(req);
        const source = String(body.source || 'search');
        if (source === 'artist') {
          const result = await player.playArtistTrack(String(body.artistId || ''), body.title, body.artists);
          return json(res, 200, result);
        }
        if (source === 'likes') {
          let uuid = null;
          try { uuid = (await api.likesRefs()).playlistUuid; } catch {}
          const result = await player.playLikedTrack(body.title, body.artists, uuid);
          return json(res, 200, result);
        }
        const result = await player.playSearchResult({
          index: body.index,
          title: body.title,
          artists: body.artists,
        });
        return json(res, 200, result);
      }

      if (pathname === '/api/likes' && req.method === 'GET') {
        try {
          const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
          const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 40));
          return json(res, 200, await api.likesPage(offset, limit));
        } catch (e) {
          return json(res, 200, { ok: false, error: e.message });
        }
      }

      if (pathname === '/api/artist' && req.method === 'GET') {
        try {
          const id = url.searchParams.get('id');
          if (!id) return json(res, 400, { ok: false, error: 'id required' });
          return json(res, 200, await api.artist(id));
        } catch (e) {
          return json(res, 200, { ok: false, error: e.message });
        }
      }

      if (pathname === '/api/artist/open' && req.method === 'POST') {
        const body = await readBody(req);
        const result = await player.openArtist(String(body.id || ''));
        return json(res, 200, result);
      }

      if (pathname === '/api/events' && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.write('retry: 3000\n\n');
        hub.add(res);
        const ping = setInterval(() => {
          try { res.write(': ping\n\n'); } catch {}
        }, 20000);
        req.on('close', () => { clearInterval(ping); hub.remove(res); });
        return;
      }

      if (pathname.startsWith('/api/')) {
        return json(res, 404, { ok: false, error: 'unknown endpoint' });
      }

      // корневой сертификат для установки на телефон
      if (pathname === '/ca.cer') {
        const f = path.join(ROOT, 'certs', 'pult-ca.cer');
        if (fs.existsSync(f)) return sendFile(res, f);
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('сертификат не создан — запустите setup-https.bat');
      }

      // статика
      let rel = pathname === '/' ? '/index.html' : pathname;
      const file = safeJoin(PUBLIC_DIR, rel);
      if (!file) {
        res.writeHead(400); res.end('bad path'); return;
      }
      return sendFile(res, file);
    } catch (e) {
      console.error('[http]', req.method, pathname, '-', e.message);
      if (!res.headersSent) return json(res, 500, { ok: false, error: e.message });
      try { res.end(); } catch {}
    }
  };
}

function listen(server, port, host, tries = 15) {
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const tryPort = (p) => {
      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && attempt < tries) {
          attempt++;
          tryPort(p + 1);
        } else {
          reject(err);
        }
      });
      server.listen(p, host, () => resolve(p));
    };
    tryPort(port);
  });
}

async function start() {
  const config = loadConfig();
  const cdp = new Cdp({ listUrl: `http://127.0.0.1:${config.debugPort}/json/list` });
  const player = new Player(cdp);
  const api = new YmApi(cdp);
  const hub = new StateHub(player);
  const handler = makeHandler({ config, player, hub, api });

  const httpServer = http.createServer(handler);
  const httpPort = await listen(httpServer, Number(config.port) || 8080, '0.0.0.0');

  const result = { httpPort, httpsPort: null, config };

  if (config.https) {
    const pfxPath = path.join(ROOT, 'certs', 'server.pfx');
    const passPath = path.join(ROOT, 'certs', 'pass.txt');
    if (fs.existsSync(pfxPath) && fs.existsSync(passPath)) {
      const passphrase = fs.readFileSync(passPath, 'utf8').trim();
      const httpsServer = https.createServer(
        { pfx: fs.readFileSync(pfxPath), passphrase },
        handler
      );
      result.httpsPort = await listen(httpsServer, Number(config.httpsPort) || 8443, '0.0.0.0');
      result.httpsServer = httpsServer;
    } else {
      console.warn('[https] включён в config.json, но certs/server.pfx не найден — пропускаю');
    }
  }

  return Object.assign(result, { httpServer, cdp, player, hub });
}

module.exports = { start, loadConfig };

if (require.main === module) {
  start().then(({ httpPort, httpsPort }) => {
    console.log(`\n  Пульт Яндекс Музыки`);
    console.log(`  http://127.0.0.1:${httpPort}`);
    for (const ip of Object.values(require('os').networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address)) {
      console.log(`  http://${ip}:${httpPort}  (для телефона)`);
    }
    if (httpsPort) console.log(`  https://<ip>:${httpsPort}  (PWA)`);
    console.log('');
  }).catch((e) => {
    console.error('Не удалось запустить сервер:', e.message);
    process.exit(1);
  });
}
