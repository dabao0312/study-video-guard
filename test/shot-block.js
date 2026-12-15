/* 截图：拦截提醒（页面内）与家长面板（弹窗） */

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const EXT = path.resolve(__dirname, '..');
const EXT_NAME = '视频观看记录 · 观察版';
const PORT = 9228;
const PAGE_URL = 'http://127.0.0.1:8123/demo-fun.html';
const OUT_DIR = path.resolve(__dirname, '..', '..', '.temp');
const profile = path.join(os.tmpdir(), 'vw-shot2-' + Date.now());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  const res = await fetch(url);
  return res.json();
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => reject(new Error('连接超时')), 8000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(ws); });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('连接失败')); });
  });
}

function cmd(ws, id, method, params) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(method + ' 超时')), 15000);
    const onMsg = (ev) => {
      let m = null;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener('message', onMsg);
      if (m.error) reject(new Error(m.error.message)); else resolve(m.result);
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
  });
}

(async () => {
  let child = null;
  try {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    child = spawn(EDGE, [
      '--remote-debugging-port=' + PORT,
      '--user-data-dir=' + profile,
      '--load-extension=' + EXT,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      '--window-size=1040,760',
      PAGE_URL
    ], { stdio: 'ignore' });

    for (let i = 0; i < 40; i++) {
      await sleep(500);
      try { await getJson('http://127.0.0.1:' + PORT + '/json/version'); break; } catch (e) { /* wait */ }
    }
    await sleep(4000);

    let extId = null;
    const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
    for (const t of list.filter((x) => x.type === 'service_worker' && /background\.js$/.test(x.url || ''))) {
      try {
        const ws = await connect(t.webSocketDebuggerUrl);
        const r = await cmd(ws, 1, 'Runtime.evaluate', {
          expression: 'chrome.runtime.getManifest().name', returnByValue: true
        });
        ws.close();
        if (r && r.result && r.result.value === EXT_NAME) {
          extId = (t.url.match(/^chrome-extension:\/\/([a-z]+)\//) || [])[1];
          break;
        }
      } catch (e) { /* next */ }
    }
    if (!extId) throw new Error('未找到扩展');

    const page = list.find((t) => t.type === 'page' && (t.url || '').indexOf('demo-fun') >= 0);
    if (!page) throw new Error('页面缺失');
    const pws = await connect(page.webSocketDebuggerUrl);
    await cmd(pws, 2, 'Runtime.evaluate', { expression: 'location.reload()' });

    console.log('等待拦截生效…');
    await sleep(9000);

    const shot1 = await cmd(pws, 3, 'Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT_DIR, 'block-page.png'), Buffer.from(shot1.data, 'base64'));
    pws.close();
    console.log('已保存 block-page.png');

    /* 打开弹窗截图 */
    const ver = await getJson('http://127.0.0.1:' + PORT + '/json/version');
    const bws = await connect(ver.webSocketDebuggerUrl);
    await cmd(bws, 4, 'Target.createTarget', { url: 'chrome-extension://' + extId + '/popup.html' });
    bws.close();

    let popup = null;
    for (let i = 0; i < 12; i++) {
      const l = await getJson('http://127.0.0.1:' + PORT + '/json/list');
      popup = l.find((t) => (t.url || '').indexOf('popup.html') >= 0);
      if (popup) break;
      await sleep(500);
    }
    if (!popup) throw new Error('弹窗未打开');

    const sws = await connect(popup.webSocketDebuggerUrl);
    await sleep(2000);
    await cmd(sws, 5, 'Emulation.setDeviceMetricsOverride', {
      width: 392, height: 700, deviceScaleFactor: 2, mobile: false
    });
    await sleep(600);
    const shot2 = await cmd(sws, 6, 'Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT_DIR, 'block-popup.png'), Buffer.from(shot2.data, 'base64'));
    sws.close();
    console.log('已保存 block-popup.png');
  } catch (e) {
    console.log('截图失败：' + e.message);
    process.exitCode = 1;
  } finally {
    if (child && child.pid) {
      try { execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' }); } catch (e) { /* ignore */ }
    }
    await sleep(800);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
})();