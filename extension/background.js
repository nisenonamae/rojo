// 籠城 — 本体（見張りの核）
// ・サイトは「棚」に分け、棚ごとに「ふだん／ふつうの籠城／強い籠城」で 開く・10秒待ち・閉じる を決める（端末ごとに別々）
// ・籠城中は普通の窓を「集中窓」（ツールバーのない窓）へ移し、拡張機能の管理ページなどは開かせない
// ・閉じるのは Chrome 本体のルール（declarativeNetRequest）なので、この拡張機能を止めてもルールは残る
// ・設定は GitHub（notion-daily の rojo/settings.json）で3台に配る。トークンはこの端末の中だけに置く

importScripts('rules.js', 'merge.js');   // 予定と籠城の長さの決まり（画面・スマホと共通）
const LAUNCHER = chrome.runtime.getURL('shell.html');
const WAIT_PAGE = chrome.runtime.getURL('wait.html');
const MAX_LOCK_MIN = LOCK_MAX_MIN;      // 打ち間違いで閉じ込められないための上限（24時間）          // 打ち間違いで閉じ込められないための上限
const OFFLINE_GRACE = 6 * 3600e3;      // ネットにつながらないまま終了時刻を6時間過ぎたら解除
const PASS_MIN = 15;                   // 10秒待ちを通ったら、そのサイトは15分開く
const CANCEL_MIN = 3;                  // 予定で始まった籠城は、最初の3分だけ取り消せる（消し忘れた予定のため）
const REWARD_RATE = 0.2;               // 籠城50分でごほうび10分
const REWARD_CAP = 120;
const DEV = /CrOS/.test(navigator.userAgent) ? 'cb' : 'mac';
const DEVS = ['mac', 'cb', 'phone'];
const REPO = 'nisenonamae/notion-daily';
const SETTINGS_PATH = 'rojo/settings.json';
const CONN_ORIGIN = 'https://nisenonamae.github.io';
const SIGNAL = 'https://ntfy.sh/rojo-231d2d30e49a';   // 更新の合図（中身は合図の名前だけ。誰が送っても「取りに行く」以上のことは起きない）

// ---- はじめの棚（あとで自由に変えられる）----
// levels: [ふだん, ふつうの籠城, 強い籠城]  1=開く 2=10秒待ち 0=閉じる
const shelf = (id, name, group, sites, lv) => ({ id, name, group, sites, levels: { mac: lv.slice(), cb: lv.slice(), phone: lv.slice() } });
const DEFAULT_SHELVES = [
  shelf('apps', '自作アプリ', 'study', ['nisenonamae.github.io'], [1, 1, 1]),
  shelf('kyozai', '教材', 'study', [], [1, 1, 1]),
  shelf('school', '学校・塾', 'study', [], [1, 1, 1]),
  shelf('dict', '辞書', 'study', ['weblio.jp', 'eow.alc.co.jp'], [1, 1, 1]),
  shelf('search', '検索', 'look', ['google.com', 'bing.com'], [1, 1, 0]),
  shelf('wiki', '百科', 'look', ['wikipedia.org'], [1, 1, 0]),
  shelf('ai', 'AI', 'look', ['chatgpt.com', 'claude.ai', 'gemini.google.com'], [1, 1, 0]),
  shelf('work', '作業', 'work', ['github.com', 'notion.so', 'drive.google.com'], [1, 1, 0]),
  shelf('contact', '連絡', 'work', ['mail.google.com', 'line.me'], [1, 1, 0]),
  shelf('video', '動画', 'fun', ['youtube.com', 'nicovideo.jp'], [1, 0, 0]),
  shelf('live', '配信', 'fun', ['twitch.tv', 'live.nicovideo.jp', 'kick.com'], [1, 0, 0]),
  shelf('sns', 'SNS', 'fun', ['x.com', 'twitter.com', 'instagram.com'], [1, 0, 0]),
  shelf('game', 'ゲーム', 'fun', [], [1, 0, 0]),
  shelf('shop', '買い物', 'fun', ['amazon.co.jp', 'rakuten.co.jp'], [1, 0, 0]),
  shelf('short', 'ショート', 'ban', ['tiktok.com', 'youtube.com/shorts'], [2, 0, 0])
];
const DEFAULT_SETS = [
  { k: '勉', min: 50, str: 1 },
  { k: '数', min: 90, str: 2 },
  { k: '軽', min: 25, str: 1 }
];

const DEFAULTS = {
  lockStart: 0, lockUntil: 0, strength: 1, clockOffset: 0,
  shelves: null, exceptions: [], sets: DEFAULT_SETS, plans: [],
  updatedAt: 0, stamps: {},
  lockSnap: null,
  lockKey: '', cancelUntil: 0, cancelledKeys: [], pendingPlans: null,
  passes: {},
  reward: { bal: 0, on: false, at: 0 },
  stats: { locks: [], attempts: {} },
  parked: [],
  sync: { token: '', ok: null, lastPull: 0, err: '' },
  phoneApps: [], appsPull: 0,
  blocklist: null
};

