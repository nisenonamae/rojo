// 籠城 — 本体（見張りの核）
// ・サイトは「棚」に分け、棚ごとに「ふだん」の 開く・10秒待ち・閉じる を決める（端末ごとに別々）
// ・セッション（Freedom と同じ考え方）：ブロックリストを選んで始める。決まり（閉じるもの・開けるもの）は始めたときに写し取り、
//   いくつ重なっても「閉じるほう」に合わせる。セッションは延ばす・強めることしかできない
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
  sessions: [],      // この端末で動いているセッション
  blocklists: null,  // ブロックリスト（3台で共通）
  yt: null,          // YouTube の画面（登録チャンネル・あとで見る・シリーズ・どこまで見たか。3台で共通）
  listUsed: {},      // ブロックリストを最後に使った時刻（並べる順）
  live: [],          // 配信者 [{id, p:'twitch'|'youtube'|'kick', ch, name, ok}]（ok＝籠城中も見てよい）
  liveOk: false,     // この籠城で配信を見てよいか
  liveVids: {},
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
  if (!s.blocklists) {                 // はじめて：ふつう・強い を、同じ中身のブロックリストにする（印はつけない＝ほかの端末のものがあればそちらが勝つ）
    s.blocklists = migrateLists(s.shelves);
    s.plans = (s.plans || []).map(migratePlan);
    s.sets = (s.sets || []).map(x => x.lists ? x : { ...x, lists: [x.str === 2 ? 'strong' : 'normal'] });
    await chrome.storage.local.set({ blocklists: s.blocklists, plans: s.plans, sets: s.sets });
  }
  return s;
}
function migrateLists(shelves) {
  const lv = (sh, i) => ((sh.levels && (sh.levels.mac || sh.levels.cb || sh.levels.phone)) || [1, 1, 0])[i];
  return [
    { id: 'normal', name: 'ふつう', icon: 'door-off', color: '#e0a83e', mode: 'block', shelves: shelves.filter(sh => lv(sh, 1) === 0).map(sh => sh.id), items: [], pin: true },
    { id: 'strong', name: '強い', icon: 'wall', color: '#e06a5a', mode: 'allow', shelves: shelves.filter(sh => lv(sh, 2) === 1).map(sh => sh.id), items: [], pin: true }
  ];
}
const migratePlan = p => p.lists ? p : { ...p, id: p.id || Math.random().toString(36).slice(2, 9), lists: [p.str === 2 ? 'strong' : 'normal'] };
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

// 今動いているセッション（終わりの時刻を過ぎたものは evaluate が片づける）
const activeSessions = s => (s.sessions || []).filter(x => x && x.until > nowOf(s));

function compute(s) {
  const locked = isLocked(s);
  const act = locked ? activeSessions(s) : [];
  const now = nowOf(s);
  const rewardOn = !locked && s.reward.on && s.reward.bal > 0;
  const st = {};
  // ふだんの決まり（籠城中も効く。10秒待ちはセッション中は閉じる）
  for (const sh of s.shelves) {
    if (sh.group === '__deleted') continue;        // 消した棚
    const L = (sh.levels && sh.levels[DEV]) || [1, 1, 0];
    for (const e of sh.sites || []) {
      if (e.startsWith('app:')) continue;          // スマホのアプリはスマホだけが見る
      let v = L[0] ?? 1;
      if (locked && v === 2) v = 0;
      if (!locked && v !== 1 && rewardOn && sh.group !== 'ban') v = 1;
      if (!locked && v !== 1 && (s.passes[e] || 0) > now) v = 1;
      st[e] = stronger(st[e], v);
    }
  }
  // セッション：閉じるものは閉じる。「これだけ開ける」があれば、どのセッションでも開いているものだけ開く
  let strong = false, allowSet = null;
  for (const x of act) {
    for (const e of x.block || []) if (!e.startsWith('app:')) st[e] = 0;
    if (x.mode === 'allow') {
      strong = true;
      const A = new Set(x.allow || []);
      allowSet = allowSet ? new Set([...allowSet].filter(e => A.has(e))) : A;
    }
  }
  if (strong) {
    for (const e in st) if (st[e] === 1 && !allowSet.has(e)) st[e] = 0;
    for (const e of allowSet) if (!e.startsWith('app:') && st[e] !== 0) st[e] = 1;
  }
  let ex = s.exceptions || [];
  for (const x of act) { const E = new Set(x.ex || []); ex = ex.filter(y => E.has(y)); }   // 例外は、始めたときにもあったものだけ
  return { locked, strong, st, ex, rewardOn, act };
}

