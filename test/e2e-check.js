/* 端到端验证：独立配置启动 Edge → 加载扩展 → 打开测试页 →
 * 精确定位本扩展的 service worker → 读取真实写入的记录 → 检查弹窗渲染 */

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const EXT = path.resolve(__dirname, '..');
const EXT_NAME = '视频观看记录 · 观察版';
const PORT = 9225;
const DEMO = 'http://127.0.0.1:8123/demo.html';
const profile = path.join(os.tmpdir(), 'vw-e2e-' + Date.now());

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
      id,
      method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true }
    }));
  });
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

/* 在多个扩展 SW 中找到本扩展，返回 { target, id } */
async function findOurWorker(rounds, idBase) {
  for (let i = 0; i < rounds; i++) {
    let list = [];
    try { list = await getJson('http://127.0.0.1:' + PORT + '/json/list'); } catch (e) { /* wait */ }
    const candidates = list.filter((t) =>
      t.type === 'service_worker' && /^chrome-extension:\/\//.test(t.url || '') &&
      /background\.js$/.test(t.url || ''));
    for (const c of candidates) {
      const id = (c.url.match(/^chrome-extension:\/\/([a-z]+)\//) || [])[1];
      try {
        const ws = await connect(c.webSocketDebuggerUrl);
        const r = await evaluate(ws, idBase + 1, 'chrome.runtime.getManifest().name');
        ws.close();
        const name = r && r.result && r.result.value;
        if (name === EXT_NAME) return { target: c, id };
      } catch (e) { /* 试下一个 */ }
    }
    await sleep(800);
  }
  return null;
}

(async () => {
  let child = null;
  try {
    child = spawn(EDGE, [
      '--remote-debugging-port=' + PORT,
      '--user-data-dir=' + profile,
      '--load-extension=' + EXT,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      '--window-size=1000,700',
      DEMO
    ], { stdio: 'ignore' });

    let ready = false;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      try { await getJson('http://127.0.0.1:' + PORT + '/json/version'); ready = true; break; } catch (e) { /* wait */ }
    }
    check('浏览器调试端口就绪', ready, '启动超时');
    if (!ready) throw new Error('浏览器未启动');

    /* 精确定位本扩展 */
    const found = await findOurWorker(25, 1000);
    check('扩展已加载且可识别', !!found, '未找到名为「' + EXT_NAME + '」的 service worker');
    if (!found) throw new Error('扩展未加载');

    const extId = found.id;
    console.log('扩展 ID：' + extId);

    /* 扩展就绪后重载页面，确保内容脚本注入 */
    const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
    const page = list.find((t) => t.type === 'page' && (t.url || '').indexOf('8123') >= 0);
    check('测试页已打开', !!page, '未找到 demo 页面');

    if (page) {
      const pws = await connect(page.webSocketDebuggerUrl);
      await evaluate(pws, 10, 'location.reload()');
      await sleep(4000);
      const st = await evaluate(pws, 11,
        "(function(){var v=document.querySelector('video');return JSON.stringify({hasVideo:!!v,paused:v?v.paused:null,ready:v?v.readyState:null,ct:v?Math.round(v.currentTime):null});})()");
      const vs = st && st.result && st.result.value ? JSON.parse(st.result.value) : null;
      console.log('页面视频状态：' + JSON.stringify(vs));
      check('测试页视频存在且在播放', vs && vs.hasVideo && vs.paused === false, '状态 ' + JSON.stringify(vs));
      pws.close();
    }

    console.log('等待心跳上报…');
    await sleep(13000);

    /* 通过弹窗页面读取存储并检查渲染 */
    const ver = await getJson('http://127.0.0.1:' + PORT + '/json/version');
    const bws = await connect(ver.webSocketDebuggerUrl);
    let popupId = null;
    try {
      const r = await sendCmd(bws, 5000, 'Target.createTarget', {
        url: 'chrome-extension://' + extId + '/popup.html'
      });
      popupId = r && r.targetId;
    } catch (e) {
      console.log('创建弹窗标签失败：' + e.message);
    }
    bws.close();
    check('弹窗页面可打开', !!popupId, '创建标签页失败');

    let popupTarget = null;
    for (let i = 0; i < 10; i++) {
      const l = await getJson('http://127.0.0.1:' + PORT + '/json/list');
      popupTarget = l.find((t) => t.type === 'page' && (t.url || '').indexOf('popup.html') >= 0);
      if (popupTarget) break;
      await sleep(500);
    }

    if (popupTarget) {
      await sleep(2500);
      const pws = await connect(popupTarget.webSocketDebuggerUrl);

      const raw = await evaluate(pws, 3600,
        "chrome.storage.local.get('vw_days').then(function(d){return JSON.stringify(d);})");
      let data = {};
      try { data = JSON.parse((raw && raw.result && raw.result.value) || '{}'); } catch (e) { /* ignore */ }
      const days = data.vw_days || {};
      const keys = Object.keys(days);
      check('已写入观看记录', keys.length > 0, '没有任何日期数据');

      if (keys.length) {
        const segs = days[keys[0]] || [];
        check('记录到至少一个观看片段', segs.length > 0, '片段数为 0');
        if (segs.length) {
          const s = segs[0];
          check('片段包含页面标题', !!(s.title && s.title.length), 'title 为空');
          check('片段累计播放时长 > 3 秒', (s.sec || 0) > 3, 'sec=' + s.sec);
          check('片段记录来源域名', !!s.host, 'host 为空');
          console.log('\n实际写入示例：');
          console.log(JSON.stringify({
            title: s.title, host: s.host, platform: s.platform,
            kind: s.kind, sec: s.sec, ticks: s.ticks
          }, null, 2));
        }
      }

      const r2 = await evaluate(pws, 3601,
        "(function(){var t=document.getElementById('total');var bars=document.querySelectorAll('.bar').length;" +
        "var rows=document.querySelectorAll('.row').length;" +
        "return JSON.stringify({total:t?t.textContent.trim():'MISSING',bars:bars,rows:rows});})()");
      pws.close();
      const ui = r2 && r2.result && r2.result.value ? JSON.parse(r2.result.value) : null;
      console.log('\n弹窗渲染：' + JSON.stringify(ui));
      check('弹窗显示总时长', !!(ui && ui.total && ui.total !== 'MISSING' && ui.total.indexOf('0秒') !== 0), 'total=' + (ui && ui.total));
      check('弹窗渲染平台汇总', !!(ui && ui.bars > 0), 'bars=' + (ui && ui.bars));
      check('弹窗渲染明细', !!(ui && ui.rows > 0), 'rows=' + (ui && ui.rows));
    }
  } catch (e) {
    check('验证过程无异常', false, e.message);
  } finally {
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