// ここに挙げたページはロック中に開けない
const FORBIDDEN = [
  'chrome://extensions', 'chrome://settings', 'chrome://flags', 'chrome://management',
  'chrome://serviceworker-internals', 'chrome://inspect', 'chrome://extensions-internals',
  'chrome://apps', 'chrome://os-settings/osPeople', 'chrome://os-settings/accounts'
];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const clone = o => JSON.parse(JSON.stringify(o));
async function getState() {
  const s = await chrome.storage.local.get(DEFAULTS);
  if (!s.shelves) {                    // はじめて：前の閉門リストを棚に引き継ぐ
    s.shelves = clone(DEFAULT_SHELVES);
    const known = new Set(s.shelves.flatMap(x => x.sites));
    const extra = (s.blocklist || []).filter(d => !known.has(d));
    if (extra.length) s.shelves.find(x => x.id === 'video').sites.push(...extra);
    await chrome.storage.local.set({ shelves: s.shelves });
  }
  return s;
}
const nowOf = s => Date.now() + (s.clockOffset || 0);
const isLocked = s => nowOf(s) < s.lockUntil;
const today = () => new Date().toISOString().slice(0, 10);

// ---- 時刻：端末の時計をずらしても解除されないよう、ネットの時刻を使う ----
async function syncClock() {
  try {
    const t0 = Date.now();
    const r = await fetch('https://www.google.com/generate_204', { method: 'HEAD', cache: 'no-store' });
    const t1 = Date.now();
    const d = r.headers.get('date');
    if (!d) return false;
    await chrome.storage.local.set({ clockOffset: Math.round(new Date(d).getTime() - (t0 + t1) / 2) });
    return true;
  } catch (e) {
    return false;
  }
}

// ---- 何を開いて何を閉じるか ----
const normEntry = d => String(d || '').trim().toLowerCase()
  .replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
const isPath = e => e.includes('/');
const hostOf = e => e.split('/')[0];

// 状態の強さ：閉じる(0) > 10秒待ち(2) > 開く(1)
const RANK = { 0: 2, 2: 1, 1: 0 };
const stronger = (a, b) => (a === undefined ? b : RANK[b] > RANK[a] ? b : a);

function compute(s) {
  const locked = isLocked(s);
  const idx = locked ? s.strength : 0;
  const now = nowOf(s);
  const rewardOn = !locked && s.reward.on && s.reward.bal > 0;
  // 籠城中は「始めたときの設定」と「今の設定」の、閉じるほうを使う（途中で緩めても籠城が終わるまで効かない）
  const lists = locked && s.lockSnap ? [s.shelves, s.lockSnap.shelves] : [s.shelves];
  const st = {};
  for (const list of lists) for (const sh of list) {
    const L = (sh.levels && sh.levels[DEV]) || [1, 1, 0];
    for (const e of sh.sites) {
      if (e.startsWith('app:')) continue;          // スマホのアプリはスマホだけが見る
      let v = L[idx] ?? 0;
      if (locked && v === 2) v = 0;
      if (!locked && v !== 1 && rewardOn && sh.group !== 'ban') v = 1;
      if (!locked && v !== 1 && (s.passes[e] || 0) > now) v = 1;
      st[e] = stronger(st[e], v);
    }
  }
  let ex = s.exceptions || [];
  if (locked && s.lockSnap) ex = ex.filter(x => (s.lockSnap.exceptions || []).includes(x));
  return { locked, idx, strong: locked && s.strength === 2, st, ex, rewardOn };
}

// URL がいまどうなるか（ページの中での移動を見張るのに使う）
function urlState(url, c) {
  let u;
  try { u = new URL(url); } catch (e) { return 1; }
  if (!/^https?:$/.test(u.protocol)) return 1;
  const host = u.hostname.replace(/^www\./, '');
  const full = host + u.pathname + u.search;
  if (c.ex.some(x => full.startsWith(x))) return 1;
  let best = null, bestLen = -1;
  for (const e in c.st) {
    const hit = isPath(e) ? (full.startsWith(e) || full.startsWith('www.' + e)) : (host === e || host.endsWith('.' + e));
    if (hit && e.length > bestLen) { best = e; bestLen = e.length; }
  }
  if (best !== null) return c.st[best];
  return c.strong ? 0 : 1;
}