// ---- 配信：籠城の配信の画面に映すものだけ通す ----
// 通すのは「登録した配信者の、埋め込みの再生画面とチャット」だけ。サイトそのものは棚のとおり
const LIVE_HOME = ['nisenonamae.github.io'];
const chOk = (p, ch) => p === 'youtube' ? /^UC[\w-]{22}$/.test(ch) : /^[a-z0-9_]{2,40}$/i.test(ch);
// YouTube：配信者ごとの「今の配信の動画」（配信の画面が見つけて知らせる。12時間で消える。s.liveVids に持つ）
function livePatterns(st, vids) {
  const ch = reEsc(st.ch);
  const v = (vids || {})[st.id];
  if (st.p === 'youtube' && v && Date.now() - v.at < 12 * 3600e3) return [`^https://www\\.youtube\\.com/embed/${v.vid}([?#]|$)`, ...livePatterns({ ...st, id: '' })];
  if (st.p === 'twitch') return [`^https://player\\.twitch\\.tv/\\?([^#]*&)?channel=${ch}(&|#|$)`, `^https://www\\.twitch\\.tv/embed/${ch}/chat`];
  if (st.p === 'youtube') return [`^https://www\\.youtube(-nocookie)?\\.com/embed/live_stream\\?([^#]*&)?channel=${ch}(&|#|$)`, `^https://www\\.youtube\\.com/live_chat\\?`];
  if (st.p === 'kick') return [`^https://player\\.kick\\.com/${ch}([/?#]|$)`, `^https://kick\\.com/popout/${ch}/chat`];
  return [];
}
function liveAllowed(s) {
  const locked = isLocked(s);
  let list = (s.live || []).filter(x => x && chOk(x.p, x.ch));
  if (locked) {
    const act = activeSessions(s);
    if (act.some(x => !x.live)) return [];                      // どれか1つでも「配信だめ」ならだめ
    list = list.filter(x => x.ok && act.every(y => (y.liveIds || []).includes(x.id)));   // 始めたときに「籠城中もOK」だった人だけ
  }
  return list;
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
  // 配信の画面のチャット（自前）：Twitch のチャットの通信だけ通す（文字だけ）
  if (liveAllowed(s).some(x => x.p === 'twitch'))
    rules.push({ id: 11, priority: 6, action: { type: 'allow' }, condition: { requestDomains: ['irc-ws.chat.twitch.tv'], resourceTypes: ['websocket'], initiatorDomains: LIVE_HOME } });
  // 配信の画面：登録した配信者の再生画面だけ（その中の動画・チャットの通信ごと）通す
  liveAllowed(s).flatMap(x => livePatterns(x, s.liveVids)).slice(0, 60).forEach((re, i) => rules.push({ id: 500 + i, priority: 6, action: { type: 'allowAllRequests' },
    condition: { regexFilter: re, resourceTypes: ['sub_frame'], initiatorDomains: LIVE_HOME } }));
  // 配信の画面は拡張機能の窓の中にあるので、Twitch などが「GitHub のページの中でしか映さない」と断ってくる。
  // 配信の画面から開いた再生画面・チャットだけ、その断りを外す
  rules.push({ id: 8, priority: 7, action: { type: 'modifyHeaders', responseHeaders: [
      { header: 'content-security-policy', operation: 'remove' }, { header: 'x-frame-options', operation: 'remove' }] },
    condition: { requestDomains: ['player.twitch.tv', 'twitch.tv', 'player.kick.com', 'kick.com'], resourceTypes: ['sub_frame'], initiatorDomains: LIVE_HOME } });
  rules.push({ id: 9, priority: 7, action: { type: 'modifyHeaders', responseHeaders: [{ header: 'x-frame-options', operation: 'remove' }] },
    condition: { requestDomains: ['youtube.com'], resourceTypes: ['sub_frame'], initiatorDomains: LIVE_HOME } });
  // 配信中かどうかを読む（本体だけ。棚で閉じていても読む。開くわけではない）
  rules.push({ id: 7, priority: 6, action: { type: 'allow' }, condition: { initiatorDomains: [chrome.runtime.id], requestDomains: ['youtube.com', 'kick.com', 'nicovideo.jp', 'decapi.me'], resourceTypes: ['xmlhttprequest', 'other'] } });
  // 例外（このページだけは開く）
  c.ex.forEach((x, i) => rules.push({ id: 300 + i, priority: 5, action: { type: 'allowAllRequests' }, condition: { urlFilter: '||' + x, resourceTypes: ['main_frame'] } }));

  const old = await chrome.declarativeNetRequest.getDynamicRules();
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map(r => r.id), addRules: rules });
  } catch (e) {
    // 正規表現などで入れられないルールがあったら、10秒待ちを閉じるに切り替えて入れ直す
    const safe = rules.filter(r => r.id < 200 || (r.id >= 300 && r.id < 500));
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
  const ends = (s.sessions || []).map(x => x.until).filter(u => u > nowOf(s));
  if (ends.length) chrome.alarms.create('end', { when: Math.min(...ends) - (s.clockOffset || 0) + 1000 });
}

