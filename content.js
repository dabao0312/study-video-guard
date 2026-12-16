/* 视频观看记录 · 阶段 1
 * 记录 + 规则判定 + 拦截（暂停并提醒）
 * 不截屏、不上传；判定依据全部来自页面本身的确定性信息。 */

(() => {
  'use strict';
  if (window.__vwInjected) return;
  window.__vwInjected = true;

  const HEARTBEAT_MS = 5000;
  const MAX_GAP_S = 90;
  const META_TTL_MS = 30000;
  const ALLOW_MIN = 30;
  const GUARD_MS = 1500;

  const host = (location.hostname || '').replace(/^www\./, '');
  const platform = detectPlatform(host);
  const kind = platformKind(platform);
  const isTop = (() => { try { return window.top === window; } catch (e) { return false; } })();

  let settings = { enforce: true, strict: false };
  let configReady = false;
  let allowList = [];
  const blockedKeys = new Set();
  let lastGuardAt = 0;
  let panelHost = null;

  let started = false;
  let sid = null;
  let lastTs = 0;
  let lastUrl = location.href;
  let playedSec = 0;
  let cachedMeta = { up: '', cat: '' };
  let metaTs = 0;

  /* ---------- 平台识别 ---------- */

  function detectPlatform(h) {
    const t = h.toLowerCase();
    const table = [
      ['bilibili.com', 'B站'],
      ['douyin.com', '抖音'],
      ['iesdouyin.com', '抖音'],
      ['kuaishou.com', '快手'],
      ['iqiyi.com', '爱奇艺'],
      ['v.qq.com', '腾讯视频'],
      ['youku.com', '优酷'],
      ['mgtv.com', '芒果TV'],
      ['youtube.com', 'YouTube'],
      ['xiaohongshu.com', '小红书'],
      ['douyu.com', '斗鱼'],
      ['huya.com', '虎牙'],
      ['weibo.com', '微博'],
      ['zhihu.com', '知乎'],
      ['chaoxing.com', '超星学习通'],
      ['yuketang.cn', '雨课堂'],
      ['icourse163.org', '中国大学MOOC'],
      ['xuetangx.com', '学堂在线'],
      ['zhihuishu.com', '智慧树'],
      ['icve.com.cn', '职教云'],
      ['ketangpai.com', '课堂派'],
      ['classin.com', 'ClassIn'],
      ['zxxk.com', '学科网'],
      ['jyeoo.com', '菁优网'],
      ['zuoyebang.com', '作业帮'],
      ['yuanfudao.com', '猿辅导'],
      ['dingtalk.com', '钉钉'],
      ['feishu.cn', '飞书'],
      ['meeting.tencent.com', '腾讯会议'],
      ['wemeet.qq.com', '腾讯会议'],
      ['csdn.net', 'CSDN'],
      ['github.com', 'GitHub']
    ];
    for (const pair of table) {
      const d = pair[0];
      if (t === d || t.endsWith('.' + d)) return pair[1];
    }
    return h.replace(/^www\./, '') || '本地页面';
  }

  function platformKind(p) {
    const study = ['超星学习通', '雨课堂', '中国大学MOOC', '学堂在线', '智慧树',
      '职教云', '课堂派', 'ClassIn', '学科网', '菁优网', '作业帮', '猿辅导',
      '钉钉', '飞书', '腾讯会议'];
    const fun = ['抖音', '快手', '爱奇艺', '腾讯视频', '优酷', '芒果TV',
      'YouTube', '小红书', '斗鱼', '虎牙', '微博'];
    if (p === 'B站') return 'mixed';
    if (study.indexOf(p) >= 0) return 'study';
    if (fun.indexOf(p) >= 0) return 'fun';
    return 'other';
  }

  /* ---------- 内容判定 ---------- */

  const STUDY_WORDS = [
    '课', '讲', '题', '解析', '复习', '知识点', '真题', '试卷', '练习', '实验',
    '讲义', '网课', '教程', '教材', '必修', '选修', '高一', '高二', '高三',
    '月考', '期中', '期末', '考试', '听力', '单词', '语法', '作文', '物理', '化学',
    '生物', '数学', '语文', '英语', '函数', '力学', '电磁', '有机', '方程式', '细胞',
    '遗传', '阅读', '背诵', '朗读', '课件', '板书', '讲解', '辅导', '答疑', '作业',
    '探究', '定理', '公式', '推导', '几何', '概率', '统计', '轮复习', '模拟考'
  ];

  /* 强学习词：明确的课程类信号，优先级高于分区和一切娱乐词。
     防止「高一数学必修一」这类课程被错误分区数据误伤 */
  const STRONG_STUDY_WORDS = [
    '高一', '高二', '高三', '初中', '必修', '选修', '教材', '人教版', '人教a版',
    '北师大版', '苏教版', '同步课', '同步全集', '同步精讲', '同步讲解',
    '一轮复习', '二轮复习', '月考', '期中考', '期末考', '期中期末',
    '真题', '试卷', '考点', '讲义', '知识梳理', '新课标', '选科'
  ];

  /* 强娱乐词：出现即视为娱乐，优先级高于学习词，避免「番剧演示」被「演示」救回 */
  const STRONG_FUN_WORDS = [
    '番剧', '鬼畜', '综艺', '电视剧', '电影', '真人秀', '脱口秀', '选秀',
    '直播', '吃鸡', '王者', '原神', '甜宠', '霸总', '短剧', '集锦'
  ];

  /* 弱娱乐词：排在学词之后，避免「细胞分裂动画」被「动画」误伤 */
  const FUN_WORDS = [
    '动画', '动漫', '影视', '游戏', '搞笑', '沙雕', '混剪', '解说', '剧情',
    'vlog', '探店', '美食', '明星', '八卦', '娱乐', '密室', '剧本杀',
    '整活', '翻车', '名场面', '花絮', '开黑', '上分', '抽卡', '剪辑', '合集'
  ];

  const BILI_STUDY_CATS = ['knowledge', 'tech', 'science', 'information', 'education'];
  const BILI_FUN_CATS = ['douga', 'anime', 'guochuang', 'movie', 'tv', 'variety',
    'kichiku', 'game', 'ent', 'cinephile', 'dance', 'music'];

  function firstHit(text, words) {
    if (!text) return '';
    const lower = text.toLowerCase();
    for (const w of words) {
      if (lower.indexOf(w) >= 0) return w;
    }
    return '';
  }

  function classify(info) {
    const title = info.title || '';
    const cat = info.cat || '';
    const url = info.url || '';
    const pageHost = info.host || '';

    /* 1. 学习平台：直接放行 */
    if (platformKind(info.platform) === 'study') {
      return { verdict: 'study', reason: '来自学习平台 ' + info.platform };
    }

    /* 2. 纯娱乐平台：直接拦截 */
    if (platformKind(info.platform) === 'fun') {
      return { verdict: 'fun', reason: '来自 ' + info.platform + '（娱乐平台）' };
    }

    /* 3. 强学习词：课程类标题优先于一切，防止被错误的分区数据误伤 */
    const strongStudy = firstHit(title, STRONG_STUDY_WORDS);
    if (strongStudy) {
      return { verdict: 'study', reason: '标题含课程关键词「' + strongStudy + '」' };
    }

    /* 4. B 站：分区（数据源已限定在视频信息区） */
    if (info.platform === 'B站' && cat) {
      const segs = String(cat).split('/');
      for (const s of segs) {
        if (BILI_STUDY_CATS.indexOf(s) >= 0) {
          return { verdict: 'study', reason: 'B站 · 知识或科技分区' };
        }
      }
      for (const s of segs) {
        if (BILI_FUN_CATS.indexOf(s) >= 0) {
          return { verdict: 'fun', reason: 'B站 · 娱乐分区（' + s + '）' };
        }
      }
    }

    /* 5. B 站首页与推荐流的自动播放 */
    if (info.platform === 'B站') {
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      if (path === '/' || path === '' || path.indexOf('/index') === 0 ||
        path.indexOf('/popular') === 0 || path.indexOf('/anime') === 0) {
        return { verdict: 'fun', reason: 'B站首页推荐流自动播放' };
      }
    }

    /* 6. 强娱乐词：优先于普通学习词，避免「番剧演示」被「演示」救回 */
    const strongFun = firstHit(title, STRONG_FUN_WORDS);
    if (strongFun) {
      return { verdict: 'fun', reason: '标题含「' + strongFun + '」' };
    }

    /* 7. 学习关键词 */
    const studyHit = firstHit(title, STUDY_WORDS);
    if (studyHit) {
      return { verdict: 'study', reason: '标题含学习关键词「' + studyHit + '」' };
    }

    /* 8. 弱娱乐词 */
    const funHit = firstHit(title, FUN_WORDS);
    if (funHit) {
      return { verdict: 'fun', reason: '标题含「' + funHit + '」' };
    }

    /* 9. 教育机构域名 */
    if (/\.edu\.cn$/.test(pageHost) || /(^|\.)edu\./.test(pageHost) || pageHost.indexOf('school') >= 0) {
      return { verdict: 'study', reason: '教育机构域名' };
    }

    return { verdict: 'unknown', reason: '无法确定内容性质' };
  }

  /* 仅供规则单元测试读取，存在于扩展隔离环境，不影响页面 */
  try { window.__vwClassify = classify; } catch (e) { /* ignore */ }
  try { window.__vwBiliCat = biliCategory; } catch (e) { /* ignore */ }

  /* ---------- 页面元信息 ---------- */

  function firstText(selectors, readMeta) {
    for (const sel of selectors) {
      let el = null;
      try { el = document.querySelector(sel); } catch (e) { continue; }
      if (!el) continue;
      let txt = '';
      if (readMeta && el.tagName === 'META') txt = el.getAttribute('content') || '';
      else txt = (el.textContent || '').trim();
      if (txt) return txt.replace(/\s+/g, ' ').slice(0, 60);
    }
    return '';
  }

  function biliCategory() {
    /* 只在视频信息区读取分区，禁止全页搜索：
       B 站顶部导航的「游戏中心」「番剧」等链接也是 /v/xxx/，
       全页搜索会把它们误当成当前视频的分区（本次误判的根源） */
    const segs = [];
    try {
      const scopes = document.querySelectorAll(
        '.video-info-detail, .video-info-container, .video-desc-container, .video-tag'
      );
      for (let i = 0; i < scopes.length; i++) {
        const sc = scopes[i];
        if (!sc || !sc.querySelectorAll) continue;
        const links = sc.querySelectorAll('a[href*="/v/"]');
        for (let j = 0; j < links.length; j++) {
          const m = (links[j].getAttribute('href') || '').match(/\/v\/([a-z]+)\//);
          if (m && m[1] !== 'video') segs.push(m[1]);
        }
      }
    } catch (e) { return ''; }
    /* 宁缺毋滥：读不到就返回空，交给标题词与灰区逻辑 */
    return Array.from(new Set(segs)).slice(0, 2).join('/');
  }

  function getMeta() {
    const now = Date.now();
    if (now - metaTs < META_TTL_MS) return cachedMeta;
    metaTs = now;
    const up = firstText([
      'meta[name="author"]', '.up-name', '.up-info .name', 'a.up-name',
      '#owner #channel-name a', '.username'
    ], true);
    let cat = firstText(['meta[itemprop="genre"]', '.video-tag a', '.bpx-player-tag-item'], true);
    if (!cat && /bilibili\.com$/.test(host)) cat = biliCategory();
    cachedMeta = { up, cat };
    return cachedMeta;
  }

  /* ---------- 播放检测 ---------- */

  function activeVideos() {
    let list = [];
    try { list = document.querySelectorAll('video'); } catch (e) { return []; }
    const out = [];
    for (const v of list) {
      try {
        if (!v.paused && !v.ended && v.readyState >= 2) out.push(v);
      } catch (e) { /* ignore */ }
    }
    return out;
  }

  /* ---------- 主视频识别 ----------
     页面里可能同时有主视频、角落广告小窗、预览卡片视频。
     只把「主视频」纳入监控：其余一律忽略——不记录、不判定、不暂停。 */

  const MAIN_MIN_W = 200;
  const MAIN_MIN_H = 150;
  let blockedVideo = null; /* 最近一次被拦截暂停的主视频，申诉后恢复它 */

  function pickMainVideo(vids) {
    if (!vids || !vids.length) return null;

    /* 画中画优先：脱离页面渲染，尺寸判断对它无效 */
    try {
      const pip = document.pictureInPictureElement;
      if (pip && vids.indexOf(pip) >= 0) return pip;
    } catch (e) { /* ignore */ }

    /* 全屏中的视频优先 */
    try {
      const fs = document.fullscreenElement;
      if (fs) {
        for (const v of vids) {
          if (v === fs || (fs.contains && fs.contains(v))) return v;
        }
      }
    } catch (e) { /* ignore */ }

    let best = null;
    let bestScore = 0;
    for (const v of vids) {
      let rect = null;
      try { rect = v.getBoundingClientRect(); } catch (e) { continue; }
      /* 小于阈值的视频直接不当主视频：角落广告、预览小卡都在这一档 */
      if (!rect || rect.width < MAIN_MIN_W || rect.height < MAIN_MIN_H) continue;

      try {
        const st = window.getComputedStyle(v);
        if (st && (st.display === 'none' || st.visibility === 'hidden' ||
          (st.opacity && Number(st.opacity) === 0))) continue;
      } catch (e) { /* 无 computed style 时跳过该检查 */ }

      /* 评分：面积为主，时长与声音是辅助信号 */
      let score = rect.width * rect.height;
      const dur = Number.isFinite(v.duration) ? v.duration : 0;
      if (dur > 0 && dur < 45) score *= 0.25;   /* 很短的通常是贴片广告 */
      else if (dur >= 60) score *= 1.5;         /* 完整课程或剧集通常较长 */
      if (!v.muted) score *= 1.6;               /* 有声说明用户主动播放 */

      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  function pauseMain(v) {
    try { if (v && !v.paused) v.pause(); } catch (e) { /* ignore */ }
    blockedVideo = v || null;
    try {
      if (document.fullscreenElement) document.exitFullscreen();
    } catch (e) { /* ignore */ }
  }

  function resumeBlocked() {
    const v = blockedVideo;
    blockedVideo = null;
    if (v) {
      try { v.play().catch(() => {}); } catch (e) { /* ignore */ }
    }
  }

  function send(payload) {
    payload.__vw = 1;
    try {
      chrome.runtime.sendMessage(payload, () => {
        if (chrome.runtime.lastError) { /* SW 未就绪 */ }
      });
    } catch (e) { /* 上下文失效 */ }
  }

  /* ---------- 配置 ---------- */

  function loadConfig(done) {
    let called = false;
    const finish = () => {
      if (called) return;
      called = true;
      if (typeof done === 'function') done();
    };
    try {
      chrome.storage.local.get(['vw_settings', 'vw_allow'], (r) => {
        if (!chrome.runtime.lastError && r) {
          if (r.vw_settings) {
            settings.enforce = r.vw_settings.enforce !== false;
            settings.strict = r.vw_settings.strict === true;
          }
          const now = Date.now();
          allowList = (r.vw_allow || []).filter((a) => a && a.exp > now);
        }
        finish();
      });
    } catch (e) {
      finish();
    }
  }

  function watchConfig() {
    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.vw_settings) {
          const v = changes.vw_settings.newValue || {};
          settings.enforce = v.enforce !== false;
          settings.strict = v.strict === true;
        }
        if (changes.vw_allow) {
          const now = Date.now();
          allowList = (changes.vw_allow.newValue || []).filter((a) => a && a.exp > now);
        }
      });
    } catch (e) { /* ignore */ }
  }

  function pageKey() {
    return host + '|' + (document.title || '');
  }

  function isAllowed() {
    const key = pageKey();
    const now = Date.now();
    for (const a of allowList) {
      if (a.key === key && a.exp > now) return true;
    }
    return false;
  }

  function grantAllow() {
    const key = pageKey();
    const exp = Date.now() + ALLOW_MIN * 60000;
    try {
      chrome.storage.local.get('vw_allow', (r) => {
        if (chrome.runtime.lastError) return;
        const now = Date.now();
        const list = (r.vw_allow || []).filter((a) => a && a.exp > now && a.key !== key);
        list.push({ key: key, exp: exp });
        chrome.storage.local.set({ vw_allow: list });
        allowList = list;
      });
    } catch (e) { /* ignore */ }
    blockedKeys.delete(key);
  }

  /* ---------- 拦截面板 ---------- */

  function buildPanel(reason, detail) {
    const wrap = document.createElement('div');
    wrap.id = 'vw-panel-host';
    wrap.setAttribute('style',
      'position:fixed;top:18px;right:18px;z-index:2147483647;width:336px;' +
      'max-width:calc(100vw - 36px);font-family:"Microsoft YaHei","Segoe UI",system-ui,sans-serif;');

    const shadow = wrap.attachShadow({ mode: 'open' });

    const card = document.createElement('div');
    card.setAttribute('style',
      'background:#fffdf8;border:1px solid #ddd8cc;border-radius:6px;overflow:hidden;' +
      'box-shadow:0 8px 24px rgba(20,24,22,0.16);color:#1f2421;font-size:13px;line-height:1.6;');

    const head = document.createElement('div');
    head.setAttribute('style',
      'display:flex;align-items:center;gap:8px;padding:11px 14px;background:#f4efe4;' +
      'border-bottom:1px solid #e7e1d4;font-weight:600;font-size:13px;');
    const dot = document.createElement('span');
    dot.setAttribute('style', 'width:7px;height:7px;border-radius:50%;background:#b5603c;display:inline-block;');
    const headTxt = document.createElement('span');
    headTxt.textContent = '已暂停播放';
    const spacer = document.createElement('span');
    spacer.setAttribute('style', 'flex:1;');
    const closeBtn = document.createElement('button');
    closeBtn.textContent = '×';
    closeBtn.setAttribute('style',
      'border:none;background:transparent;font-size:18px;line-height:1;color:#8a938d;' +
      'cursor:pointer;padding:0 2px;font-family:inherit;');
    head.appendChild(dot);
    head.appendChild(headTxt);
    head.appendChild(spacer);
    head.appendChild(closeBtn);

    const body = document.createElement('div');
    body.setAttribute('style', 'padding:12px 14px 4px;');

    const t1 = document.createElement('div');
    t1.setAttribute('style', 'font-size:13px;color:#1f2421;margin-bottom:4px;');
    t1.textContent = '检测到疑似与学习无关的内容';

    const t2 = document.createElement('div');
    t2.setAttribute('style', 'font-size:12px;color:#6b756f;');
    t2.textContent = reason;

    const t3 = document.createElement('div');
    t3.setAttribute('style', 'font-size:11px;color:#a5ada7;margin-top:6px;');
    t3.textContent = detail || '';

    body.appendChild(t1);
    body.appendChild(t2);
    if (detail) body.appendChild(t3);

    const acts = document.createElement('div');
    acts.setAttribute('style', 'display:flex;gap:8px;padding:12px 14px 14px;');

    const okBtn = document.createElement('button');
    okBtn.textContent = '这是学习内容，继续播放';
    okBtn.setAttribute('style',
      'flex:1;padding:7px 0;font-size:12px;font-family:inherit;cursor:pointer;' +
      'background:#eef2e8;border:1px solid #d5ddca;border-radius:4px;color:#3f4f38;');

    const noBtn = document.createElement('button');
    noBtn.textContent = '保持暂停';
    noBtn.setAttribute('style',
      'flex:0 0 84px;padding:7px 0;font-size:12px;font-family:inherit;cursor:pointer;' +
      'background:#efece4;border:1px solid #e0dcd2;border-radius:4px;color:#2b332e;');

    acts.appendChild(okBtn);
    acts.appendChild(noBtn);

    card.appendChild(head);
    card.appendChild(body);
    card.appendChild(acts);
    shadow.appendChild(card);

    okBtn.addEventListener('click', () => {
      grantAllow();
      send({
        type: 'appeal', host: host, platform: platform,
        title: document.title, url: location.href, reason: reason
      });
      removePanel();
      resumeBlocked();
    });

    noBtn.addEventListener('click', () => { removePanel(); });
    closeBtn.addEventListener('click', () => { removePanel(); });

    return wrap;
  }

  function removePanel() {
    if (panelHost && panelHost.parentNode) panelHost.parentNode.removeChild(panelHost);
    panelHost = null;
  }

  function showPanel(reason, detail) {
    if (!isTop) {
      /* 内嵌框架内无法放提示，交给顶层显示 */
      try {
        window.top.postMessage({ __vwBlock: 1, reason: reason, detail: detail || '' }, '*');
      } catch (e) { /* ignore */ }
      return;
    }
    if (panelHost && panelHost.parentNode) {
      panelHost.parentNode.removeChild(panelHost);
    }
    panelHost = buildPanel(reason, detail);
    try {
      document.documentElement.appendChild(panelHost);
    } catch (e) {
      document.body.appendChild(panelHost);
    }
  }

  /* ---------- 判定与执行 ---------- */

  function maybeEnforce() {
    if (!configReady) return;
    if (!settings.enforce) return;
    if (isAllowed()) return;

    /* 只监控主视频：在播的全是广告小窗时不判定 */
    const main = pickMainVideo(activeVideos());
    if (!main) return;

    const meta = getMeta();
    const info = {
      platform: platform,
      host: host,
      title: document.title || '',
      url: location.href,
      cat: meta.cat || '',
      up: meta.up || ''
    };
    const result = classify(info);

    let isFun = result.verdict === 'fun';
    if (result.verdict === 'unknown' && settings.strict) isFun = true;
    if (!isFun) return;

    const now = Date.now();
    if (now - lastGuardAt < GUARD_MS) return;
    lastGuardAt = now;

    const key = pageKey();
    const isRepeat = blockedKeys.has(key);
    blockedKeys.add(key);

    pauseMain(main);
    showPanel(result.reason, platform + ' · ' + (document.title || '无标题').slice(0, 40));

    send({
      type: isRepeat ? 'retry' : 'block',
      host: host,
      platform: platform,
      title: document.title || '',
      url: location.href,
      reason: result.reason,
      verdict: result.verdict,
      strict: settings.strict
    });
  }

  /* 用户手动恢复播放时立刻再暂停，形成稳定拦截；只针对主视频 */
  document.addEventListener('play', (e) => {
    if (!configReady) return;
    if (!settings.enforce) return;
    if (isAllowed()) return;
    const key = pageKey();
    if (!blockedKeys.has(key)) return;
    /* 广告与其他小视频的播放不拦，按需求忽略 */
    const main = pickMainVideo(activeVideos());
    if (main !== e.target) return;
    const now = Date.now();
    if (now - lastGuardAt < GUARD_MS) return;
    lastGuardAt = now;
    try { e.target.pause(); } catch (err) { /* ignore */ }
    blockedVideo = e.target;
    showPanel('根据设定，该内容已暂停', '如需继续，请点「这是学习内容」');
    send({
      type: 'retry', host: host, platform: platform,
      title: document.title || '', url: location.href, reason: '手动恢复被阻止'
    });
  }, true);

  /* 顶层接收内嵌框架的拦截请求 */
  if (isTop) {
    window.addEventListener('message', (e) => {
      const d = e.data;
      if (d && d.__vwBlock === 1) {
        showPanel(d.reason || '检测到疑似娱乐内容', d.detail || '');
      }
    }, false);
  }

  /* ---------- 计时与上报 ---------- */

  function endSession() {
    if (!sid) return;
    send({ type: 'end', sid: sid });
    sid = null;
    playedSec = 0;
    lastTs = 0;
  }

  function tick() {
    if (location.href !== lastUrl) {
      endSession();
      lastUrl = location.href;
      cachedMeta = { up: '', cat: '' };
      metaTs = 0;
    }

    const vids = activeVideos();
    const main = vids.length ? pickMainVideo(vids) : null;
    if (!main) {
      /* 在播的只有广告或小窗视频：忽略，不记录也不判定 */
      if (sid) endSession();
      lastTs = 0;
      return;
    }

    const now = Date.now();
    const wall = lastTs > 0 ? (now - lastTs) / 1000 : HEARTBEAT_MS / 1000;
    const delta = Math.max(0, Math.min(wall, MAX_GAP_S));

    if (!sid) {
      sid = now.toString(36) + '-' + Math.random().toString(36).slice(2, 7);
      playedSec = 0;
    }

    playedSec += delta;
    lastTs = now;
    const meta = getMeta();

    send({
      type: 'tick',
      sid: sid,
      delta: delta,
      played: Math.round(playedSec),
      host: host,
      platform: platform,
      kind: kind,
      up: meta.up,
      cat: meta.cat,
      title: document.title || '',
      url: location.href,
      muted: !!main.muted,
      vdur: Number.isFinite(main.duration) ? Math.round(main.duration) : 0
    });

    maybeEnforce();
  }

  /* ---------- 启动 ---------- */

  function start() {
    if (started) return;
    started = true;
    loadConfig(() => { configReady = true; });
    setTimeout(() => { configReady = true; }, 2500);
    watchConfig();
    setInterval(tick, HEARTBEAT_MS);
    tick();
    /* 播放开始 2.5 秒后做一次快速判定，避免让人白看一段 */
    document.addEventListener('playing', () => {
      setTimeout(() => { if (started) maybeEnforce(); }, 2500);
    }, true);
    window.addEventListener('pagehide', endSession);
    document.addEventListener('visibilitychange', () => { if (started) tick(); });
    try { console.log('[视频记录] 脚本已注入 ' + location.href); } catch (e) { /* ignore */ }
  }

  if (document.querySelector('video')) {
    start();
  } else {
    let mo = null;
    try {
      mo = new MutationObserver(() => {
        if (document.querySelector('video')) {
          mo.disconnect();
          start();
        }
      });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) { /* ignore */ }
    setTimeout(() => { if (mo) mo.disconnect(); }, 30000);
  }
})();