const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function applyRules(s) {
  s = s || await getState();
  const c = compute(s);
  const entries = Object.keys(c.st);
  const closedDom = entries.filter(e => c.st[e] === 0 && !isPath(e));
  const closedPath = entries.filter(e => c.st[e] === 0 && isPath(e));
  const waitE = entries.filter(e => c.st[e] === 2);
  const openDom = entries.filter(e => c.st[e] === 1 && !isPath(e));
  const blockedTo = { type: 'redirect', redirect: { extensionPath: '/shell.html?b=1' } };
  const SUB = ['sub_frame', 'xmlhttprequest', 'media', 'websocket', 'script', 'image', 'font', 'stylesheet', 'object', 'ping', 'other'];
  const rules = [];
  if (closedDom.length) {
    rules.push({ id: 1, priority: 3, action: blockedTo, condition: { requestDomains: closedDom, resourceTypes: ['main_frame'] } });
    rules.push({ id: 2, priority: 3, action: { type: 'block' }, condition: { requestDomains: closedDom, resourceTypes: SUB } });
  }
  closedPath.forEach((e, i) => rules.push({ id: 10 + i, priority: 3, action: blockedTo, condition: { urlFilter: '||' + e, resourceTypes: ['main_frame'] } }));
  if (c.strong) {
    // 強い籠城：棚で開いているもの以外は全部閉じる
    rules.push({ id: 3, priority: 1, action: blockedTo, condition: { urlFilter: '|http', resourceTypes: ['main_frame'] } });
    if (openDom.length) rules.push({ id: 4, priority: 2, action: { type: 'allow' }, condition: { requestDomains: openDom, resourceTypes: ['main_frame'] } });
    entries.filter(e => c.st[e] === 1 && isPath(e)).forEach((e, i) =>
      rules.push({ id: 400 + i, priority: 2, action: { type: 'allow' }, condition: { urlFilter: '||' + e, resourceTypes: ['main_frame'] } }));
  }
  // 閉じたサイトの中の、開けておくサブドメイン（例：google.com を閉じて mail.google.com は開く）
  const openSub = openDom.filter(d => closedDom.some(p => d !== p && d.endsWith('.' + p)));
  if (openSub.length) rules.push({ id: 5, priority: 4, action: { type: 'allowAllRequests' }, condition: { requestDomains: openSub, resourceTypes: ['main_frame'] } });
  // 10秒待ち
  waitE.forEach((e, i) => {
    const pat = isPath(e)
      ? `^(https?://([^/]*\\.)?${reEsc(e)}.*)$`
      : `^(https?://([^/]*\\.)?${reEsc(e)}([/?#:].*)?)$`;
    rules.push({ id: 200 + i, priority: 3, action: { type: 'redirect', redirect: { regexSubstitution: WAIT_PAGE + '#\\1' } }, condition: { regexFilter: pat, resourceTypes: ['main_frame'] } });
  });
  // 例外（このページだけは開く）
  c.ex.forEach((x, i) => rules.push({ id: 300 + i, priority: 5, action: { type: 'allowAllRequests' }, condition: { urlFilter: '||' + x, resourceTypes: ['main_frame'] } }));

  const old = await chrome.declarativeNetRequest.getDynamicRules();
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map(r => r.id), addRules: rules });
  } catch (e) {
    // 正規表現などで入れられないルールがあったら、10秒待ちを閉じるに切り替えて入れ直す
    const safe = rules.filter(r => r.id < 200 || r.id >= 300);
    const waitDom = waitE.filter(x => !isPath(x));
    if (waitDom.length) safe.push({ id: 6, priority: 3, action: blockedTo, condition: { requestDomains: waitDom, resourceTypes: ['main_frame'] } });
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map(r => r.id), addRules: safe });
  }
  return c;
}

// Mac：籠城の終わる時刻を、Mac の見張り役に知らせる（籠城中は新しいファイルを取ってこない）
// Chromebook には見張り役がないので、何もしないで終わる
function reportLock(s) {
  if (!s.lockUntil || DEV !== 'mac') return;
  try { chrome.runtime.sendNativeMessage('com.nisenonamae.rojo', { lockUntil: s.lockUntil }).catch(() => {}); } catch (e) {}
}

function scheduleEnd(s) {
  if (s.lockUntil) chrome.alarms.create('end', { when: s.lockUntil - (s.clockOffset || 0) + 1000 });
}

// ---- 状態の見直し（イベントのたびに呼ぶ）----
async function evaluate() {
  let s = await getState();
  if (s.lockUntil && nowOf(s) >= s.lockUntil) {
    const ok = await syncClock();          // 終了の判定だけは、ネットの時刻で確かめてから
    s = await getState();
    const offlineTooLong = Date.now() > s.lockUntil + OFFLINE_GRACE;
    if (nowOf(s) >= s.lockUntil && (ok || offlineTooLong)) {
      await endLock();
      return getState();
    }
    await applyRules(s);
    return s;
  }
  await settleReward(s);
  s = await getState();
  if (isLocked(s)) { scheduleEnd(s); reportLock(s); }
  await applyRules(s);
  return s;
}

async function endLock(cancelled) {
  const s = await getState();
  const patch = { lockUntil: 0, lockStart: 0, lockSnap: null, lockKey: '', cancelUntil: 0 };
  if (!cancelled) {                              // 取り消したときは、ごほうびも記録もつけない
    const mins = Math.max(0, (s.lockUntil - s.lockStart) / 60e3);
    patch.reward = { ...s.reward, bal: Math.min(REWARD_CAP, (s.reward.bal || 0) + mins * REWARD_RATE) };
    patch.stats = { ...s.stats, locks: [...(s.stats.locks || []), { start: s.lockStart, end: s.lockUntil, str: s.strength }].slice(-200) };
  }
  await chrome.storage.local.set(patch);
  chrome.alarms.clear('end');
  // 籠城中に変えた予定は、終わってから効く
  if (s.pendingPlans) { await chrome.storage.local.set({ pendingPlans: null }); await changed({ plans: s.pendingPlans }); }
  await applyRules();
  await reopenGates();
  notifyUI();
}

// ---- ごほうび時間 ----
async function settleReward(s) {
  const r = s.reward;
  if (!r.on) return;
  const used = Math.max(0, (Date.now() - r.at) / 60e3);
  const bal = Math.max(0, r.bal - used);
  const on = bal > 0 && !isLocked(s);
  await chrome.storage.local.set({ reward: { bal, on, at: Date.now() } });
  if (!on) { await applyRules(); await enforceTabs(); notifyUI(); }   // ごほうび時間が終わった
}

// ---- 集中窓 ----
async function openPopup(url) {
  let size = {};
  try {
    const cur = await chrome.windows.getLastFocused();
    if (cur && cur.width && cur.height) {
      size = { left: cur.left ?? 0, top: cur.top ?? 0, width: Math.max(cur.width, 900), height: Math.max(cur.height, 700) };
    }
  } catch (e) {}
  if (!size.width) size = { left: 60, top: 40, width: 1200, height: 820 };
  let w;
  try { w = await chrome.windows.create({ url, type: 'popup', focused: true, ...size }); }
  catch (e) { w = await chrome.windows.create({ url, type: 'popup', focused: true }); }
  try { await chrome.windows.update(w.id, { focused: true, drawAttention: true }); } catch (e) {}
  return w;
}

