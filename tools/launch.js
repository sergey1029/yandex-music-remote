'use strict';

// Оркестратор запуска: проверяет Яндекс Музыку, при необходимости
// перезапускает её с портом отладки и поднимает сервер пульта.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');
const readline = require('readline');

const ROOT = path.join(__dirname, '..');
const { start, loadConfig } = require(path.join(ROOT, 'server.js'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lanIps() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const i of ifaces[name] || []) {
      if (i.family === 'IPv4' && !i.internal) out.push(i.address);
    }
  }
  return out;
}

function findApp(config) {
  const candidates = [
    config.appPath,
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'YandexMusic', 'Яндекс Музыка.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'YandexMusic', 'Yandex Music.exe'),
    path.join(process.env.PROGRAMFILES || '', 'YandexMusic', 'Яндекс Музыка.exe'),
  ].filter(Boolean);
  return candidates.find((p) => {
    try { return fs.existsSync(p); } catch { return false; }
  }) || null;
}

async function cdpAlive(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

function appRunning() {
  try {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq Яндекс Музыка.exe', '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    return /Яндекс Музыка\.exe/i.test(out);
  } catch {
    return false;
  }
}

function killApp() {
  try {
    execFileSync('taskkill', ['/F', '/IM', 'Яндекс Музыка.exe'], { stdio: 'ignore', windowsHide: true });
  } catch {}
}

function cleanEnv() {
  const env = Object.assign({}, process.env);
  // Если пульт запускают из другого Electron-приложения, эта переменная
  // заставляет Яндекс Музыку стартовать как Node и сразу закрываться.
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ATTACH_CONSOLE;
  return env;
}

function launchApp(exe, port) {
  const child = spawn(exe, [`--remote-debugging-port=${port}`, '--remote-allow-origins=*'], {
    detached: true,
    stdio: 'ignore',
    cwd: path.dirname(exe),
    env: cleanEnv(),
  });
  child.unref();
}

function ask(question, timeoutMs, defaultYes) {
  if (!process.stdin.isTTY) return Promise.resolve(defaultYes);
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { rl.close(); } catch {}
      resolve(v);
    };
    const timer = setTimeout(() => finish(defaultYes), timeoutMs);
    rl.question(question, (a) => {
      const s = String(a || '').trim().toLowerCase();
      if (!s) return finish(defaultYes);
      finish(s === 'y' || s === 'yes' || s === 'д' || s === 'да' || s === 'r');
    });
  });
}

async function ensureApp(config) {
  const port = config.debugPort || 9222;

  if (await cdpAlive(port)) {
    console.log('• Порт отладки уже открыт — Яндекс Музыка под управлением.');
    return true;
  }

  const exe = findApp(config);
  if (!exe) {
    console.error('\n  Не нашёл Яндекс Музыку.');
    console.error('  Укажите путь к «Яндекс Музыка.exe» в config.json → appPath\n');
    return false;
  }

  if (appRunning()) {
    console.log('\n  Яндекс Музыка запущена без режима отладки — пульт не сможет ею управлять.');
    const restart = await ask('  Перезапустить приложение? [Y/n] (15 сек — да): ', 15000, true);
    if (!restart) {
      console.log('  Ок, продолжаю без управления. Перезапустите приложение вручную:');
      console.log(`  "${exe}" --remote-debugging-port=${port}`);
      return false;
    }
    console.log('  Перезапускаю Яндекс Музыку…');
    killApp();
    await sleep(2500);
  } else {
    console.log('  Запускаю Яндекс Музыку с портом отладки…');
  }

  launchApp(exe, port);

  for (let i = 0; i < 40; i++) {
    await sleep(500);
    if (await cdpAlive(port)) {
      console.log('• Приложение готово.');
      return true;
    }
  }
  console.error('  Не дождался порта отладки. Проверьте, что приложение запустилось.');
  return false;
}

function openBrowser(url) {
  if (process.env.YMR_NO_BROWSER) return;
  try {
    spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch {}
}

(async () => {
  console.log('\n  ── Пульт Яндекс Музыки ──\n');

  const config = loadConfig();
  const ok = await ensureApp(config);

  const srv = await start();
  const ips = lanIps();
  const httpUrl = `http://127.0.0.1:${srv.httpPort}`;

  console.log('');
  console.log('  Компьютер:  ' + httpUrl);
  for (const ip of ips) {
    console.log('  Телефон:    ' + `http://${ip}:${srv.httpPort}`);
  }
  if (srv.httpsPort) {
    for (const ip of ips) {
      console.log('  PWA (https): ' + `https://${ip}:${srv.httpsPort}`);
    }
  } else {
    console.log('');
    console.log('  Чтобы установить приложение на телефон, запустите setup-https.bat');
  }
  if (!ok) {
    console.log('');
    console.log('  ⚠ Приложение не под управлением — открытые страницы будут показывать «нет связи».');
  }
  console.log('');
  console.log('  Остановить: Ctrl+C или закройте это окно.');
  console.log('');

  openBrowser(httpUrl);

  process.on('SIGINT', () => {
    console.log('\n  Останавливаюсь…');
    process.exit(0);
  });
})().catch((e) => {
  console.error('\n  Ошибка запуска:', e.message);
  process.exitCode = 1;
});
