/* B站分区读取范围测试
 * 核心回归点：分区只能从"视频信息区"读取，禁止全页搜索，
 * 否则顶部导航的「游戏中心」/v/game/ 会被误当成当前视频的分区。 */

const vm = require('vm');
const fs = require('fs');
const path = require('path');

const code = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

let currentScopes = [];
const seenSelectors = [];

function makeLink(href) {
  return { getAttribute: () => href };
}
function makeScope(links) {
  return { querySelectorAll: (sel) => (sel.indexOf('/v/') >= 0 ? links : []) };
}

const sandbox = {
  console: { log: () => {} },
  Date, Math, URL,
  setInterval: () => 0,
  setTimeout: () => 0,
  clearInterval: () => {},
  addEventListener: () => {},
  location: { href: 'https://www.bilibili.com/video/BV1x', hostname: 'www.bilibili.com' },
  document: {
    title: 'x',
    querySelector: () => null,
    querySelectorAll: (sel) => {
      seenSelectors.push(sel);
      if (sel.indexOf('.video-info') >= 0 || sel.indexOf('.video-tag') >= 0 ||
        sel.indexOf('.video-desc') >= 0) {
        return currentScopes;
      }
      return [];
    },
    addEventListener: () => {},
    documentElement: {}
  },
  chrome: { runtime: { sendMessage: () => {} } },
  MutationObserver: class { observe() {} disconnect() {} }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

vm.runInNewContext(code, sandbox);

const biliCat = sandbox.__vwBiliCat;
if (typeof biliCat !== 'function') {
  console.error('未取到 biliCategory 函数');
  process.exit(1);
}

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond, extra: extra || '' });
}

let r;

/* 1. 视频信息区有知识区链接 */
currentScopes = [makeScope([makeLink('//www.bilibili.com/v/knowledge/')])];
r = biliCat();
check('读取视频信息区内的分区', r === 'knowledge', '得到 ' + JSON.stringify(r));

/* 2. 视频信息区缺失：返回空，而不是退回全页搜索 */
currentScopes = [];
r = biliCat();
check('信息区缺失时返回空（不再全页搜索）', r === '', '得到 ' + JSON.stringify(r));

/* 3. 信息区有多个分区链接 */
currentScopes = [makeScope([makeLink('/v/douga/'), makeLink('/v/game/')])];
r = biliCat();
check('多个分区按序拼接', r === 'douga/game', '得到 ' + JSON.stringify(r));

/* 4. 信息区存在但无分区链接 */
currentScopes = [makeScope([])];
r = biliCat();
check('信息区无分区链接时返回空', r === '', '得到 ' + JSON.stringify(r));

/* 5. 确认没有对全页执行 a[href*="/v/"] 搜索 */
const globalSearch = seenSelectors.some((s) => s === 'a[href*="/v/"]');
check('未使用全页分区搜索', !globalSearch, '出现过的选择器：' + seenSelectors.join(' | '));

/* 6. 模拟导航栏链接污染场景：导航在 scope 之外，不应被读取 */
currentScopes = [makeScope([makeLink('//www.bilibili.com/v/knowledge/')])];
/* 导航链接 /v/game/ 不在任何 scope 里，永远不会被查询到 */
r = biliCat();
check('导航栏的 game 链接不会混入分区', r.indexOf('game') < 0, '得到 ' + JSON.stringify(r));

let pass = 0;
for (const item of results) {
  if (item.ok) pass++;
  console.log((item.ok ? 'PASS' : 'FAIL') + '  ' + item.name + (item.ok ? '' : '  ← ' + item.extra));
}
console.log('\n' + pass + ' / ' + results.length + ' 项通过');
process.exit(pass === results.length ? 0 : 1);