const isBlankish = url => !url || url === 'about:blank' ||
  url.startsWith('chrome://newtab') || url.startsWith('chrome://new-tab-page') || url.startsWith('chrome-search://');
const isForbidden = url => !!url && FORBIDDEN.some(p => url.startsWith(p));
const targetOf = url => (isBlankish(url) || isForbidden(url)) ? LAUNCHER : url;

const converting = new Set();
async function convertTab(tab) {
  if (converting.has(tab.id)) return;
  converting.add(tab.id);
  try {
    let url = tab.pendingUrl || tab.url;
    if (!url) {
      await sleep(250);
      try { const t = await chrome.tabs.get(tab.id); url = t.pendingUrl || t.url; } catch (e) { return; }
    }
    await openPopup(targetOf(url));
    await chrome.tabs.remove(tab.id).catch(() => {});
  } finally {
    setTimeout(() => converting.delete(tab.id), 5000);
  }
}

async function inNormalWindow(tab) {
  try { return (await chrome.windows.get(tab.windowId)).type === 'normal'; } catch (e) { return false; }
}

chrome.tabs.onCreated.addListener(async tab => {
  const s = await getState();
  if (isLocked(s) && await inNormalWindow(tab)) convertTab(tab);
});

chrome.windows.onCreated.addListener(async win => {
  const s = await getState();
  if (!isLocked(s) || win.type !== 'normal') return;
  for (const t of await chrome.tabs.query({ windowId: win.id })) convertTab(t);
});

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  const url = info.url || tab.pendingUrl;
  if (!url) return;
  const s = await getState();
  if (!isLocked(s)) return;
  if (isForbidden(url)) {
    chrome.tabs.update(tabId, { url: LAUNCHER }).catch(() => chrome.tabs.remove(tabId).catch(() => {}));
    return;
  }
  // ページの中での移動（YouTube の別の動画など）も見張る
  if (info.url && urlState(info.url, compute(s)) === 0) {
    chrome.tabs.update(tabId, { url: LAUNCHER + '?b=1' }).catch(() => {});
  }
});

// 籠城が終わったら、集中窓で開いていたページと籠城前のタブを、ふつうの窓1つにまとめ直す
async function reopenGates() {
  const base = chrome.runtime.getURL('');
  const pops = await chrome.windows.getAll({ populate: true, windowTypes: ['popup'] });
  const urls = [];
  for (const w of pops) for (const t of w.tabs || []) {
    const u = t.url || t.pendingUrl;
    if (u && /^https?:/.test(u)) urls.push(u);
  }
  const s = await getState();
  for (const p of s.parked || []) urls.push(p.url);
  const uniq = [...new Set(urls)];
  try { await chrome.windows.create({ type: 'normal', focused: true, url: uniq.length ? uniq : undefined }); } catch (e) {}
  await chrome.storage.local.set({ parked: [] });
  for (const w of pops) {
    if ((w.tabs || []).every(t => (t.url || t.pendingUrl || '').startsWith(base) || /^https?:/.test(t.url || t.pendingUrl || ''))) {
      try { await chrome.windows.remove(w.id); } catch (e) {}
    }
  }
}

async function findLauncher() {
  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['popup', 'normal'] });
  for (const w of wins) for (const t of w.tabs || []) {
    if ((t.url || t.pendingUrl || '').startsWith(LAUNCHER)) return { w, t };
  }
  return null;
}

async function showLauncher() {
  const f = await findLauncher();
  if (f) {
    await chrome.windows.update(f.w.id, { focused: true, drawAttention: true }).catch(() => {});
    await chrome.tabs.update(f.t.id, { active: true }).catch(() => {});
    return;
  }
  const s = await evaluate();
  if (isLocked(s)) await openPopup(LAUNCHER);
  else await chrome.windows.create({ type: 'normal', url: LAUNCHER, focused: true });
}

// 籠城中は出撃ページをいつも1つ残しておく（閉じても戻ってくる＝Chromeから締め出されない）
let relaunchTimer = null;
chrome.windows.onRemoved.addListener(() => {
  clearTimeout(relaunchTimer);
  relaunchTimer = setTimeout(async () => {
    const s = await getState();
    if (!isLocked(s) || await findLauncher()) return;
    const others = await chrome.windows.getAll();
    const w = await openPopup(LAUNCHER);
    if (others.length) await chrome.windows.update(w.id, { state: 'minimized' }).catch(() => {});
  }, 700);
});

chrome.commands.onCommand.addListener(c => { if (c === 'open-launcher') showLauncher(); });

