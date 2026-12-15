/* 端到端回归：学习内容页面不应被拦截
 * 场景来自真实误判：B 站高一数学必修一同步全集。 */

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const EXT = path.resolve(__dirname, '..');
const EXT_NAME = '视频观看记录 · 观察版';
const PORT = 9229;
const PAGE_URL = 'http://127.0.0.1:8123/demo-study.html';
const profile = path.join(os.tmpdir(), 'vw-study-' + Date.now());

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

function evaluate(ws, id, expression) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('求值超时')), 15000);
    const onMsg = (ev) => {
      let m = null;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener('message', onMsg);
      resolve(m.result);
    };
    ws.addEventListener('message', onMsg);
    ws.send(JSON.stringify({
      id, method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true }
    }));
  });
}

async function val(ws, id, expression) {
  const r = await evaluate(ws, id, expression);
  return r && r.result ? r.result.value : null;
}

const results = [];
function check(name, ok, extra) {
  results.push({ name, ok: !!ok, extra });
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (ok ? '' : '  ← ' + extra));
}

(async () => {
  let child = null;
  let pageWs = null;
  try {
    child = spawn(EDGE, [
      '--remote-debugging-port=' + PORT,
      '--user-data-dir=' + profile,
      '--load-extension=' + EXT,
      '--no-first-run', '--no-default-browser-check', '--disable-sync',
      '--window-size=1000,700',
      PAGE_URL
    ], { stdio: 'ignore' });

    let ready = false;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      try { await getJson('http://127.0.0.1:' + PORT + '/json/version'); ready = true; break; } catch (e) { /* wait */ }
    }
    check('浏览器就绪', ready, '启动超时');
    if (!ready) throw new Error('未启动');

    /* 等扩展注册 */
    let extOk = false;
    for (let i = 0; i < 25 && !extOk; i++) {
      try {
        const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
        for (const t of list.filter((x) => x.type === 'service_worker' && /background\.js$/.test(x.url || ''))) {
          const ws = await connect(t.webSocketDebuggerUrl);
          const name = await val(ws, 1, 'chrome.runtime.getManifest().name');
          ws.close();
          if (name === EXT_NAME) { extOk = true; break; }
        }
      } catch (e) { /* retry */ }
      if (!extOk) await sleep(800);
    }
    check('扩展已加载', extOk, '未找到扩展');

    let page = null;
    for (let i = 0; i < 10; i++) {
      const l = await getJson('http://127.0.0.1:' + PORT + '/json/list');
      page = l.find((t) => t.type === 'page' && (t.url || '').indexOf('demo-study') >= 0);
      if (page) break;
      await sleep(400);
    }
    check('学习测试页已打开', !!page, '页面缺失');

    pageWs = await connect(page.webSocketDebuggerUrl);
    await evaluate(pageWs, 10, 'location.reload()');
    await sleep(9000);

    const st = await val(pageWs, 11,
      "(function(){var v=document.querySelector('video');var h=document.getElementById('vw-panel-host');" +
      "return JSON.stringify({paused:v?v.paused:null,panel:!!h,title:document.title});})()");
    const s = st ? JSON.parse(st) : null;
    console.log('学习页状态：' + JSON.stringify(s));

    check('数学课页面未被暂停', !!(s && s.paused === false), 'paused=' + (s && s.paused));
    check('没有弹出拦截提示', !!(s && s.panel === false), 'panel=' + (s && s.panel));
    check('标题判定依据正确', !!(s && s.title.indexOf('高一数学') >= 0), s && s.title);
  } catch (e) {
    check('验证过程无异常', false, e.message);
  } finally {
    try { if (pageWs) pageWs.close(); } catch (e) { /* ignore */ }
    if (child && child.pid) {
      try { execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' }); } catch (e) { /* ignore */ }
    }
    await sleep(800);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }

  const pass = results.filter((r) => r.ok).length;
  console.log('\n' + pass + ' / ' + results.length + ' 项通过');
  process.exit(pass === results.length ? 0 : 1);
})();