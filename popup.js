/* 视频观看记录 · 阶段 1 弹窗 */

const DAYS_KEY = 'vw_days';
const BLOCKS_KEY = 'vw_blocks';
const KIND_LABEL = { study: '学习', fun: '娱乐', mixed: '混合', other: '其他' };

let todaySegs = [];
let todayBlocks = [];
let todayKey = '';
let settings = { enforce: true, strict: false };

function pad(n) { return String(n).padStart(2, '0'); }

function dayOf(ts) {
  const d = new Date(ts);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function fmtClock(ts) {
  const d = new Date(ts);
  return pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function fmtDur(sec) {
  sec = Math.round(sec || 0);
  if (sec < 60) return sec + ' 秒';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return s ? m + ' 分 ' + s + ' 秒' : m + ' 分钟';
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return h + ' 小时' + (rm ? ' ' + rm + ' 分' : '');
}

function setBig(el, sec) {
  sec = Math.round(sec || 0);
  let v, u;
  if (sec < 60) { v = sec; u = '秒'; }
  else if (sec < 3600) { v = Math.floor(sec / 60); u = '分钟'; }
  else { v = Math.floor(sec / 3600); u = '小时 ' + (Math.floor(sec / 60) % 60) + ' 分'; }

  el.textContent = '';
  const num = document.createElement('span');
  num.textContent = String(v);
  num.style.fontSize = '32px';
  num.style.fontWeight = '600';
  const unit = document.createElement('span');
  unit.textContent = u;
  unit.style.fontSize = '14px';
  unit.style.fontWeight = '400';
  unit.style.color = '#6b756f';
  unit.style.marginLeft = '4px';
  el.appendChild(num);
  el.appendChild(unit);
}

/* ---------- 加载 ---------- */

async function load() {
  const now = Date.now();
  todayKey = dayOf(now);
  const got = await chrome.storage.local.get([DAYS_KEY, BLOCKS_KEY, 'vw_settings']);
  const days = got[DAYS_KEY] || {};
  const blocks = got[BLOCKS_KEY] || {};
  todaySegs = (days[todayKey] || []).slice();
  todayBlocks = (blocks[todayKey] || []).slice();

  const s = got.vw_settings;
  settings.enforce = !(s && s.enforce === false);
  settings.strict = !!(s && s.strict === true);

  document.getElementById('date').textContent =
    todayKey + ' ' + ['日', '一', '二', '三', '四', '五', '六'][new Date(now).getDay()];

  renderCtl();
  renderBlocks();
  render();
}

function renderCtl() {
  const btn = document.getElementById('toggle-enforce');
  if (settings.enforce) {
    btn.textContent = '已开启';
    btn.className = 'sw';
  } else {
    btn.textContent = '已关闭';
    btn.className = 'sw off';
  }
  document.getElementById('strict').checked = settings.strict;
}

/* ---------- 拦截记录 ---------- */

function renderBlocks() {
  const wrap = document.getElementById('blocks');
  const countEl = document.getElementById('block-count');
  wrap.textContent = '';

  const pauses = todayBlocks.filter((b) => b.action === 'block' || b.action === 'retry').length;
  const appeals = todayBlocks.filter((b) => b.action === 'appeal').length;
  countEl.textContent = pauses ? pauses + ' 次暂停' + (appeals ? ' · ' + appeals + ' 次申诉' : '') : '0 次';

  if (!todayBlocks.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = '今天没有被拦截的内容。';
    wrap.appendChild(e);
    return;
  }

  const sorted = todayBlocks.slice().sort((a, b) => b.ts - a.ts).slice(0, 8);
  for (const b of sorted) {
    const box = document.createElement('div');
    box.className = 'blk';

    const top = document.createElement('div');
    top.className = 'blk-top';

    const t = document.createElement('span');
    t.className = 'blk-t';
    t.textContent = fmtClock(b.ts);

    const badge = document.createElement('span');
    badge.className = 'blk-badge' + (b.action === 'appeal' ? ' appeal' : '');
    badge.textContent = b.action === 'appeal' ? '已申诉放行'
      : b.action === 'retry' ? '重复尝试' : '已暂停';

    const plat = document.createElement('span');
    plat.className = 'blk-t';
    plat.textContent = b.platform || b.host || '';

    top.appendChild(t);
    top.appendChild(badge);
    top.appendChild(plat);

    const title = document.createElement('div');
    title.className = 'blk-title';
    title.textContent = b.title || '(无标题)';
    title.title = b.title || '';

    const reason = document.createElement('div');
    reason.className = 'blk-reason';
    reason.textContent = b.reason || '';

    box.appendChild(top);
    box.appendChild(title);
    box.appendChild(reason);
    wrap.appendChild(box);
  }
}

/* ---------- 平台汇总与明细 ---------- */

function render() {
  const segs = todaySegs;
  const totalSec = segs.reduce((a, s) => a + (s.sec || 0), 0);
  const hosts = new Set(segs.map((s) => s.pageHost || s.host));

  setBig(document.getElementById('total'), totalSec);
  document.getElementById('sub').textContent = segs.length
    ? hosts.size + ' 个页面 · 数据仅存本机，不上传'
    : '数据仅存本机，不上传';

  const groups = new Map();
  for (const s of segs) {
    const key = s.platform || s.host || '未知';
    const prev = groups.get(key);
    if (prev) {
      prev.sec += s.sec || 0;
      prev.kind = prev.kind === s.kind ? prev.kind : (prev.kind === 'mixed' ? 'mixed' : s.kind);
    } else {
      groups.set(key, { sec: s.sec || 0, kind: s.kind || 'other' });
    }
  }
  const list = Array.from(groups.entries()).sort((a, b) => b[1].sec - a[1].sec);
  const max = list.length ? list[0][1].sec : 1;

  const bars = document.getElementById('bars');
  bars.textContent = '';
  if (!list.length) {
    const d = document.createElement('div');
    d.className = 'empty';
    d.textContent = '暂无数据';
    bars.appendChild(d);
  }
  for (const item of list) {
    const name = item[0];
    const info = item[1];
    const w = Math.max(2, Math.round((info.sec / max) * 100));

    const wrap = document.createElement('div');
    wrap.className = 'bar';

    const top = document.createElement('div');
    top.className = 'bar-top';
    const n = document.createElement('span');
    n.className = 'bar-name';
    n.textContent = name;
    const v = document.createElement('span');
    v.className = 'bar-val';
    v.textContent = fmtDur(info.sec);
    top.appendChild(n);
    top.appendChild(v);

    const track = document.createElement('div');
    track.className = 'bar-track';
    const fill = document.createElement('div');
    fill.className = 'bar-fill ' + (info.kind || 'other');
    fill.style.width = w + '%';
    track.appendChild(fill);

    wrap.appendChild(top);
    wrap.appendChild(track);
    bars.appendChild(wrap);
  }

  const listEl = document.getElementById('list');
  listEl.textContent = '';
  if (!segs.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = '今天还没有检测到视频播放。';
    listEl.appendChild(empty);
    return;
  }

  const sorted = segs.slice().sort((a, b) => b.start - a.start);
  const shown = sorted.slice(0, 60);

  for (const s of shown) {
    const row = document.createElement('div');
    row.className = 'row';

    const t = document.createElement('div');
    t.className = 'row-t';
    t.textContent = fmtClock(s.start) + '–' + fmtClock(s.end);

    const mid = document.createElement('div');
    mid.className = 'row-m';

    const title = document.createElement('div');
    title.className = 'row-title';
    title.textContent = (s.title || s.url || '(无标题)').slice(0, 120);

    const meta = document.createElement('div');
    meta.className = 'row-meta';

    const tag = document.createElement('span');
    tag.className = 'tag ' + (s.kind || 'other');
    tag.textContent = KIND_LABEL[s.kind] || '其他';
    meta.appendChild(tag);

    const plat = document.createElement('span');
    plat.textContent = s.platform || s.host || '';
    meta.appendChild(plat);

    if (s.up) {
      const up = document.createElement('span');
      up.textContent = 'UP：' + s.up;
      meta.appendChild(up);
    }
    if (s.cat) {
      const cat = document.createElement('span');
      cat.textContent = '分区：' + s.cat;
      meta.appendChild(cat);
    }
    if (s.muted) {
      const m = document.createElement('span');
      m.textContent = '静音';
      meta.appendChild(m);
    }

    mid.appendChild(title);
    mid.appendChild(meta);

    const dur = document.createElement('div');
    dur.className = 'row-dur';
    dur.textContent = fmtDur(s.sec);

    row.appendChild(t);
    row.appendChild(mid);
    row.appendChild(dur);

    row.title = '点击复制这一行';
    row.addEventListener('click', () => {
      const line = [fmtClock(s.start) + '–' + fmtClock(s.end), s.platform || s.host,
        s.title || '', fmtDur(s.sec)].join('  ');
      copyText(line);
    });

    listEl.appendChild(row);
  }

  if (sorted.length > shown.length) {
    const more = document.createElement('div');
    more.className = 'empty';
    more.textContent = '还有 ' + (sorted.length - shown.length) + ' 条，请复制 CSV 查看。';
    listEl.appendChild(more);
  }
}

/* ---------- 导出与交互 ---------- */

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function buildCsv() {
  const head = ['日期', '开始', '结束', '时长秒', '平台', '类型', '网站', '所在页面',
    '标题', 'UP主', '分区', '静音', '视频长度秒'];
  const lines = [head.join(',')];
  const sorted = todaySegs.slice().sort((a, b) => a.start - b.start);
  for (const s of sorted) {
    lines.push([
      todayKey, fmtClock(s.start), fmtClock(s.end), Math.round(s.sec || 0),
      s.platform || '', KIND_LABEL[s.kind] || '其他', s.host || '',
      s.pageHost || '', s.title || '', s.up || '', s.cat || '',
      s.muted ? '是' : '否', s.vdur || 0
    ].map(csvCell).join(','));
  }
  lines.push('');
  lines.push(['拦截时间', '动作', '平台', '标题', '判定理由'].join(','));
  const bs = todayBlocks.slice().sort((a, b) => a.ts - b.ts);
  for (const b of bs) {
    const act = b.action === 'appeal' ? '申诉放行' : b.action === 'retry' ? '重复尝试' : '已暂停';
    lines.push([fmtClock(b.ts), act, b.platform || b.host || '', b.title || '', b.reason || '']
      .map(csvCell).join(','));
  }
  return '\ufeff' + lines.join('\r\n');
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e2) {
      return false;
    }
  }
}

let blinkTimer = null;
function flash(btn, text) {
  const old = btn.textContent;
  btn.textContent = text;
  clearTimeout(blinkTimer);
  blinkTimer = setTimeout(() => { btn.textContent = old; }, 1600);
}

document.getElementById('toggle-enforce').addEventListener('click', () => {
  settings.enforce = !settings.enforce;
  chrome.storage.local.set({ vw_settings: settings });
  renderCtl();
});

document.getElementById('strict').addEventListener('change', (e) => {
  settings.strict = e.target.checked;
  chrome.storage.local.set({ vw_settings: settings });
});

document.getElementById('copy').addEventListener('click', async (e) => {
  if (!todaySegs.length && !todayBlocks.length) {
    flash(e.target, '今天还没有数据');
    return;
  }
  const ok = await copyText(buildCsv());
  flash(e.target, ok ? '已复制，可粘贴到 Excel' : '复制失败');
});

document.getElementById('refresh').addEventListener('click', () => { load(); });

load();