// ---- 籠城の開始 ----
// meta.key：予定の目印（取り消しに使う） / meta.cancelUntil：この時刻まで取り消せる / meta.fromShared：ほかの端末から広がってきた
async function startLock(minutes, strength, meta) {
  meta = meta || {};
  minutes = Math.min(Math.max(1, Number(minutes) || 0), MAX_LOCK_MIN);
  strength = strength === 2 ? 2 : 1;
  await syncClock();
  let s = await getState();
  await settleReward(s);
  s = await getState();
  const n = nowOf(s);
  const was = isLocked(s);
  const until = Math.max(s.lockUntil || 0, n + minutes * 60e3);   // 延ばせても縮められない
  const start = was ? s.lockStart : n;
  const str = was ? Math.max(s.strength, strength) : strength;      // 強めることはできても弱められない
  const snap = was && s.lockSnap ? s.lockSnap : { shelves: clone(s.shelves), exceptions: clone(s.exceptions || []) };

  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const parked = (s.parked || []).slice();
  for (const w of wins) {
    if (w.incognito) continue;
    for (const t of w.tabs || []) if (t.url && /^https?:/.test(t.url)) parked.push({ title: t.title || t.url, url: t.url });
  }
  const seen = new Set();
  const uniq = parked.filter(p => !seen.has(p.url) && seen.add(p.url)).slice(-50);

  const extendsLock = until > (s.lockUntil || 0) || str > (s.strength || 0);
  await chrome.storage.local.set({
    lockUntil: until, lockStart: start, strength: str, lockSnap: snap, parked: uniq,
    reward: { ...s.reward, on: false }, passes: {},
    lockKey: was ? s.lockKey : (meta.key || ''),
    cancelUntil: was ? s.cancelUntil : (meta.cancelUntil || 0)
  });
  s = await getState();
  await applyRules(s);
  scheduleEnd(s);
  reportLock(s);
  // 三台同時：ほかの端末にも広げる（ほかから来たものは送り返さない）
  if (!meta.fromShared && extendsLock) setTimeout(() => pushSharedLock({ until: s.lockUntil, strength: s.strength, key: s.lockKey, cancelUntil: s.cancelUntil }), 0);
  if (!(await findLauncher()) || !was) await openPopup(LAUNCHER);
  for (const w of wins) { try { await chrome.windows.remove(w.id); } catch (e) {} }
}

