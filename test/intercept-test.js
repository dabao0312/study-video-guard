/* 拦截功能端到端验证
 * 1. 娱乐内容被自动暂停并弹出提醒
 * 2. 后台记录了拦截事件
 * 3. 点「继续播放」后恢复且记录申诉
 * 4. 关闭总开关后不再拦截 */

const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const EXT = path.resolve(__dirname, '..');
const EXT_NAME = '视频观看记录 · 观察版';
const PORT = 9227;
const PAGE_URL = 'http://127.0.0.1:8123/demo-fun.html';
const profile = path.join(os.tmpdir(), 'vw-block-' + Date.now());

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

async function val(ws, id, expression) {
  const r = await evaluate(ws, id, expression);
  return r && r.result ? r.result.value : null;
}

const results = [];
function check(name, ok, extra) {
  results.push({ name, ok: !!ok, extra });
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (ok ? '' : '  ← ' + extra));
}

async function findExt() {
  for (let i = 0; i < 25; i++) {
    let list = [];
    try { list = await getJson('http://127.0.0.1:' + PORT + '/json/list'); } catch (e) { /* wait */ }
    for (const t of list.filter((x) => x.type === 'service_worker' && /background\.js$/.test(x.url || ''))) {
      try {
        const ws = await connect(t.webSocketDebuggerUrl);
        const name = await val(ws, 1, 'chrome.runtime.getManifest().name');
        ws.close();
        if (name === EXT_NAME) {
          return (t.url.match(/^chrome-extension:\/\/([a-z]+)\//) || [])[1];
        }
      } catch (e) { /* next */ }
    }
    await sleep(800);
  }
  return null;
}

async function openPopup(extId) {
  const ver = await getJson('http://127.0.0.1:' + PORT + '/json/version');
  const bws = await connect(ver.webSocketDebuggerUrl);
  await sendCmd(bws, 1, 'Target.createTarget', {
    url: 'chrome-extension://' + extId + '/popup.html'
  });
  bws.close();
  for (let i = 0; i < 12; i++) {
    const l = await getJson('http://127.0.0.1:' + PORT + '/json/list');
    const p = l.find((t) => (t.url || '').indexOf('popup.html') >= 0);
    if (p) return p;
    await sleep(500);
  }
  return null;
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
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      '--window-size=1000,700',
      PAGE_URL
    ], { stdio: 'ignore' });

    let ready = false;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      try { await getJson('http://127.0.0.1:' + PORT + '/json/version'); ready = true; break; } catch (e) { /* wait */ }
    }
    check('浏览器就绪', ready, '启动超时');
    if (!ready) throw new Error('浏览器未启动');

    const extId = await findExt();
    check('扩展已加载', !!extId, '未找到扩展');
    if (!extId) throw new Error('扩展未加载');

    /* 扩展就绪后重载页面，触发内容脚本 */
    let page = null;
    for (let i = 0; i < 10; i++) {
      const l = await getJson('http://127.0.0.1:' + PORT + '/json/list');
      page = l.find((t) => t.type === 'page' && (t.url || '').indexOf('demo-fun') >= 0);
      if (page) break;
      await sleep(400);
    }
    check('娱乐测试页已打开', !!page, '页面缺失');
    if (!page) throw new Error('页面缺失');

    pageWs = await connect(page.webSocketDebuggerUrl);
    await evaluate(pageWs, 10, 'location.reload()');
    await sleep(9000);

    const st = await val(pageWs, 11,
      "(function(){var v=document.querySelector('video');var h=document.getElementById('vw-panel-host');" +
      "return JSON.stringify({hasVideo:!!v,paused:v?v.paused:null,panel:!!h," +
      "title:document.title,shadow:!!(h&&h.shadowRoot)});})()");
    const s = st ? JSON.parse(st) : null;
    console.log('拦截后状态：' + JSON.stringify(s));

    check('娱乐内容被自动暂停', !!(s && s.hasVideo && s.paused === true), 'paused=' + (s && s.paused));
    check('页面上出现提醒面板', !!(s && s.panel && s.shadow), 'panel=' + (s && s.panel));

    const panelText = await val(pageWs, 12,
      "(function(){var h=document.getElementById('vw-panel-host');if(!h||!h.shadowRoot)return '';" +
      "return h.shadowRoot.textContent.replace(/\\s+/g,' ').trim();})()");
    check('提醒面板含暂停提示与继续按钮', !!panelText &&
      panelText.indexOf('已暂停') >= 0 && panelText.indexOf('继续播放') >= 0, String(panelText).slice(0, 80));

    /* 后台是否记录了拦截 */
    const popup = await openPopup(extId);
    check('可打开扩展弹窗', !!popup, '弹窗未打开');
    if (popup) {
      popupWs = await connect(popup.webSocketDebuggerUrl);
      await sleep(1500);
      const blocksRaw = await val(popupWs, 20,
        "chrome.storage.local.get('vw_blocks').then(function(d){return JSON.stringify(d);})");
      let blocks = {};
      try { blocks = JSON.parse(blocksRaw || '{}').vw_blocks || {}; } catch (e) { /* ignore */ }
      const keys = Object.keys(blocks);
      const all = keys.length ? blocks[keys[0]] : [];
      const blockEvent = all.filter((b) => b.action === 'block');
      check('后台记录了拦截事件', blockEvent.length > 0, '事件数 ' + blockEvent.length);
      if (blockEvent.length) {
        console.log('拦截记录：' + JSON.stringify({
          platform: blockEvent[0].platform,
          reason: blockEvent[0].reason,
          title: blockEvent[0].title
        }));
        check('拦截理由已保存', !!blockEvent[0].reason, 'reason 为空');
      }

      const ui = await val(popupWs, 21,
        "(function(){var c=document.getElementById('block-count');var b=document.getElementById('toggle-enforce');" +
        "return JSON.stringify({count:c?c.textContent.trim():'',toggle:b?b.textContent.trim():''});})()");
      const u = ui ? JSON.parse(ui) : null;
      check('弹窗显示拦截统计', !!(u && u.count && u.count.indexOf('0 次') !== 0), 'count=' + (u && u.count));
      check('弹窗显示开关为已开启', !!(u && u.toggle === '已开启'), 'toggle=' + (u && u.toggle));
    }

    /* 点击「继续播放」 */
    const clicked = await val(pageWs, 30,
      "(function(){var h=document.getElementById('vw-panel-host');if(!h||!h.shadowRoot)return 'no-panel';" +
      "var bs=h.shadowRoot.querySelectorAll('button');for(var i=0;i<bs.length;i++){" +
      "if(bs[i].textContent.indexOf('继续播放')>=0){bs[i].click();return 'clicked';}}return 'no-btn';})()");
    check('点击了继续播放', clicked === 'clicked', 'result=' + clicked);

    await sleep(1500);
    const after = await val(pageWs, 31,
      "(function(){var v=document.querySelector('video');var h=document.getElementById('vw-panel-host');" +
      "return JSON.stringify({paused:v?v.paused:null,panel:!!h});})()");
    const a = after ? JSON.parse(after) : null;
    check('申诉后恢复播放', !!(a && a.paused === false), 'paused=' + (a && a.paused));
    check('申诉后提醒面板关闭', !!(a && a.panel === false), 'panel=' + (a && a.panel));

    /* 申诉事件是否入库 */
    if (popupWs) {
      await sleep(1200);
      const raw2 = await val(popupWs, 40,
        "chrome.storage.local.get('vw_blocks').then(function(d){return JSON.stringify(d);})");
      let blocks2 = {};
      try { blocks2 = JSON.parse(raw2 || '{}').vw_blocks || {}; } catch (e) { /* ignore */ }
      const k2 = Object.keys(blocks2);
      const all2 = k2.length ? blocks2[k2[0]] : [];
      check('后台记录了申诉事件', all2.filter((b) => b.action === 'appeal').length > 0, '无申诉记录');
    }

    /* 关闭总开关后不应拦截 */
    if (popupWs) {
      await val(popupWs, 50,
        "chrome.storage.local.set({vw_settings:{enforce:false,strict:false}}).then(function(){return 'ok';})");
      await sleep(800);
    }
    await evaluate(pageWs, 51, 'location.reload()');
    await sleep(9000);
    const off = await val(pageWs, 52,
      "(function(){var v=document.querySelector('video');var h=document.getElementById('vw-panel-host');" +
      "return JSON.stringify({paused:v?v.paused:null,panel:!!h});})()");
    const o = off ? JSON.parse(off) : null;
    check('关闭开关后不再拦截', !!(o && o.paused === false && o.panel === false), JSON.stringify(o));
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