/* 视频观看记录 · 阶段 1
 * 接收内容脚本心跳（记录）与拦截事件（暂停/申诉），存本机 storage。 */

const DAYS_KEY = 'vw_days';
const BLOCKS_KEY = 'vw_blocks';
const KEEP_DAYS = 14;

/* 串行化写入，避免多标签页同时上报造成覆盖 */
let queue = Promise.resolve();
function enqueue(fn) {
  queue = queue.then(fn, fn);
  return queue;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.__vw !== 1) return;

  if (msg.type === 'tick') {
    enqueue(() => handleTick(msg, sender))
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, err: String(e) }));
    return true;
  }

  if (msg.type === 'end') {
    enqueue(() => handleEnd(msg, sender))
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'block' || msg.type === 'retry' || msg.type === 'appeal') {
    enqueue(() => handleBlockEvent(msg, sender))
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
});

function dayOf(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function pageHostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch (e) {
    return '';
  }
}

async function handleTick(m, sender) {
  const now = Date.now();
  const tab = sender.tab || {};
  const dayKey = dayOf(now);

  const got = await chrome.storage.local.get(DAYS_KEY);
  const days = got[DAYS_KEY] || {};
  const arr = days[dayKey] || (days[dayKey] = []);

  let seg = null;
  for (const s of arr) {
    if (s.sid === m.sid) { seg = s; break; }
  }

  if (!seg) {
    seg = {
      sid: m.sid,
      host: m.host || '',
      pageHost: pageHostOf(tab.url || m.url) || (m.host || ''),
      platform: m.platform || '',
      kind: m.kind || 'other',
      title: tab.title || m.title || '',
      url: tab.url || m.url || '',
      up: m.up || '',
      cat: m.cat || '',
      muted: !!m.muted,
      vdur: m.vdur || 0,
      start: now,
      end: now,
      sec: 0,
      ticks: 0,
      closed: false
    };
    arr.push(seg);
  }

  seg.end = now;
  seg.sec = Math.round((seg.sec + (m.delta || 0)) * 10) / 10;
  seg.ticks = (seg.ticks || 0) + 1;
  if (tab.title) seg.title = tab.title;
  if (m.up) seg.up = m.up;
  if (m.cat) seg.cat = m.cat;
  if (m.kind) seg.kind = m.kind;
  seg.muted = !!m.muted;

  trim(days, now);
  await chrome.storage.local.set({ [DAYS_KEY]: days });
}

async function handleEnd(m) {
  const now = Date.now();
  const dayKey = dayOf(now);
  const got = await chrome.storage.local.get(DAYS_KEY);
  const days = got[DAYS_KEY] || {};
  const arr = days[dayKey];
  if (!arr) return;

  let seg = null;
  for (const s of arr) {
    if (s.sid === m.sid) { seg = s; break; }
  }
  if (!seg) return;

  seg.closed = true;
  seg.end = Math.max(seg.end, now);
  await chrome.storage.local.set({ [DAYS_KEY]: days });
}

async function handleBlockEvent(m) {
  const now = Date.now();
  const dayKey = dayOf(now);
  const got = await chrome.storage.local.get(BLOCKS_KEY);
  const days = got[BLOCKS_KEY] || {};
  const arr = days[dayKey] || (days[dayKey] = []);

  arr.push({
    ts: now,
    action: m.type,
    host: m.host || '',
    platform: m.platform || '',
    title: m.title || '',
    url: m.url || '',
    reason: m.reason || '',
    verdict: m.verdict || ''
  });

  if (arr.length > 500) arr.splice(0, arr.length - 500);
  trim(days, now);
  await chrome.storage.local.set({ [BLOCKS_KEY]: days });
}

function trim(days, nowTs) {
  const cutoff = nowTs - KEEP_DAYS * 86400000;
  for (const k of Object.keys(days)) {
    const t = Date.parse(k + 'T00:00:00');
    if (!isNaN(t) && t < cutoff) delete days[k];
  }
}

/* 首次安装/升级时补默认值与结构 */
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get([DAYS_KEY, BLOCKS_KEY, 'vw_settings']).then((got) => {
    const patch = {};
    if (!(DAYS_KEY in got)) patch[DAYS_KEY] = {};
    if (!(BLOCKS_KEY in got)) patch[BLOCKS_KEY] = {};
    if (!('vw_settings' in got)) patch.vw_settings = { enforce: true, strict: false };
    if (Object.keys(patch).length) chrome.storage.local.set(patch);
  });
});