// ---- 予定（決めた曜日と時間に、自動で籠城）----
async function checkPlans() {
  const s = await getState();
  const d = new Date(nowOf(s));
  const day = (d.getDay() + 6) % 7;          // 月=0
  const nowMin = d.getHours() * 60 + d.getMinutes();
  for (const p of validPlans(s.plans)) {          // 決まりを守る予定だけ使う
    if (!p.dv || !p.dv[DEVS.indexOf(DEV)] || !p.days || !p.days[day]) continue;
    const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
    const a = toMin(p.from), b = toMin(p.to);
    if (!(b > a) || nowMin < a || nowMin >= b) continue;
    const endAt = new Date(d); endAt.setHours(Math.floor(b / 60), b % 60, 0, 0);
    const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}|${p.from}|${p.to}`;
    if ((s.cancelledKeys || []).includes(key)) continue;              // 始まりに取り消した予定は、もう始めない
    if (isLocked(s) && s.lockUntil >= endAt.getTime() - 60e3 && s.strength >= p.str) continue;
    await startLock(Math.ceil((endAt.getTime() - nowOf(s)) / 60e3), p.str, { key, cancelUntil: nowOf(s) + CANCEL_MIN * 60e3 });
    return;
  }
}

// ---- 設定の同期（GitHub）----
const b64enc = str => btoa(unescape(encodeURIComponent(str)));
const b64dec = str => decodeURIComponent(escape(atob(String(str).replace(/\n/g, ''))));
const SYNC_KEYS = ['shelves', 'exceptions', 'sets', 'plans', 'stamps', 'updatedAt'];
const pickSettings = s => ({ shelves: s.shelves, exceptions: s.exceptions || [], sets: s.sets || [], plans: s.plans || [], stamps: s.stamps || {}, updatedAt: s.updatedAt || 0 });

async function gh(token, method, body, path) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${path || SETTINGS_PATH}`, {
    method,
    cache: 'no-store',
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  return r;
}

let syncing = false, syncAgain = false, pushTimer = null;

// 設定を書き換える処理は1つずつ順番に（同時に走ると、あとの書き込みが前のを消してしまう）
let chain = Promise.resolve();
function serial(fn) { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; }

// 開いている画面に「変わったよ」と知らせる（すぐ描き直す）
const notifyUI = () => chrome.runtime.sendMessage({ type: 'state-changed' }).catch(() => {});

// 閉じたサイトが、すでに開いているタブにあれば閉門の画面へ
async function enforceTabs() {
  const s = await getState();
  const c = compute(s);
  for (const t of await chrome.tabs.query({})) {
    const u = t.url || '';
    if (/^https?:/.test(u) && urlState(u, c) === 0) chrome.tabs.update(t.id, { url: LAUNCHER + '?b=1' }).catch(() => {});
  }
}
// スマホに入っているアプリの一覧（スマホが GitHub に置く）。PC からもスマホのアプリを棚に入れられるように
async function pullPhoneApps(token, force) {
  const s = await getState();
  if (!force && (s.phoneApps || []).length && Date.now() - (s.appsPull || 0) < 5 * 60e3) return;
  try {
    const r = await gh(token, 'GET', null, 'rojo/phone-apps.json');
    if (r.status === 200) {
      const j = await r.json();
      const d = JSON.parse(b64dec(j.content));
      await chrome.storage.local.set({ phoneApps: d.apps || [], appsPull: Date.now() });
    } else await chrome.storage.local.set({ appsPull: Date.now() });
  } catch (e) {}
}

async function syncNow(force) {
  if (syncing) { syncAgain = true; return; }     // 同期中に頼まれた分は、終わってからもう一度
  syncing = true;
  try {
    let n = 0;
    do { syncAgain = false; await syncOnce(force); } while (syncAgain && ++n < 4);
  } finally { syncing = false; }
}

// ---- 三台同時：籠城を3台に広げる（notion-daily の rojo/lock.json）----
// ・終わる時刻は延ばすことしかできない（取り消しは、予定で始まって3分以内のものだけ）
const LOCK_PATH = 'rojo/lock.json';
async function readShared(token) {
  const r = await gh(token, 'GET', null, LOCK_PATH);
  if (r.status === 404) return { data: null, sha: undefined };
  if (r.status !== 200) throw new Error('GitHub ' + r.status);
  const j = await r.json();
  let data = null;
  try { data = JSON.parse(b64dec(j.content)); } catch (e) {}
  return { data, sha: j.sha };
}
async function writeShared(token, mutate) {
  for (let i = 0; i < 3; i++) {
    const { data, sha } = await readShared(token);
    const next = mutate(data || { until: 0, strength: 1, key: '', cancelUntil: 0, cancelled: [] });
    if (!next) return;
    const p = await gh(token, 'PUT', { message: '籠城：三台同時', content: b64enc(JSON.stringify(next)), sha }, LOCK_PATH);
    if (p.ok) { signal('lock'); return; }
    if (p.status !== 409 && p.status !== 422) return;
  }
}
async function pushSharedLock(e) {
  const s = await getState();
  if (!s.sync.token) return;
  const now = nowOf(s);
  try {
    await writeShared(s.sync.token, r => {
      const active = r.until > now;
      if (active && r.until >= e.until && r.strength >= e.strength) return null;   // もう同じか長い
      const longer = !active || e.until >= r.until;
      return {
        until: active ? Math.max(r.until, e.until) : e.until,
        strength: active ? Math.max(r.strength, e.strength) : e.strength,
        key: longer ? e.key : r.key,
        cancelUntil: longer ? e.cancelUntil : r.cancelUntil,
        cancelled: (r.cancelled || []).slice(-20),
        by: DEV
      };
    });
  } catch (err) {}
}
async function pullSharedLock(token) {
  const { data: r } = await readShared(token);
  if (!r) return;
  await serial(async () => {
    const s = await getState();
    const now = nowOf(s);
    const cancelled = [...new Set([...(s.cancelledKeys || []), ...(r.cancelled || [])])].slice(-30);
    await chrome.storage.local.set({ cancelledKeys: cancelled });
    // ほかの端末で取り消された予定の籠城（3分以内）は、ここでも終える
    if (isLocked(s) && s.lockKey && cancelled.includes(s.lockKey) && now < (s.cancelUntil || 0) + 60e3) { await endLock(true); return; }
    if (r.until > now && !(r.key && cancelled.includes(r.key)) && (!isLocked(s) || s.lockUntil < r.until - 30e3 || s.strength < r.strength)) {
      await startLock(Math.ceil((r.until - now) / 60e3), r.strength, { key: r.key, cancelUntil: r.cancelUntil, fromShared: true });
      await enforceTabs();
      notifyUI();
    }
  });
}

async function syncOnce(force) {
  const token = (await getState()).sync.token;
  if (!token) return;
  const setSync = patch => serial(async () => { const cur = await getState(); await chrome.storage.local.set({ sync: { ...cur.sync, ...patch, lastPull: Date.now() } }); });
  try {
    const r = await gh(token, 'GET');
    let remote = null, sha;
    if (r.status === 200) {
      const j = await r.json();
      sha = j.sha;
      try { remote = JSON.parse(b64dec(j.content)); } catch (e) {}
    } else if (r.status !== 404) {
      throw new Error('GitHub ' + r.status);
    }
    // 取ってくる間に変わったかもしれないので、比べるのは「今の」設定と
    // 項目ごとに比べて、新しいほうを残す（2台で別々に変えても両方残る）
    let pushData = null;
    await serial(async () => {
      const cur = pickSettings(await getState());
      const merged = remote && remote.shelves ? mergeSettings(cur, remote) : cur;
      if (!sameSettings(merged, cur)) {
        await chrome.storage.local.set(merged);
        await applyRules();
        await enforceTabs();
        notifyUI();
      }
      if (!remote || !remote.shelves || !sameSettings(merged, remote)) pushData = merged;
    });
    if (pushData) {
      const p = await gh(token, 'PUT', { message: '籠城の設定', content: b64enc(JSON.stringify(pushData, null, 1)), sha });
      if (p.status === 409 || p.status === 422) syncAgain = true;        // 同時にほかの端末が書いた：取り直してやり直す
      else if (!p.ok) throw new Error('GitHub ' + p.status);
      else signal('sync');                                                 // ほかの端末にすぐ知らせる
    }
    await pullPhoneApps(token, force);
    await pullSharedLock(token);
    await setSync({ ok: true, err: '' });
  } catch (e) {
    await setSync({ ok: false, err: String(e.message || e) });
  }
  notifyUI();
}

// ---- 合図（Claude やほかの端末から「今すぐ更新して」）----
// pull = 本体（Mac は git pull が届いたら読み込み直す） / ui = 画面を読み直す / sync = 設定を取りに行く / all = 全部
let ws = null, wsPing = null;
function listen() {
  if (ws && ws.readyState <= 1) return;
  try {
    ws = new WebSocket(SIGNAL.replace('https://', 'wss://') + '/ws');
    ws.onopen = () => { clearInterval(wsPing); wsPing = setInterval(() => { try { ws.send('{}'); } catch (e) {} }, 20000); };
    ws.onmessage = e => { try { const d = JSON.parse(e.data); if (d.event === 'message') onSignal(String(d.message || '').trim()); } catch (err) {} };
    ws.onclose = () => { clearInterval(wsPing); ws = null; };
  } catch (e) { ws = null; }
}
async function onSignal(msg) {
  if (msg === 'sync' || msg === 'all' || msg === 'lock') await syncNow(true);
  if (msg === 'ui' || msg === 'all') await reloadScreens();
  if (msg === 'pull' || msg === 'all') {
    for (let i = 0; i < 24; i++) { await sleep(5000); await selfUpdate(); }   // Mac の見張り役が git pull したら読み込み直す
  }
}
async function reloadScreens() {
  for (const t of await chrome.tabs.query({})) {
    if ((t.url || '').startsWith(LAUNCHER)) chrome.tabs.reload(t.id).catch(() => {});
  }
}
const signal = msg => fetch(SIGNAL, { method: 'POST', body: msg }).catch(() => {});

async function changed(patch) {
  const s = await getState();
  const old = pickSettings(s);
  const now = Math.max(nowOf(s), (s.updatedAt || 0) + 1);
  const stamps = stampChanges(old, { ...old, ...patch }, now);      // どの項目をいつ変えたか
  await chrome.storage.local.set({ ...patch, stamps, updatedAt: now });
  await applyRules();
  await enforceTabs();
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => syncNow(), 800);
}

