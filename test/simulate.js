/* content.js 核心逻辑自测（不依赖浏览器）
 * 用最小 mock 模拟 video 元素、时间推进、扩展消息通道，
 * 验证：静默页不上报、播放上报、暂停结束、换页切段。 */

const vm = require('vm');
const fs = require('fs');
const path = require('path');

const code = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

let now = 1700000000000;
const RealDate = Date;
class FakeDate extends RealDate {
  constructor(...a) { if (a.length === 0) super(now); else super(...a); }
  static now() { return now; }
}

const messages = [];
// 初始给一个「存在但暂停」的 video，让 content.js 走正常启动路径
let videos = [{
  paused: true, ended: false, readyState: 3, currentTime: 0, muted: false, duration: 600,
  getBoundingClientRect: () => ({ width: 640, height: 360 })
}];
const timers = [];
const docListeners = {};
const winListeners = {};

const sandbox = {
  console,
  Date: FakeDate,
  Math,
  URL,
  setInterval: (fn) => { timers.push(fn); return 1; },
  setTimeout: () => 0,
  clearInterval: () => {},
  addEventListener: (t, fn) => { winListeners[t] = fn; },
  location: { href: 'https://www.bilibili.com/video/BV1xx', hostname: 'www.bilibili.com' },
  document: {
    title: '测试视频 · B站',
    querySelectorAll: (sel) => (sel === 'video' ? videos : []),
    querySelector: (sel) => (sel === 'video' ? (videos[0] || null) : null),
    addEventListener: (t, fn) => { docListeners[t] = fn; },
    documentElement: {}
  },
  window: null,
  chrome: {
    runtime: {
      sendMessage: (m, cb) => { messages.push(m); if (cb) cb(); },
      lastError: null
    }
  },
  MutationObserver: class { observe() {} disconnect() {} }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

vm.runInNewContext(code, sandbox);

function tick() { timers.forEach((fn) => fn()); }

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond, extra });
}

/* 1. 没有 video 时不应上报 */
tick();
check('静止页面不上报', messages.length === 0, '收到 ' + messages.length + ' 条');

/* 2. 开始播放 → 应产生一条 tick */
videos = [{
  paused: false, ended: false, readyState: 3, currentTime: 0, muted: false, duration: 600,
  getBoundingClientRect: () => ({ width: 640, height: 360 })
}];
now += 5000;
tick();
const t1 = messages.filter((m) => m.type === 'tick');
check('播放时上报 tick', t1.length === 1, 'tick 数 ' + t1.length);
if (t1.length) {
  check('首条 tick 带平台识别', t1[0].platform === 'B站', 'platform=' + t1[0].platform);
  check('首条 tick 分类为 mixed', t1[0].kind === 'mixed', 'kind=' + t1[0].kind);
  check('首条 tick 时长约 5 秒', Math.abs(t1[0].delta - 5) < 0.01, 'delta=' + t1[0].delta);
}

/* 3. 连续播放 20 秒 → 累计时长应递增 */
now += 20000;
tick();
const t2 = messages.filter((m) => m.type === 'tick');
check('长时间间隔按墙钟补算', t2.length === 2 && Math.abs(t2[1].delta - 20) < 0.01, 'delta=' + (t2[1] && t2[1].delta));

/* 4. 暂停 → 应发 end 并停止上报 */
videos[0].paused = true;
now += 5000;
tick();
const ends = messages.filter((m) => m.type === 'end');
check('暂停后发送 end', ends.length === 1, 'end 数 ' + ends.length);

const before = messages.length;
now += 5000;
tick();
check('暂停后不再上报', messages.length === before, '新增 ' + (messages.length - before));

/* 5. 恢复播放 → 生成新的会话 id */
videos[0].paused = false;
now += 5000;
tick();
const t3 = messages.filter((m) => m.type === 'tick');
check('恢复播放产生新会话', t3.length === 3 && t3[2].sid !== t3[1].sid, 'sid 是否变化');

/* 6. 换页（SPA 跳转）→ 先 end 旧段，再开新段 */
sandbox.location.href = 'https://www.bilibili.com/video/BV2yy';
now += 5000;
tick();
const ends2 = messages.filter((m) => m.type === 'end');
check('换页关闭旧段', ends2.length === 2, 'end 数 ' + ends2.length);
const t4 = messages.filter((m) => m.type === 'tick');
check('换页开启新段', t4.length === 4 && t4[3].sid !== t3[2].sid, 'sid 是否变化');

/* 7. 休眠保护：一次超长间隔不应把时长算成几百秒 */
now += 600000;
tick();
const t5 = messages.filter((m) => m.type === 'tick');
check('超长间隔被限幅', t5[4] && t5[4].delta <= 90, 'delta=' + (t5[4] && t5[4].delta));

/* 8. 广告小窗：不记录、不判定 */
const tickBeforeAd = messages.filter((m) => m.type === 'tick').length;
videos = [{
  paused: false, ended: false, readyState: 3, currentTime: 5, muted: true, duration: 12,
  getBoundingClientRect: () => ({ width: 100, height: 70 })
}];
now += 5000;
tick();
const tickAfterAd = messages.filter((m) => m.type === 'tick').length;
check('广告小窗不上报', tickAfterAd === tickBeforeAd, '新增 ' + (tickAfterAd - tickBeforeAd) + ' 条 tick');

/* 9. 主视频恢复后继续记录 */
videos = [{
  paused: false, ended: false, readyState: 3, currentTime: 30, muted: false, duration: 600,
  getBoundingClientRect: () => ({ width: 640, height: 360 })
}];
now += 5000;
tick();
check('主视频恢复后继续记录',
  messages.filter((m) => m.type === 'tick').length === tickAfterAd + 1, '未新增 tick');

/* 10. 主视频与广告同时播放时取主视频 */
videos = [
  {
    paused: false, ended: false, readyState: 3, currentTime: 40, muted: true, duration: 12,
    getBoundingClientRect: () => ({ width: 100, height: 70 })
  },
  {
    paused: false, ended: false, readyState: 3, currentTime: 40, muted: false, duration: 600,
    getBoundingClientRect: () => ({ width: 640, height: 360 })
  }
];
now += 5000;
tick();
const lastTick = messages.filter((m) => m.type === 'tick').pop();
check('同时播放时只取主视频', lastTick && lastTick.muted === false, 'muted=' + (lastTick && lastTick.muted));

/* ---------- 输出 ---------- */

let pass = 0;
for (const r of results) {
  if (r.ok) pass++;
  console.log((r.ok ? 'PASS' : 'FAIL') + '  ' + r.name + (r.ok ? '' : '  ← ' + r.extra));
}
console.log('\n' + pass + ' / ' + results.length + ' 项通过');
process.exit(pass === results.length ? 0 : 1);