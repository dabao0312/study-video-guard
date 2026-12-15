/* 判定规则单元测试
 * 用高一物化生的真实场景压测 classify，重点防止误伤学习内容。
 * 用法：node test/classify-test.js */

const vm = require('vm');
const fs = require('fs');
const path = require('path');

const code = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

const sandbox = {
  console: { log: () => {} },
  Date,
  Math,
  URL,
  setInterval: () => 0,
  setTimeout: () => 0,
  clearInterval: () => {},
  addEventListener: () => {},
  location: { href: 'https://example.com/', hostname: 'example.com' },
  document: {
    title: '',
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    documentElement: {}
  },
  chrome: { runtime: { sendMessage: () => {} } },
  MutationObserver: class { observe() {} disconnect() {} }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

vm.runInNewContext(code, sandbox);

const classify = sandbox.__vwClassify;
if (typeof classify !== 'function') {
  console.error('未取到 classify 函数');
  process.exit(1);
}

/* [场景说明, 输入, 期望判定] */
const cases = [
  /* 必须放行的学习内容 */
  ['化学实验演示', {
    platform: 'B站', host: 'bilibili.com', title: '高锰酸钾制取氧气实验演示', url: 'https://www.bilibili.com/video/BV1a', cat: ''
  }, 'study'],
  ['物理打点计时器', {
    platform: 'B站', host: 'bilibili.com', title: '打点计时器实验 逐差法求加速度', url: 'https://www.bilibili.com/video/BV1b', cat: ''
  }, 'study'],
  ['生物细胞动画', {
    platform: 'B站', host: 'bilibili.com', title: '细胞有丝分裂3D动画演示', url: 'https://www.bilibili.com/video/BV1c', cat: ''
  }, 'study'],
  ['数学专题课', {
    platform: 'B站', host: 'bilibili.com', title: '高中数学 导数专题 一轮复习', url: 'https://www.bilibili.com/video/BV1d', cat: 'knowledge'
  }, 'study'],
  ['B站知识区', {
    platform: 'B站', host: 'bilibili.com', title: '一个不太起眼的视频', url: 'https://www.bilibili.com/video/BV1e', cat: 'knowledge'
  }, 'study'],
  ['英语精听', {
    platform: 'B站', host: 'bilibili.com', title: '英语听力精听 每天10分钟', url: 'https://www.bilibili.com/video/BV1f', cat: ''
  }, 'study'],
  ['学习平台放行', {
    platform: '超星学习通', host: 'mooc1.chaoxing.com', title: '第三讲 混凝土强度检测', url: 'https://mooc1.chaoxing.com/x', cat: ''
  }, 'study'],
  ['教育机构域名', {
    platform: 'school.edu.cn', host: 'www.school.edu.cn', title: 'Live Class Replay 2026', url: 'https://www.school.edu.cn/a', cat: ''
  }, 'study'],
  ['数学课遇到脏分区数据', {
    platform: 'B站', host: 'bilibili.com',
    title: '【全190集】【高中数学】高一数学必修一同步全集 2026新版 人教A版 新教材_哔哩哔哩_bilibili',
    url: 'https://www.bilibili.com/video/BV1math', cat: 'game'
  }, 'study'],
  ['无课程词的游戏区视频', {
    platform: 'B站', host: 'bilibili.com', title: '第五人格', url: 'https://www.bilibili.com/video/BV1game2', cat: 'game'
  }, 'fun'],

  /* 必须拦下的娱乐内容 */
  ['番剧', {
    platform: 'B站', host: 'bilibili.com', title: '【番剧】这个夏天有点甜 第3话', url: 'https://www.bilibili.com/bangumi/play/ep1', cat: ''
  }, 'fun'],
  ['番剧演示干扰词', {
    platform: 'B站', host: 'bilibili.com', title: '测试番剧 · 娱乐内容演示', url: 'https://127.0.0.1/x', cat: ''
  }, 'fun'],
  ['鬼畜', {
    platform: 'B站', host: 'bilibili.com', title: '鬼畜全明星 第12期', url: 'https://www.bilibili.com/video/BV1g', cat: ''
  }, 'fun'],
  ['游戏集锦', {
    platform: 'B站', host: 'bilibili.com', title: '王者荣耀五杀集锦', url: 'https://www.bilibili.com/video/BV1h', cat: ''
  }, 'fun'],
  ['游戏区', {
    platform: 'B站', host: 'bilibili.com', title: '随便看看', url: 'https://www.bilibili.com/video/BV1i', cat: 'game'
  }, 'fun'],
  ['抖音', {
    platform: '抖音', host: 'douyin.com', title: '随便一个视频', url: 'https://www.douyin.com/video/1', cat: ''
  }, 'fun'],
  ['爱奇艺', {
    platform: '爱奇艺', host: 'iqiyi.com', title: '电视剧第一集', url: 'https://www.iqiyi.com/v_1.html', cat: ''
  }, 'fun'],
  ['B站首页推荐流', {
    platform: 'B站', host: 'bilibili.com', title: '哔哩哔哩 (゜-゜)つロ 干杯~', url: 'https://www.bilibili.com/', cat: ''
  }, 'fun'],
  ['我的世界动画', {
    platform: 'B站', host: 'bilibili.com', title: '我的世界动画短片', url: 'https://www.bilibili.com/video/BV1j', cat: ''
  }, 'fun'],

  /* 无法判断的灰区（标准模式放行，严格模式拦截） */
  ['平抛运动探究', {
    platform: 'B站', host: 'bilibili.com', title: '探究平抛运动的规律', url: 'https://www.bilibili.com/video/BV1k', cat: ''
  }, 'study'],
  ['纪录片', {
    platform: 'B站', host: 'bilibili.com', title: '地球脉动 第一集', url: 'https://www.bilibili.com/video/BV1l', cat: ''
  }, 'unknown'],
  ['普通网页', {
    platform: '127.0.0.1', host: '127.0.0.1', title: '测试视频 本地演示页', url: 'http://127.0.0.1:8123/a.html', cat: ''
  }, 'unknown']
];

let pass = 0;
for (const item of cases) {
  const label = item[0];
  const input = item[1];
  const expect = item[2];
  let result;
  try {
    result = classify(input);
  } catch (e) {
    console.log('FAIL  ' + label + '  ← 抛错 ' + e.message);
    continue;
  }
  const ok = result.verdict === expect;
  if (ok) pass++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + label + ' → ' + result.verdict +
    (ok ? '' : '（期望 ' + expect + '，理由：' + result.reason + '）'));
}

console.log('\n' + pass + ' / ' + cases.length + ' 项通过');
process.exit(pass === cases.length ? 0 : 1);