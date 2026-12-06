// Быстрый eval в странице Яндекс Музыки: node tools/eval.js "<js>"
const CDP_LIST = 'http://127.0.0.1:9222/json/list';
async function pickTarget() {
  const l = await (await fetch(CDP_LIST)).json();
  const p = l.filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  return p.find((t) => t.url.includes('music-application')) || p[0];
}
function connect(u) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(u);
    const t = setTimeout(() => rej(new Error('timeout')), 5000);
    ws.onopen = () => { clearTimeout(t); res(ws); };
    ws.onerror = () => { clearTimeout(t); rej(new Error('ws err')); };
  });
}
let seq = 0; const pending = new Map();
function attach(ws) {
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    }
  };
}
function send(ws, method, params) {
  return new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}
const fs = require('fs');

function readExpr() {
  const arg = process.argv[2];
  if (arg && fs.existsSync(arg)) return fs.readFileSync(arg, 'utf8');
  if (arg) return arg;
  return fs.readFileSync(0, 'utf8'); // stdin
}

(async () => {
  const expr = readExpr();
  if (!expr) { console.error('usage: node tools/eval.js "<js>" | <file> | stdin'); process.exit(2); }
  const t = await pickTarget();
  const ws = await connect(t.webSocketDebuggerUrl);
  attach(ws);
  await send(ws, 'Runtime.enable', {});
  const r = await send(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) console.error('EXC:', r.exceptionDetails.text, r.exceptionDetails.exception?.description);
  else console.log(JSON.stringify(r.result?.value, null, 2));
  ws.close(); process.exit(0);
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
