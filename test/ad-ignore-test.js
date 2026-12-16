/* 端到端：主视频与广告小窗并存时，只拦主视频、忽略广告 */

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const EXT = path.resolve(__dirname, '..');
const EXT_NAME = '视频观看记录 · 观察版';
const PORT = 9230;
const PAGE_URL = 'http://127.0.0.1:8123/demo-ad.html';
const profile = path.join(os.tmpdir(), 'vw-ad-' + Date.now());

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

function sendCmd(ws, id, method, params) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('命令超时')), 12000);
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

const results = [];
function check(name, ok, extra) {
  results.push({ name, ok: !!ok, extra });
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (ok ? '' : '  ← ' + extra));
}

(async () => {
  let child = null;
  let pageWs = null;
  let popupWs = null;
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

    let extId = null;
    for (let i = 0; i < 25 && !extId; i++) {
      try {
        const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
        for (const t of list.filter((x) => x.type === 'service_worker' && /background\.js$/.test(x.url || ''))) {
          const ws = await connect(t.webSocketDebuggerUrl);
          const name = await val(ws, 1, 'chrome.runtime.getManifest().name');
          ws.close();
          if (name === EXT_NAME) {
            extId = (t.url.match(/^chrome-extension:\/\/([a-z]+)\//) || [])[1];
            break;
          }
        }
      } catch (e) { /* retry */ }
      if (!extId) await sleep(800);
    }
    check('扩展已加载', !!extId, '未找到扩展');

    let page = null;
    for (let i = 0; i < 10; i++) {
      const l = await getJson('http://127.0.0.1:' + PORT + '/json/list');
      page = l.find((t) => t.type === 'page' && (t.url || '').indexOf('demo-ad') >= 0);
      if (page) break;
      await sleep(400);
    }
    check('测试页已打开', !!page, '页面缺失');

    pageWs = await connect(page.webSocketDebuggerUrl);
    await evaluate(pageWs, 10, 'location.reload()');
    await sleep(9000);

    const st = await val(pageWs, 11,
      "(function(){var m=document.getElementById('main');var a=document.getElementById('ad');" +
      "var h=document.getElementById('vw-panel-host');" +
      "return JSON.stringify({mainPaused:m?m.paused:null,adPaused:a?a.paused:null,panel:!!h});})()");
    const s = st ? JSON.parse(st) : null;
    console.log('页面状态：' + JSON.stringify(s));

    check('主视频（娱乐内容）被暂停', !!(s && s.mainPaused === true), 'mainPaused=' + (s && s.mainPaused));
    check('广告小窗未被触碰', !!(s && s.adPaused === false), 'adPaused=' + (s && s.adPaused));
    check('拦截提醒面板已出现', !!(s && s.panel === true), 'panel=' + (s && s.panel));

    /* 记录取自主视频而非广告（主视频非静音、广告静音） */
    const ver = await getJson('http://127.0.0.1:' + PORT + '/json/version');
    const bws = await connect(ver.webSocketDebuggerUrl);
    await sendCmd(bws, 20, 'Target.createTarget', {
      url: 'chrome-extension://' + extId + '/popup.html'
    });
    bws.close();
    let popup = null;
    for (let i = 0; i < 12; i++) {
      const l = await getJson('http://127.0.0.1:' + PORT + '/json/list');
      popup = l.find((t) => (t.url || '').indexOf('popup.html') >= 0);
      if (popup) break;
      await sleep(500);
    }
    check('弹窗可打开', !!popup, '弹窗未打开');

    if (popup) {
      popupWs = await connect(popup.webSocketDebuggerUrl);
      await sleep(1500);
      const raw = await val(popupWs, 30,
        "chrome.storage.local.get(['vw_days','vw_blocks']).then(function(d){return JSON.stringify(d);})");
      let data = {};
      try { data = JSON.parse(raw || '{}'); } catch (e) { /* ignore */ }

      const dayKeys = Object.keys(data.vw_days || {});
      const segs = dayKeys.length ? (data.vw_days[dayKeys[0]] || []) : [];
      const sumSec = (arr) => arr.reduce((a, x) => a + (x.sec || 0), 0);
      check('主视频播放时页面被记录', sumSec(segs) > 3, 'sec 合计 ' + sumSec(segs));

      /* 主视频已暂停，只剩广告小窗在播：时长不应继续增长 */
      const secBefore = sumSec(segs);
      await sleep(7000);
      const raw2 = await val(popupWs, 31,
        "chrome.storage.local.get('vw_days').then(function(d){return JSON.stringify(d);})");
      let data2 = {};
      try { data2 = JSON.parse(raw2 || '{}'); } catch (e) { /* ignore */ }
      const segs2 = dayKeys.length && data2.vw_days ? (data2.vw_days[dayKeys[0]] || []) : [];
      const secAfter = sumSec(segs2);
      check('只剩广告在播时不再计时', Math.abs(secAfter - secBefore) < 1,
        'sec ' + secBefore + ' → ' + secAfter);

      const blockKeys = Object.keys(data.vw_blocks || {});
      const blocks = blockKeys.length ? (data.vw_blocks[blockKeys[0]] || []) : [];
      check('拦截事件已入库', blocks.some((b) => b.action === 'block'), '无 block 记录');
    }

    /* 申诉后只有主视频恢复，广告不受影响 */
    const clicked = await val(pageWs, 40,
      "(function(){var h=document.getElementById('vw-panel-host');if(!h||!h.shadowRoot)return 'no-panel';" +
      "var bs=h.shadowRoot.querySelectorAll('button');for(var i=0;i<bs.length;i++){" +
      "if(bs[i].textContent.indexOf('继续播放')>=0){bs[i].click();return 'clicked';}}return 'no-btn';})()");
    check('点击继续播放', clicked === 'clicked', 'result=' + clicked);

    await sleep(1500);
    const after = await val(pageWs, 41,
      "(function(){var m=document.getElementById('main');var a=document.getElementById('ad');" +
      "return JSON.stringify({mainPaused:m?m.paused:null,adPaused:a?a.paused:null});})()");
    const a2 = after ? JSON.parse(after) : null;
    check('申诉后主视频恢复播放', !!(a2 && a2.mainPaused === false), 'mainPaused=' + (a2 && a2.mainPaused));
    check('广告小窗全程未受影响', !!(a2 && a2.adPaused === false), 'adPaused=' + (a2 && a2.adPaused));
  } catch (e) {
    check('验证过程无异常', false, e.message);
  } finally {
    try { if (pageWs) pageWs.close(); } catch (e) { /* ignore */ }
    try { if (popupWs) popupWs.close(); } catch (e) { /* ignore */ }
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