// ---- セッションの一覧を入れ替える（lockUntil・lockStart は「この端末で一番遅い終わり／一番早い始まり」）----
async function setSessions(list, extra) {
  const ls = list.filter(x => x && x.until);
  const lockUntil = ls.length ? Math.max(...ls.map(x => x.until)) : 0;
  const lockStart = ls.length ? Math.min(...ls.map(x => x.start || x.until)) : 0;
  await chrome.storage.local.set({ sessions: ls, lockUntil, lockStart, ...(extra || {}) });
}

// ---- 状態の見直し（イベントのたびに呼ぶ）----
async function evaluate() {
  let s = await getState();
  const n = nowOf(s);
  if ((s.sessions || []).some(x => n >= x.until)) {
    const ok = await syncClock();          // 終わりの判定は、ネットの時刻で確かめてから
    s = await getState();
    const keep = [], ended = [];
    for (const x of s.sessions || []) {
      const over = nowOf(s) >= x.until && (ok || Date.now() > x.until + OFFLINE_GRACE);
      (over ? ended : keep).push(x);
    }
    if (ended.length) {
      await finishSessions(s, ended, keep, false);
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

// 終わったセッションを片づける（cancelled：取り消し＝ごほうびも記録もつけない）
async function finishSessions(s, ended, keep, cancelled) {
  const patch = {};
  if (!cancelled) {
    let bal = s.reward.bal || 0;
    const locks = (s.stats.locks || []).slice();
    for (const x of ended) {
      const mins = Math.max(0, (Math.min(x.until, nowOf(s)) - (x.start || x.until)) / 60e3);
      bal = Math.min(REWARD_CAP, bal + mins * REWARD_RATE);
      locks.push({ start: x.start, end: Math.min(x.until, nowOf(s)), color: x.color });
    }
    patch.reward = { ...s.reward, bal };
    patch.stats = { ...s.stats, locks: locks.slice(-200) };
  }
  await setSessions(keep, patch);
  chrome.alarms.clear('end');
  const now = await getState();
  if (!isLocked(now)) {
    await chrome.storage.local.set({ lockSnap: null, lockKey: '', cancelUntil: 0, liveOk: false, strength: 1 });
    if (s.pendingPlans) { await chrome.storage.local.set({ pendingPlans: null }); await changed({ plans: s.pendingPlans }); }  // セッション中に変えたスケジュールは、終わってから効く
    await applyRules();
    await reopenGates();
  } else {
    scheduleEnd(now);
    await applyRules();
  }
  notifyUI();
}
async function endLock(cancelled) {
  const s = await getState();
  await finishSessions(s, s.sessions || [], [], !!cancelled);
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
    const u = t.url || t.pendingUrl || '';
    if (u.startsWith(LAUNCHER) && !u.includes('watch=')) return { w, t };     // 配信の別窓は数えない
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

// 配信の別窓：動かしたり大きさを変えたりしたら覚えておく（次に開くときも同じ場所に）
const popWins = new Set();
chrome.windows.onBoundsChanged && chrome.windows.onBoundsChanged.addListener(w => {
  if (!popWins.has(w.id) || w.state !== 'normal') return;
  chrome.storage.local.set({ popBounds: { left: w.left, top: w.top, width: w.width, height: w.height } });
});
chrome.windows.onRemoved.addListener(id => popWins.delete(id));

// ---- セッションを足す・合わせる ----
// sess：{ id, key, devs, until, mode, block, allow, lists, color, live, liveIds, ex, cancelUntil }
// fromShared：ほかの端末から届いた（送り返さない）
const MAX_ENTRIES = 3000;
function cleanSession(x, s) {
  const n = nowOf(s);
  const arr = v => (Array.isArray(v) ? v : []).map(String).slice(0, MAX_ENTRIES);
  return {
    id: String(x.id || '').slice(0, 80), key: String(x.key || '').slice(0, 120),
    devs: arr(x.devs).filter(d => DEVS.includes(d)),
    start: Number(x.start) || n,
    until: Math.min(Number(x.until) || 0, n + (MAX_LOCK_MIN + 2) * 60e3),     // 24時間より先へは延ばせない
    mode: x.mode === 'allow' ? 'allow' : 'block',
    block: arr(x.block), allow: arr(x.allow), lists: arr(x.lists).slice(0, 50),
    color: /^#[0-9a-f]{6}$/i.test(x.color || '') ? x.color : '#e0a83e',
    live: x.live === true, liveIds: arr(x.liveIds), ex: arr(x.ex),
    cancelUntil: Number(x.cancelUntil) || 0,
    by: DEVS.includes(x.by) ? x.by : (String(x.id || '').startsWith('plan:') ? 'plan' : '')   // どこで始めたか
  };
}
async function addSession(raw, fromShared) {
  await syncClock();
  let s = await getState();
  const sess = cleanSession(raw, s);
  if (!sess.id || sess.until <= nowOf(s)) return false;
  if (sess.key && (s.cancelledKeys || []).includes(sess.key)) return false;
  const mine = sess.devs.includes(DEV);
  const list = (s.sessions || []).filter(x => x.until > nowOf(s));
  const i = list.findIndex(x => x.id === sess.id);
  let next = null;
  if (i >= 0) {
    next = mergeSession(list[i], sess);
    if (sameSession(next, list[i])) return false;                  // 何も変わらない
    list[i] = next;
  } else if (mine) {
    next = { ...sess, start: nowOf(s) };
    list.push(next);
  }
  // 自分の端末が入っていないセッションは、ほかの端末に広げるだけ
  if (!fromShared) brainEvent({ type: 'sessionStarted', session: next || sess });
  if (!next) return false;

  await settleReward(s);
  s = await getState();
  const was = isLocked(s);
  let parked = s.parked || [], wins = [];
  if (!was) {
    wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
    parked = parked.slice();
    for (const w of wins) {
      if (w.incognito) continue;
      for (const t of w.tabs || []) if (t.url && /^https?:/.test(t.url)) parked.push({ title: t.title || t.url, url: t.url });
    }
    const seen = new Set();
    parked = parked.filter(p => !seen.has(p.url) && seen.add(p.url)).slice(-50);
  }
  await setSessions(list, { parked, reward: { ...s.reward, on: false }, passes: {} });
  s = await getState();
  await applyRules(s);
  scheduleEnd(s);
  reportLock(s);
  if (!was) {
    if (!(await findLauncher())) await openPopup(LAUNCHER);
    for (const w of wins) { try { await chrome.windows.remove(w.id); } catch (e) {} }
  }
  return true;
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ---- 予定（決めた曜日と時間に、自動で籠城）----
function duePlan(s) {                       // 今始まるべきスケジュール（なければ null）
  const d = new Date(nowOf(s));
  const day = (d.getDay() + 6) % 7;          // 月=0
  const nowMin = d.getHours() * 60 + d.getMinutes();
  const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
  for (const p of validPlans(s.plans)) {          // 決まりを守るスケジュールだけ使う
    if (!p.dv || !p.dv[DEVS.indexOf(DEV)] || !p.days || !p.days[day]) continue;
    const a = toMin(p.from), b = toMin(p.to);
    if (!(b > a) || nowMin < a || nowMin >= b) continue;
    const endAt = new Date(d); endAt.setHours(Math.floor(b / 60), b % 60, 0, 0);
    const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}|${p.id || p.from + '-' + p.to}`;
    if ((s.cancelledKeys || []).includes(key)) continue;              // 始まりに取り消したものは、もう始めない
    if (activeSessions(s).some(x => x.id === 'plan:' + key)) continue;
    return { p, key, endAt: endAt.getTime() };
  }
  return null;
}

// 予定で籠城を始める前に、設定が新しいか確かめる。
// スリープしていた端末が、ほかの端末で消した予定で閉じ込めないように（最大20秒待つ。つながらなければそのまま始める）
async function freshBeforePlan() {
  const s = await getState();
  if (!s.sync.token || !duePlan(s)) return;
  if (s.sync.ok === true && Date.now() - (s.sync.lastPull || 0) < 5 * 60e3) return;
  const before = s.sync.lastPull || 0;
  await ensureBrain();
  brainEvent({ type: 'syncNow', force: true });
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    if (((await getState()).sync.lastPull || 0) > before) return;
    if (i === 6) brainEvent({ type: 'syncNow', force: true });   // 頭脳の起動待ちだったときのため、もう一度
  }
}

async function checkPlans() {
  const s = await getState();
  const due = duePlan(s);
  if (!due) return;
  const p = migratePlan(due.p);
  const r = sessionRules(p.lists || [], s);
  // スケジュールのセッションは、そのスケジュールに入っている端末どうしで同じもの（同じ id）
  await addSession({
    id: 'plan:' + due.key, key: due.key,
    devs: DEVS.filter((d, i) => p.dv && p.dv[i]),
    until: due.endAt, ...r, live: p.live === true,
    liveIds: (s.live || []).filter(x => x.ok).map(x => x.id),
    ex: (s.exceptions || []).slice(),
    cancelUntil: nowOf(s) + CANCEL_MIN * 60e3
  });
}

// ---- 設定（GitHub への同期は頭脳が受け持つ）----
const SYNC_KEYS = ['shelves', 'exceptions', 'sets', 'plans', 'live', 'blocklists', 'stamps', 'updatedAt'];
const pickSettings = s => ({ shelves: s.shelves, exceptions: s.exceptions || [], sets: s.sets || [], plans: s.plans || [], live: s.live || [], blocklists: s.blocklists || [], ...(s.yt ? { yt: s.yt } : {}), stamps: s.stamps || {}, updatedAt: s.updatedAt || 0 });

async function gh(token, method, body, path) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${path || SETTINGS_PATH}`, {
    method,
    cache: 'no-store',
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  return r;
}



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
// ==== 頭脳との窓口 ====
// 同期・三台同時・合図・スマホのアプリ一覧などの「機能」は、頭脳（brain.js）が受け持つ。
// 頭脳は GitHub Pages から自動で届き、見えない窓（offscreen.html）の中で動く。
// 本体はここで頼みを受けるが、決まり（籠城は延ばすだけ・取り消しは3分以内・籠城中は緩めない）は本体が守る。
const OFFSCREEN = chrome.runtime.getURL('offscreen.html');
async function ensureBrain() {
  try {
    if (chrome.runtime.getContexts) {
      const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
      if (ctx.length) return;
    }
    await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['IFRAME_SCRIPTING'], justification: '同期と合図を受け持つ頭脳を動かす' });
  } catch (e) {}
}
const brainEvent = ev => chrome.runtime.sendMessage({ to: 'brain', ev }).catch(() => {});

async function reloadScreens() {
  for (const t of await chrome.tabs.query({})) {
    if ((t.url || '').startsWith(LAUNCHER)) chrome.tabs.reload(t.id).catch(() => {});
  }
}

// YouTube の画面で使うもの（登録チャンネル・あとで見る・シリーズ・どこまで見たか）。決まり（閉じる・開ける）には関わらない
function cleanYt(y) {
  const str = (v, n) => String(v == null ? '' : v).slice(0, n);
  const arr = (a, n) => Array.isArray(a) ? a.slice(0, n) : [];
  const id = v => /^[\w-]{1,64}$/.test(String(v || ''));
  const pos = {};
  if (y.pos && typeof y.pos === 'object') {
    const e = Object.entries(y.pos).filter(([k, v]) => /^[\w-]{11}$/.test(k) && Array.isArray(v)).sort((a, b) => (b[1][2] || 0) - (a[1][2] || 0)).slice(0, 400);
    // [見た秒, 長さ, いつ, 見終わった, 題名, チャンネル名, チャンネル id]（題名などは見かけの途中のものだけ：ほかの端末の「続きから」に出す）
    for (const [k, v] of e) pos[k] = [Math.max(0, Number(v[0]) || 0), Math.max(0, Number(v[1]) || 0), Number(v[2]) || 0, v[3] ? 1 : 0, ...(v[3] ? [] : [str(v[4], 120), str(v[5], 60), str(v[6], 64)])];
  }
  return {
    ch: arr(y.ch, 300).filter(c => c && id(c.id)).map(c => ({ id: str(c.id, 64), name: str(c.name, 80), av: str(c.av, 300) })),
    later: arr(y.later, 200).filter(x => x && /^[\w-]{11}$/.test(String(x.v || ''))).map(x => ({ v: str(x.v, 11), t: str(x.t, 200), c: str(x.c, 64), cn: str(x.cn, 80), len: str(x.len, 12), at: Number(x.at) || 0 })),
    pl: arr(y.pl, 100).filter(x => x && id(x.id)).map(x => ({ id: str(x.id, 64), t: str(x.t, 200), c: str(x.c, 64), cn: str(x.cn, 80), n: Number(x.n) || 0, at: Number(x.at) || 0 })),
    rate: y.rate && typeof y.rate === 'object' ? Object.fromEntries(Object.entries(y.rate).filter(([k, v]) => id(k) && v >= 0.25 && v <= 3).slice(0, 300)) : {},
    pos
  };
}
const sanitizeSettings = o => ({
  shelves: Array.isArray(o.shelves) ? o.shelves : [],
  exceptions: Array.isArray(o.exceptions) ? o.exceptions : [],
  sets: Array.isArray(o.sets) ? o.sets : [],
  plans: Array.isArray(o.plans) ? o.plans : [],
  live: Array.isArray(o.live) ? o.live : [],
  blocklists: Array.isArray(o.blocklists) && o.blocklists.length ? o.blocklists : undefined,
  yt: o.yt && typeof o.yt === 'object' ? cleanYt(o.yt) : undefined,
  stamps: o.stamps && typeof o.stamps === 'object' ? o.stamps : {},
  updatedAt: Number(o.updatedAt) || 0
});

// 頭脳からの頼み（offscreen.html からだけ受ける）
async function handleBrain(m) {
  const s = await getState();
  switch (m.type) {
    case 'b:get':
      return {
        device: DEV, now: nowOf(s), locked: isLocked(s), hasToken: !!s.sync.token,
        settings: pickSettings(s),
        lock: { until: s.lockUntil, start: s.lockStart || 0, color: mainSession(s) ? mainSession(s).color : '', live: activeSessions(s).every(x => x.live) },
        sessions: activeSessions(s),
        cancelledKeys: s.cancelledKeys || [],
        sync: { ok: s.sync.ok, lastPull: s.sync.lastPull || 0 },
        appsPull: s.appsPull || 0, phoneAppsCount: (s.phoneApps || []).length
      };
    case 'b:gh': {                 // GitHub へのお使い。トークンは本体の中から出さない。触れるのは rojo/ の中だけ
      if (!s.sync.token) return { status: 0 };
      const path = String(m.path || '');
      if (!/^rojo\/[\w.-]+\.json$/.test(path)) return { status: 403 };
      try {
        const r = await gh(s.sync.token, m.method === 'PUT' ? 'PUT' : 'GET', m.body, path);
        let json = null;
        try { json = await r.json(); } catch (e) {}
        return { status: r.status, json };
      } catch (e) { return { status: 0, error: String(e) }; }
    }
    case 'b:applySettings':        // 合わせた設定を入れる（籠城中は、始めたときの設定と閉じるほうを使うので緩まない）
      await serial(async () => {
        const cur = pickSettings(await getState());
        const next = sanitizeSettings(m.settings || {});
        if (!next.shelves.length || sameSettings(next, cur)) return;
        if (!next.blocklists) delete next.blocklists;
        next.plans = next.plans.map(migratePlan);
        await chrome.storage.local.set(next);
        await applyRules();
        await enforceTabs();
        notifyUI();
      });
      return { ok: true };
    case 'b:session':              // ほかの端末から届いたセッション（延ばす・強めることしかできない・24時間まで）
      await serial(async () => {
        if (await addSession(m.session || {}, true)) { await enforceTabs(); notifyUI(); }
      });
      return { ok: true };
    case 'b:cancelled':            // ほかの端末で取り消されたスケジュール（取り消せるのは、始まって3分以内のものだけ）
      await serial(async () => {
        const st = await getState();
        const keys = [...new Set([...(st.cancelledKeys || []), ...(m.keys || []).map(String)])].slice(-30);
        await chrome.storage.local.set({ cancelledKeys: keys });
        const n = nowOf(st);
        const drop = (st.sessions || []).filter(x => x.key && keys.includes(x.key) && n < (x.cancelUntil || 0) + 60e3);
        if (drop.length) await finishSessions(st, drop, (st.sessions || []).filter(x => !drop.includes(x)), true);
      });
      return { ok: true };
    case 'b:setLocal': {           // 頭脳が書けるのは、スマホのアプリ一覧と同期の結果だけ
      const p = {};
      if (Array.isArray(m.phoneApps)) { p.phoneApps = m.phoneApps; p.appsPull = Date.now(); }
      if (m.sync) p.sync = { ...s.sync, ok: !!m.sync.ok, err: String(m.sync.err || ''), lastPull: Date.now() };
      if (Object.keys(p).length) await chrome.storage.local.set(p);
      if (m.sync || m.phoneApps) notifyUI();
      return { ok: true };
    }
    case 'b:reloadScreens': await reloadScreens(); return { ok: true };
    case 'b:selfUpdate': await selfUpdate(); return { ok: true };
  }
  return { error: 'unknown' };
}

async function changed(patch) {
  const s = await getState();
  const old = pickSettings(s);
  const now = Math.max(nowOf(s), (s.updatedAt || 0) + 1);
  const stamps = stampChanges(old, { ...old, ...patch }, now);      // どの項目をいつ変えたか
  await chrome.storage.local.set({ ...patch, stamps, updatedAt: now });
  await applyRules();
  await enforceTabs();
  brainEvent({ type: 'changed' });                  // 頭脳が GitHub に送る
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

// 一番遅く終わるセッション（画面の輪・色・延長の相手）
function mainSession(s) {
  const act = activeSessions(s);
  return act.length ? act.reduce((a, b) => b.until > a.until ? b : a) : null;
}
function view(s) {
  const c = compute(s);
  const ms = mainSession(s);
  const cancellable = activeSessions(s).filter(x => x.key && nowOf(s) < (x.cancelUntil || 0));
  return {
    api: 3,
    device: DEV,
    locked: c.locked,
    now: nowOf(s),
    lockStart: s.lockStart,
    lockUntil: s.lockUntil,
    cancelUntil: cancellable.length ? Math.max(...cancellable.map(x => x.cancelUntil)) : 0,
    pendingPlans: s.pendingPlans,
    sessions: activeSessions(s),
    main: ms ? { id: ms.id, color: ms.color, start: ms.start, until: ms.until, lists: ms.lists } : null,
    blocklists: s.blocklists || [],
    listUsed: s.listUsed || {},
    shelves: s.shelves,
    exceptions: s.exceptions,
    sets: s.sets,
    plans: s.plans,
    live: s.live || [],
    yt: s.yt || { ch: [], later: [], pl: [], rate: {}, pos: {} },
    liveOk: c.locked ? activeSessions(s).every(x => x.live) : true,
    liveNow: liveAllowed(s).map(x => x.id),          // 今この画面で見られる配信者
    parked: s.parked,
    reward: { bal: s.reward.bal, on: c.rewardOn },
    week: weekStats(s),
    sync: { has: !!s.sync.token, ok: s.sync.ok, err: s.sync.err },
    appNames: Object.fromEntries((s.phoneApps || []).map(a => ['app:' + a.pkg, a.name]))
  };
}

// 配信中かどうかを調べるために、配信サイトのページを読む（読むだけ。開くわけではない。待たせないよう、ほかの頼みと並べない）
async function peek(u, body) {
  u = String(u || '');
  if (!/^https:\/\/(www\.youtube\.com|kick\.com|live\.nicovideo\.jp|decapi\.me)\//.test(u)) return { error: 'host' };
  if (body != null && !/^https:\/\/www\.youtube\.com\/youtubei\/v1\/(browse|next|search|player)(\?|$)/.test(u)) return { error: 'post' };   // 送れるのは YouTube の読み取りだけ
  try {
    const r = await fetch(u, body != null
      ? { method: 'POST', credentials: 'omit', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'Accept-Language': 'ja' }, body: String(body).slice(0, 20000) }
      : { credentials: 'omit', cache: 'no-store', headers: { 'Accept-Language': 'ja' } });
    const t = await r.text();
    return { status: r.status, url: r.url, text: t.slice(0, 1500000) };
  } catch (e) { return { error: String(e) }; }
}

// ---- 出撃ページとのやりとり ----
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m || m.type === 'state-changed' || m.to) return;
  if (m.type === 'peek') { peek(m.url, m.body).then(reply); return true; }
  if (String(m.type || '').startsWith('b:')) {             // 頭脳から（見えない窓からだけ受ける）
    if (!sender.url || !sender.url.startsWith(OFFSCREEN)) return;
    handleBrain(m).then(reply, e => reply({ error: String(e) }));
    return true;
  }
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
        if (s.sync.token && Date.now() - (s.sync.lastPull || 0) > 60e3) brainEvent({ type: 'syncNow' });
        break;
      case 'start': {                    // セッションを始める：ブロックリスト・端末・時間を選んで
        const lists = (Array.isArray(m.lists) ? m.lists : []).map(String);
        const devs = (Array.isArray(m.devs) ? m.devs : []).filter(d => DEVS.includes(d));
        const minutes = Math.min(Math.max(1, Number(m.minutes) || 0), MAX_LOCK_MIN);
        if (!lists.length || !devs.length) return { ...view(s), err: 'pick' };
        const r = sessionRules(lists, s);
        await addSession({
          id: newId(), by: DEV, devs, until: nowOf(s) + minutes * 60e3, ...r,
          live: m.live === true, liveIds: (s.live || []).filter(x => x.ok).map(x => x.id),
          ex: (s.exceptions || []).slice()
        });
        // 使った順に並べるため、使った時刻を残す（端末の中だけ）
        const used = { ...(s.listUsed || {}) }; lists.forEach(id => used[id] = Date.now());
        await chrome.storage.local.set({ listUsed: used });
        await enforceTabs();
        break;
      }
      case 'extend': {                   // セッションを延ばす（縮めることはできない・今から24時間まで）
        const x = activeSessions(s).find(y => y.id === m.id) || mainSession(s);
        const add = Math.min(Math.max(1, Number(m.minutes) || 0), MAX_LOCK_MIN);
        if (x) await addSession({ ...x, until: Math.min(x.until + add * 60e3, nowOf(s) + MAX_LOCK_MIN * 60e3) });
        break;
      }
      case 'tighten': {                  // セッション中にブロックリストを強めたら、動いているセッションにも足す（緩む分は合わせるときに捨てられる）
        for (const x of activeSessions(s)) {
          const lists = x.lists || [];
          if (!lists.length) continue;
          const r = sessionRules(lists, s);
          await addSession({ ...x, ...r, lists, color: x.color });
        }
        await enforceTabs();
        break;
      }
      case 'setShelves': {               // 棚そのものを直す（名前・まとまり・並び・足す・消す。消したものは印を残す）
        const GR = ['study', 'look', 'work', 'fun', 'ban', '__deleted'];
        const lv = a => Array.isArray(a) ? [0, 1, 2].map(i => [0, 1, 2].includes(a[i]) ? a[i] : (i === 2 ? 0 : 1)) : [1, 1, 0];
        const list = (Array.isArray(m.shelves) ? m.shelves : []).slice(0, 200).filter(x => x && x.id).map(x => ({
          id: String(x.id).slice(0, 40), name: String(x.name || '').slice(0, 30), group: GR.includes(x.group) ? x.group : 'fun',
          sites: (Array.isArray(x.sites) ? x.sites : []).map(String).slice(0, 2000),
          levels: Object.fromEntries(DEVS.map(d => [d, lv(x.levels && x.levels[d])]))
        }));
        if (list.length) await changed({ shelves: list });
        break;
      }
      case 'setLists': {                 // ブロックリストを保存する（消したものは deleted の印を残して、ほかの端末にも消えたと伝える）
        const list = (Array.isArray(m.lists) ? m.lists : []).slice(0, 300).map(l => ({
          id: String(l.id || newId()).slice(0, 40), name: String(l.name || '').slice(0, 40), icon: String(l.icon || 'list').slice(0, 40),
          color: /^#[0-9a-f]{6}$/i.test(l.color || '') ? l.color : '#e0a83e', mode: l.mode === 'allow' ? 'allow' : 'block',
          shelves: (l.shelves || []).map(String).slice(0, 100), items: (l.items || []).map(String).slice(0, 2000),
          pin: !!l.pin, ...(l.deleted ? { deleted: true } : {})
        }));
        await changed({ blocklists: list });
        break;
      }
      case 'popout': {                   // 配信を別の窓で見る（タブとアドレスの帯がない窓。前に置いた場所・大きさで開く）
        const id = String(m.watch || '').replace(/[^\w-]/g, '').slice(0, 40);
        if (!id) break;
        const b = s.popBounds || {};
        const opt = { url: LAUNCHER + '?watch=' + id, type: 'popup', focused: true };
        if (b.width) Object.assign(opt, { left: b.left, top: b.top, width: b.width, height: b.height });
        else Object.assign(opt, { width: 640, height: 760 });
        try { const w = await chrome.windows.create(opt); popWins.add(w.id); }
        catch (e) { const w = await chrome.windows.create({ url: opt.url, type: 'popup', focused: true }); popWins.add(w.id); }
        break;
      }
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
        if (Array.isArray(m.plans) && !planProblem(m.plans)) {         // 決まりを破るスケジュールは保存しない
          m.plans = m.plans.map(migratePlan);
          if (locked) await chrome.storage.local.set({ pendingPlans: m.plans });   // 籠城中に変えた予定は、終わってから効く
          else await changed({ plans: m.plans });
        }
        break;
      case 'cancelLock': {               // スケジュールで始まったセッションを、最初の3分だけ取り消す
        const n = nowOf(s);
        const drop = activeSessions(s).filter(x => x.key && n < (x.cancelUntil || 0));
        if (drop.length) {
          await chrome.storage.local.set({ cancelledKeys: [...(s.cancelledKeys || []), ...drop.map(x => x.key)].slice(-30) });
          await finishSessions(s, drop, (s.sessions || []).filter(x => !drop.includes(x)), true);
          drop.forEach(x => brainEvent({ type: 'lockCancelled', key: x.key, now: n }));
        }
        break;
      }
      case 'setSets':
        await changed({ sets: m.sets });
        break;
      case 'liveVid': {                              // YouTube の今の配信を、この配信者のものとして通す
        const x = (s.live || []).find(y => y.id === m.id);
        if (x && x.p === 'youtube' && /^[\w-]{11}$/.test(String(m.vid || ''))) {
          const vids = Object.fromEntries(Object.entries(s.liveVids || {}).filter(([k, v]) => Date.now() - v.at < 12 * 3600e3));
          vids[x.id] = { vid: m.vid, at: Date.now() };
          await chrome.storage.local.set({ liveVids: vids });
          await applyRules();
        }
        break;
      }
      case 'setYt':                                  // YouTube の画面の状態（決まりには関わらないので籠城中も変えられる）
        await changed({ yt: cleanYt(m.yt || {}) });
        break;
      case 'setLive': {                              // 配信者の一覧（籠城中に足した人・OKにした人は、籠城が終わるまで見られない）
        const list = (Array.isArray(m.live) ? m.live : []).filter(x => x && x.id && chOk(x.p, x.ch)).slice(0, 60)
          .map(x => ({ id: String(x.id), p: x.p, ch: String(x.ch), name: String(x.name || x.ch).slice(0, 60), ok: !!x.ok, ...(x.h ? { h: String(x.h).slice(0, 60) } : {}) }));
        await changed({ live: list });
        break;
      }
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
        brainEvent({ type: 'syncNow', force: true });
        break;
      case 'syncNow':
        brainEvent({ type: 'syncNow', force: true });
        break;
      case 'apps':
        brainEvent({ type: 'apps' });
        if ((s.phoneApps || []).length) return { apps: s.phoneApps };
        later(async () => { for (let i = 0; i < 12 && !((await getState()).phoneApps || []).length; i++) await sleep(500); });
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
    brainEvent({ type: 'syncNow', force: true });
    await sleep(4000);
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
  await ensureBrain();
  await serial(() => evaluate());
  if (a.name === 'tick') {
    await freshBeforePlan();                    // 外で待つ（待つ間も設定の受け取りは止めない）
    await serial(() => checkPlans());
    brainEvent({ type: 'tick' });                  // 同期などは頭脳が決める
    selfUpdate();
  }
});

function boot() {
  ensureBrain();
  chrome.alarms.create('tick', { periodInMinutes: 1 });
  serial(() => evaluate()).then(freshBeforePlan).then(() => serial(() => checkPlans())).then(selfUpdate);
}
ensureBrain();
chrome.runtime.onStartup.addListener(boot);
chrome.runtime.onInstalled.addListener(boot);
