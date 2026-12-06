'use strict';

// Минимальный клиент Chrome DevTools Protocol без внешних зависимостей.
// Держит одно WebSocket-соединение со страницей Яндекс Музыки и умеет
// переподключаться, если приложение перезапустилось.

const DEFAULT_LIST_URL = 'http://127.0.0.1:9222/json/list';

class Cdp {
  constructor(opts = {}) {
    this.listUrl = opts.listUrl || DEFAULT_LIST_URL;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.connecting = null;
  }

  async _listTargets() {
    const res = await fetch(this.listUrl, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`CDP list ${res.status}`);
    return res.json();
  }

  async _pickTarget() {
    const list = await this._listTargets();
    const pages = list.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    const target =
      pages.find((t) => String(t.url).startsWith('music-application://')) ||
      pages.find((t) => String(t.url).includes('music.yandex')) ||
      pages[0];
    if (!target) throw new Error('no page target');
    return target;
  }

  async _connect() {
    const target = await this._pickTarget();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error('ws timeout')), 5000);
      ws.onopen = () => { clearTimeout(to); resolve(); };
      ws.onerror = () => { clearTimeout(to); reject(new Error('ws error')); };
    });
    ws.onmessage = (ev) => this._onMessage(ev);
    ws.onclose = () => { if (this.ws === ws) this.ws = null; };
    ws.onerror = () => { try { ws.close(); } catch {} if (this.ws === ws) this.ws = null; };
    this.ws = ws;
    await this._send('Runtime.enable', {});
    return ws;
  }

  async ensure() {
    if (this.ws && this.ws.readyState === 1) return this.ws;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      try {
        return await this._connect();
      } finally {
        this.connecting = null;
      }
    })();
    return this.connecting;
  }

  _onMessage(ev) {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (!msg.id || !this.pending.has(msg.id)) return;
    const { resolve, reject, timer } = this.pending.get(msg.id);
    this.pending.delete(msg.id);
    clearTimeout(timer);
    if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
    else resolve(msg.result);
  }

  _send(method, params) {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return Promise.reject(new Error('cdp not connected'));
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('cdp timeout'));
        // соединение могло «зависнуть» — рвём, чтобы переподключиться
        try { ws.close(); } catch {}
      }, 10000);
      this.pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }

  // Выполняет JS в странице приложения и возвращает значение (by value).
  async evaluate(expression, opts = {}) {
    let lastErr;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.ensure();
        const r = await this._send('Runtime.evaluate', {
          expression,
          returnByValue: true,
          awaitPromise: opts.awaitPromise !== false,
          userGesture: true,
          timeout: opts.timeout || 9000,
        });
        if (r && r.exceptionDetails) {
          const d = r.exceptionDetails;
          throw new Error(d.exception?.description || d.text || 'page exception');
        }
        return r && r.result ? r.result.value : undefined;
      } catch (e) {
        lastErr = e;
        // первая неудача — почти всегда разорванное соединение: переподключаемся
        try { if (this.ws) this.ws.close(); } catch {}
        this.ws = null;
      }
    }
    throw lastErr;
  }

  close() {
    try { if (this.ws) this.ws.close(); } catch {}
    this.ws = null;
  }
}

module.exports = { Cdp };