// ---- 画面へ返す状態 ----
function weekStats(s) {
  const days = [];
  const base = new Date(); base.setHours(0, 0, 0, 0);
  const monday = new Date(base); monday.setDate(base.getDate() - ((base.getDay() + 6) % 7));
  for (let i = 0; i < 7; i++) {
    const a = new Date(monday); a.setDate(monday.getDate() + i);
    const b = new Date(a); b.setDate(a.getDate() + 1);
    let m = 0;
    for (const l of s.stats.locks || []) {
      const st = Math.max(l.start, a.getTime()), en = Math.min(l.end, b.getTime());
      if (en > st) m += (en - st) / 60e3;
    }
    days.push(Math.round(m));
  }
  const weekStart = monday.getTime();
  return {
    days,
    todayIdx: (base.getDay() + 6) % 7,
    done: (s.stats.locks || []).filter(l => l.end >= weekStart).length,
    attempts: (s.stats.attempts || {})[today()] || 0
  };
}

function view(s) {
  const c = compute(s);
  return {
    api: 3,
    device: DEV,
    locked: c.locked,
    now: nowOf(s),
    lockStart: s.lockStart,
    lockUntil: s.lockUntil,
    cancelUntil: c.locked && s.lockKey ? s.cancelUntil : 0,
    pendingPlans: s.pendingPlans,
    strength: s.strength,
    shelves: s.shelves,
    lockSnap: s.lockSnap,
    exceptions: s.exceptions,
    sets: s.sets,
    plans: s.plans,
    parked: s.parked,
    reward: { bal: s.reward.bal, on: c.rewardOn },
    week: weekStats(s),
    sync: { has: !!s.sync.token, ok: s.sync.ok, err: s.sync.err },
    appNames: Object.fromEntries((s.phoneApps || []).map(a => ['app:' + a.pkg, a.name]))
  };
}

// ---- 出撃ページとのやりとり ----
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m || m.type === 'state-changed') return;
  (async () => {
    let after = null;
    const special = await serial(() => handle(m, sender, fn => { after = fn; }));
    if (special !== undefined) { reply(special); return; }
    if (after) await after();
    if (m.type === 'apps') { reply({ apps: (await getState()).phoneApps || [] }); return; }
    reply(view(await getState()));
  })();
  return true;
});

