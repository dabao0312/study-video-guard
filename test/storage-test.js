/* background.js 聚合逻辑自测
 * 模拟 chrome.storage，验证：多标签页合并、时长累加、结束后封闭、字段完整。 */

const vm = require('vm');
const fs = require('fs');
const path = require('path');

const code = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');

const store = {};
let messageHandler = null;

const sandbox = {
  console,
  Date,
  URL,
  chrome: {
    runtime: {
      onMessage: { addListener: (fn) => { messageHandler = fn; } },
      onInstalled: { addListener: () => {} }
    },
    storage: {
      local: {
        get: async (k) => {
          const out = {};
          if (typeof k === 'string' && Object.prototype.hasOwnProperty.call(store, k)) {
            out[k] = store[k];
          }
          return out;
        },
        set: async (obj) => { Object.assign(store, obj); }
      }
    }
  }
};
sandbox.globalThis = sandbox;

vm.runInNewContext(code, sandbox);

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond, extra });
}

function dayKey() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

(async () => {
  check('注册了消息监听', typeof messageHandler === 'function', 'handler=' + typeof messageHandler);

  const tabA = { title: '高一物理 · 平抛运动', url: 'https://www.bilibili.com/video/BV1php' };
  const tabB = { title: '英语听力精听', url: 'https://dict.youdao.com/listen' };

  // 同一视频连续三次心跳
  await sandbox.handleTick({ sid: 'a1', host: 'www.bilibili.com', platform: 'B站', kind: 'mixed', delta: 5, title: 'x', url: 'u', muted: false, vdur: 600 }, { tab: tabA });
  await sandbox.handleTick({ sid: 'a1', host: 'www.bilibili.com', platform: 'B站', kind: 'mixed', delta: 5, title: 'x', url: 'u', up: '一数', cat: 'knowledge', muted: false, vdur: 600 }, { tab: tabA });
  await sandbox.handleTick({ sid: 'a1', host: 'www.bilibili.com', platform: 'B站', kind: 'mixed', delta: 5, title: 'x', url: 'u', muted: false, vdur: 600 }, { tab: tabA });

  // 另一个标签页
  await sandbox.handleTick({ sid: 'b1', host: 'dict.youdao.com', platform: 'dict.youdao.com', kind: 'other', delta: 5, title: 'y', url: 'u2', muted: false, vdur: 0 }, { tab: tabB });

  const days = store.vw_days || {};
  const arr = days[dayKey()] || [];

  check('同会话合并为一条', arr.filter((s) => s.sid === 'a1').length === 1, '条数 ' + arr.filter((s) => s.sid === 'a1').length);
  check('总记录数为 2', arr.length === 2, '条数 ' + arr.length);

  const segA = arr.find((s) => s.sid === 'a1');
  check('时长累加到 15 秒', Math.abs(segA.sec - 15) < 0.01, 'sec=' + segA.sec);
  check('标题取自标签页', segA.title === tabA.title, 'title=' + segA.title);
  check('UP 主后续补全', segA.up === '一数', 'up=' + segA.up);
  check('分区后续补全', segA.cat === 'knowledge', 'cat=' + segA.cat);
  check('页面域名记录正确', segA.pageHost === 'bilibili.com', 'pageHost=' + segA.pageHost);
  check('时间戳成对存在', segA.start > 0 && segA.end >= segA.start, 'start/end 异常');
  check('默认未封闭', segA.closed === false, 'closed=' + segA.closed);

  // 结束会话
  await sandbox.handleEnd({ sid: 'a1' }, { tab: tabA });
  const after = (store.vw_days[dayKey()] || []).find((s) => s.sid === 'a1');
  check('结束后标记封闭', after.closed === true, 'closed=' + after.closed);

  // 结束未知会话不应报错
  let threw = false;
  try {
    await sandbox.handleEnd({ sid: 'nope' }, { tab: tabA });
  } catch (e) { threw = true; }
  check('结束未知会话不抛错', !threw, 'threw');

  // 并发写入不应丢失
  await Promise.all([
    sandbox.handleTick({ sid: 'c1', host: 'a.com', platform: 'a.com', kind: 'other', delta: 5 }, { tab: { title: 'c1', url: 'https://a.com/1' } }),
    sandbox.handleTick({ sid: 'c2', host: 'b.com', platform: 'b.com', kind: 'other', delta: 5 }, { tab: { title: 'c2', url: 'https://b.com/1' } }),
    sandbox.handleTick({ sid: 'c3', host: 'c.com', platform: 'c.com', kind: 'other', delta: 5 }, { tab: { title: 'c3', url: 'https://c.com/1' } })
  ]);
  const finalArr = store.vw_days[dayKey()] || [];
  const cIds = finalArr.filter((s) => ['c1', 'c2', 'c3'].indexOf(s.sid) >= 0);
  check('并发写入不丢记录', cIds.length === 3, '仅写入 ' + cIds.length + ' 条');

  let pass = 0;
  for (const r of results) {
    if (r.ok) pass++;
    console.log((r.ok ? 'PASS' : 'FAIL') + '  ' + r.name + (r.ok ? '' : '  ← ' + r.extra));
  }
  console.log('\n' + pass + ' / ' + results.length + ' 项通过');
  process.exit(pass === results.length ? 0 : 1);
})();