async function handle(m, sender, later) {
  {
    let s = await evaluate();
    const locked = isLocked(s);
    switch (m.type) {
      case 'status':
        if (s.sync.token && Date.now() - (s.sync.lastPull || 0) > 60e3) setTimeout(() => syncNow(), 0);
        break;
      case 'start':
        await startLock(m.minutes, m.strength);
        await enforceTabs();
        break;
      case 'open':
        if (locked) await openPopup(m.url);
        else await chrome.tabs.create({ url: m.url });
        break;
      case 'windows': {
        const me = sender.tab ? sender.tab.windowId : -1;
        const base = chrome.runtime.getURL('');
        const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['popup'] });
        const list = [];
        for (const w of wins) {
          const t = (w.tabs || [])[0];
          if (w.id === me || !t || !t.url || t.url.startsWith(base)) continue;
          list.push({ windowId: w.id, title: t.title, url: t.url, favIconUrl: t.favIconUrl });
        }
        return { windows: list };
      }
      case 'focus':
        try { await chrome.windows.update(m.windowId, { focused: true }); } catch (e) {}
        break;
      case 'setLevel': {            // 棚の開け閉め。dev は 'all' か端末名
        const shelves = clone(s.shelves);
        const sh = shelves.find(x => x.id === m.id);
        if (sh) {
          const v = m.idx === 0 ? [0, 1, 2].includes(m.value) ? m.value : 1 : (m.value ? 1 : 0);
          for (const d of (m.dev === 'all' ? DEVS : [m.dev])) {
            sh.levels[d] = sh.levels[d] || [1, 1, 0];
            sh.levels[d][m.idx] = v;
          }
          await changed({ shelves });
        }
        break;
      }
      case 'addSite': {
        const e = String(m.site || '').startsWith('app:') ? String(m.site) : normEntry(m.site);
        if (e && (e.startsWith('app:') || /\./.test(hostOf(e)))) {
          const shelves = clone(s.shelves);
          for (const x of shelves) x.sites = x.sites.filter(y => y !== e);   // 1つの棚にだけ入れる
          const sh = shelves.find(x => x.id === m.id);
          if (sh) { sh.sites.push(e); await changed({ shelves }); }
        }
        break;
      }
      case 'removeSite': {
        const shelves = clone(s.shelves);
        const sh = shelves.find(x => x.id === m.id);
        if (sh) { sh.sites = sh.sites.filter(y => y !== m.site); await changed({ shelves }); }
        break;
      }
      case 'addException': {
        const e = normEntry(m.url);
        if (e && /\./.test(hostOf(e)) && !(s.exceptions || []).includes(e)) await changed({ exceptions: [...(s.exceptions || []), e] });
        break;
      }
      case 'removeException':
        await changed({ exceptions: (s.exceptions || []).filter(x => x !== m.url) });
        break;
      case 'setPlans':
        if (Array.isArray(m.plans) && !planProblem(m.plans)) {         // 決まりを破る予定は保存しない
          if (locked) await chrome.storage.local.set({ pendingPlans: m.plans });   // 籠城中に変えた予定は、終わってから効く
          else await changed({ plans: m.plans });
        }
        break;
      case 'cancelLock':                 // 予定で始まった籠城を、最初の3分だけ取り消す
        if (locked && s.lockKey && nowOf(s) < s.cancelUntil) {
          const key = s.lockKey;
          await chrome.storage.local.set({ cancelledKeys: [...(s.cancelledKeys || []), key].slice(-30) });
          await endLock(true);
          if (s.sync.token) later(() => writeShared(s.sync.token, r => {
            const next = { ...r, cancelled: [...new Set([...(r.cancelled || []), key])].slice(-20) };
            if (r.key === key) next.until = Math.min(r.until, nowOf(s));
            return next;
          }).catch(() => {}));
        }
        break;
      case 'setSets':
        await changed({ sets: m.sets });
        break;
      case 'reward':
        if (!locked) {
          await settleReward(s);
          const r = (await getState()).reward;
          await chrome.storage.local.set({ reward: { bal: r.bal, on: !!m.on && r.bal > 0, at: Date.now() } });
          await applyRules();
          await enforceTabs();
        }
        break;
      case 'attempt': {
        const a = { ...(s.stats.attempts || {}) };
        a[today()] = (a[today()] || 0) + 1;
        await chrome.storage.local.set({ stats: { ...s.stats, attempts: a } });
        break;
      }
      case 'pass': {               // 10秒待ちを通った
        if (!locked) {
          const c = compute(s);
          let host = '', full = '';
          try { const u = new URL(m.url); host = u.hostname.replace(/^www\./, ''); full = host + u.pathname + u.search; } catch (e) {}
          const hit = Object.keys(c.st).filter(e => c.st[e] === 2 && (isPath(e) ? full.startsWith(e) : host === e || host.endsWith('.' + e)));
          const passes = { ...s.passes };
          for (const e of hit) passes[e] = nowOf(s) + PASS_MIN * 60e3;
          await chrome.storage.local.set({ passes });
          chrome.alarms.create('pass', { delayInMinutes: PASS_MIN + 0.1 });
          await applyRules();
        }
        break;
      }
      case 'connect':              // 他のアプリのつなぎ方（トークン）を借りに行く
        if (!locked) await chrome.tabs.create({ url: `${CONN_ORIGIN}/rojo/extension/app.html?grab=${chrome.runtime.id}` });
        break;
      case 'setToken':
        await chrome.storage.local.set({ sync: { ...s.sync, token: String(m.token || '').trim(), ok: null } });
        later(() => syncNow(true));
        break;
      case 'syncNow':
        later(() => syncNow(true));
        break;
      case 'apps':
        if (s.sync.token) later(() => pullPhoneApps(s.sync.token, Date.now() - (s.appsPull || 0) > 60e3));
        else return { apps: [] };
        break;
      case 'restoreParked':
        if (!locked && s.parked.length) {
          await chrome.windows.create({ url: s.parked.map(p => p.url), type: 'normal' });
          await chrome.storage.local.set({ parked: [] });
        }
        break;
      case 'clearParked':
        if (!locked) await chrome.storage.local.set({ parked: [] });
        break;
    }
    return undefined;
  }
}

// GitHub Pages のページから、トークンを受け取る（他のアプリと同じトークンを使う）
chrome.runtime.onMessageExternal.addListener((m, sender, reply) => {
  (async () => {
    if (!sender.url || !sender.url.startsWith(CONN_ORIGIN + '/') || m.type !== 'setToken' || !m.token) { reply({ ok: false }); return; }
    const s = await getState();
    await chrome.storage.local.set({ sync: { ...s.sync, token: String(m.token).trim(), ok: null } });
    await syncNow();
    reply({ ok: (await getState()).sync.ok === true });
    if (sender.tab) setTimeout(() => chrome.tabs.remove(sender.tab.id).catch(() => {}), 1200);
  })();
  return true;
});

chrome.action.onClicked.addListener(() => showLauncher());

// ---- 自動更新（Mac）：手元のファイルが新しくなっていたら読み込み直す ----
async function selfUpdate() {
  try {
    const s = await getState();
    if (isLocked(s)) return;
    const r = await fetch(chrome.runtime.getURL('manifest.json') + '?t=' + Date.now(), { cache: 'no-store' });
    const disk = (await r.json()).version;
    if (disk && disk !== chrome.runtime.getManifest().version) chrome.runtime.reload();
  } catch (e) {}
}

chrome.alarms.onAlarm.addListener(async a => {
  listen();
  await serial(() => evaluate());
  if (a.name === 'tick') {
    await serial(() => checkPlans());
    const s = await getState();
    // ふだんは3分ごと。失敗していたら毎分やり直す
    if (s.sync.token && (s.sync.ok === false || Date.now() - (s.sync.lastPull || 0) > 3 * 60e3)) await syncNow();
    selfUpdate();
  }
});

function boot() {
  listen();
  chrome.alarms.create('tick', { periodInMinutes: 1 });
  evaluate().then(checkPlans).then(selfUpdate);
}
listen();
chrome.runtime.onStartup.addListener(boot);
chrome.runtime.onInstalled.addListener(boot);
