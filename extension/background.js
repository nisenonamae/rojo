// 籠城 — 本体（見張りの核）
// ロック中：
//  ・普通の窓は開いた瞬間に「集中窓」（ツールバーのないポップアップ窓）へ移す
//  ・拡張機能の管理ページや設定ページは開いた瞬間に出撃ページへ飛ばす
//  ・閉門リストのサイトは Chrome 本体のルール（declarativeNetRequest）で止める
//    → タスクマネージャーでこの拡張機能を止めても、ルールは残る

const LAUNCHER = chrome.runtime.getURL('shell.html');
const MAX_LOCK_MIN = 12 * 60;          // 打ち間違いで閉じ込められないための上限
const OFFLINE_GRACE = 6 * 3600e3;      // ネットにつながらないまま終了時刻を6時間過ぎたら解除

const DEFAULTS = {
  lockStart: 0,
  lockUntil: 0,
  clockOffset: 0,
  blocklist: ['youtube.com', 'x.com', 'twitter.com', 'instagram.com', 'tiktok.com', 'nicovideo.jp', 'twitch.tv'],
  sites: [
    { name: 'Google', url: 'https://www.google.com/' },
    { name: 'Gmail', url: 'https://mail.google.com/' },
    { name: 'GitHub', url: 'https://github.com/' },
    { name: 'Notion', url: 'https://www.notion.so/' }
  ],
  parked: []
};

// ここに挙げたページはロック中に開けない
const FORBIDDEN = [
  'chrome://extensions',
  'chrome://settings',
  'chrome://flags',
  'chrome://management',
  'chrome://serviceworker-internals',
  'chrome://inspect',
  'chrome://extensions-internals',
  'chrome://apps',
  'chrome://os-settings/osPeople',
  'chrome://os-settings/accounts'
];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const getState = () => chrome.storage.local.get(DEFAULTS);
const nowOf = s => Date.now() + (s.clockOffset || 0);
const isLocked = s => nowOf(s) < s.lockUntil;

// ---- 時刻：端末の時計をずらしても解除されないよう、ネットの時刻を使う ----
async function syncClock() {
  try {
    const t0 = Date.now();
    const r = await fetch('https://www.google.com/generate_204', { method: 'HEAD', cache: 'no-store' });
    const t1 = Date.now();
    const d = r.headers.get('date');
    if (!d) return false;
    const offset = new Date(d).getTime() - (t0 + t1) / 2;
    await chrome.storage.local.set({ clockOffset: Math.round(offset) });
    return true;
  } catch (e) {
    return false;
  }
}

// ---- 遮断ルール ----
async function applyRules(s) {
  const domains = (s.blocklist || []).filter(Boolean);
  const old = await chrome.declarativeNetRequest.getDynamicRules();
  const addRules = domains.length ? [
    {
      id: 1, priority: 1,
      action: { type: 'redirect', redirect: { extensionPath: '/shell.html?b=1' } },
      condition: { requestDomains: domains, resourceTypes: ['main_frame'] }
    },
    {
      id: 2, priority: 1,
      action: { type: 'block' },
      condition: {
        requestDomains: domains,
        resourceTypes: ['sub_frame', 'xmlhttprequest', 'media', 'websocket', 'script', 'image', 'font', 'stylesheet', 'object', 'ping', 'other']
      }
    }
  ] : [];
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: old.map(r => r.id),
    addRules
  });
}

async function clearRules() {
  const old = await chrome.declarativeNetRequest.getDynamicRules();
  if (old.length) await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map(r => r.id) });
}

function scheduleEnd(s) {
  if (s.lockUntil) chrome.alarms.create('end', { when: s.lockUntil - (s.clockOffset || 0) + 1000 });
}

// ---- 状態の見直し（イベントのたびに呼ぶ）----
async function evaluate() {
  let s = await getState();
  if (s.lockUntil && nowOf(s) >= s.lockUntil) {
    // 終了の判定だけは、ネットの時刻で確かめてから
    const ok = await syncClock();
    s = await getState();
    const offlineTooLong = Date.now() > s.lockUntil + OFFLINE_GRACE;
    if (nowOf(s) >= s.lockUntil && (ok || offlineTooLong)) {
      await endLock();
      return getState();
    }
    // 確かめられなかったら、ロックを続ける
    await applyRules(s);
    return s;
  }
  if (isLocked(s)) {
    await applyRules(s);
    scheduleEnd(s);
  } else {
    await clearRules();
  }
  return s;
}

async function endLock() {
  await chrome.storage.local.set({ lockUntil: 0, lockStart: 0 });
  await clearRules();
  chrome.alarms.clear('end');
  await reopenGates();
}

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
  try {
    await chrome.windows.create({ type: 'normal', focused: true, url: uniq.length ? uniq : undefined });
  } catch (e) {}
  await chrome.storage.local.set({ parked: [] });
  for (const w of pops) {
    if ((w.tabs || []).every(t => (t.url || t.pendingUrl || '').startsWith(base) || /^https?:/.test(t.url || t.pendingUrl || ''))) {
      try { await chrome.windows.remove(w.id); } catch (e) {}
    }
  }
}

// 出撃ページの窓を探す
async function findLauncher() {
  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['popup', 'normal'] });
  for (const w of wins) for (const t of w.tabs || []) {
    if ((t.url || t.pendingUrl || '').startsWith(LAUNCHER)) return { w, t };
  }
  return null;
}

// 出撃ページを手前に出す（なければ開く）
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

// ---- 集中窓 ----
// 集中窓を開く。Mac では state:'maximized' だと窓が見えない場所にできることがあるので、
// 大きさを数字で指定し、開いたあとで手前に出す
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
  catch (e) { w = await chrome.windows.create({ url, type: 'popup', focused: true }); }   // 画面からはみ出す大きさだったとき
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
  try {
    const w = await chrome.windows.get(tab.windowId);
    return w.type === 'normal';
  } catch (e) {
    return false;
  }
}

chrome.tabs.onCreated.addListener(async tab => {
  const s = await getState();
  if (!isLocked(s)) return;
  if (await inNormalWindow(tab)) convertTab(tab);
});

chrome.windows.onCreated.addListener(async win => {
  const s = await getState();
  if (!isLocked(s) || win.type !== 'normal') return;
  const tabs = await chrome.tabs.query({ windowId: win.id });
  for (const t of tabs) convertTab(t);
});

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  const url = info.url || tab.pendingUrl;
  if (!isForbidden(url)) return;
  const s = await getState();
  if (!isLocked(s)) return;
  chrome.tabs.update(tabId, { url: LAUNCHER }).catch(() => chrome.tabs.remove(tabId).catch(() => {}));
});

// ---- 籠城の開始 ----
const normDomain = d => String(d || '').trim().toLowerCase()
  .replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];

async function startLock(minutes) {
  minutes = Math.min(Math.max(1, Number(minutes) || 0), MAX_LOCK_MIN);
  await syncClock();
  let s = await getState();
  const n = nowOf(s);
  const until = Math.max(s.lockUntil || 0, n + minutes * 60e3);   // 延ばすことはできても縮めることはできない
  const start = isLocked(s) ? s.lockStart : n;

  // 普通の窓のタブは「籠城前のタブ」として預かってから閉じる
  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const parked = (s.parked || []).slice();
  for (const w of wins) {
    if (w.incognito) continue;
    for (const t of w.tabs || []) {
      if (t.url && /^https?:/.test(t.url)) parked.push({ title: t.title || t.url, url: t.url });
    }
  }
  const seen = new Set();
  const uniq = parked.filter(p => !seen.has(p.url) && seen.add(p.url)).slice(-50);

  await chrome.storage.local.set({ lockUntil: until, lockStart: start, parked: uniq });
  s = await getState();
  await applyRules(s);
  scheduleEnd(s);
  await openPopup(LAUNCHER);
  for (const w of wins) { try { await chrome.windows.remove(w.id); } catch (e) {} }
}

// ---- 出撃ページとのやりとり ----
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  (async () => {
    let s = await evaluate();
    const locked = isLocked(s);
    switch (m.type) {
      case 'status':
        break;
      case 'windows': {            // 開いているページ（集中窓）の一覧
        const me = sender.tab ? sender.tab.windowId : -1;
        const base = chrome.runtime.getURL('');
        const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['popup'] });
        const list = [];
        for (const w of wins) {
          const t = (w.tabs || [])[0];
          if (w.id === me || !t || !t.url || t.url.startsWith(base)) continue;
          list.push({ windowId: w.id, title: t.title, url: t.url, favIconUrl: t.favIconUrl });
        }
        reply({ windows: list });
        return;
      }
      case 'focus':
        try { await chrome.windows.update(m.windowId, { focused: true }); } catch (e) {}
        break;
      case 'start':
        await startLock(m.minutes);
        break;
      case 'open':
        if (locked) await openPopup(m.url);
        else await chrome.tabs.create({ url: m.url });
        break;
      case 'addBlock': {           // 締める変更はいつでもすぐ
        const d = normDomain(m.domain);
        if (d && !s.blocklist.includes(d)) {
          await chrome.storage.local.set({ blocklist: [...s.blocklist, d] });
          if (locked) await applyRules(await getState());
        }
        break;
      }
      case 'removeBlock':          // 緩める変更はロック外だけ
        if (!locked) await chrome.storage.local.set({ blocklist: s.blocklist.filter(x => x !== m.domain) });
        break;
      case 'setSites':
        if (!locked) await chrome.storage.local.set({ sites: m.sites });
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
    s = await getState();
    reply({
      locked: isLocked(s),
      now: nowOf(s),
      lockStart: s.lockStart,
      lockUntil: s.lockUntil,
      blocklist: s.blocklist,
      sites: s.sites,
      parked: s.parked
    });
  })();
  return true;
});

chrome.action.onClicked.addListener(() => showLauncher());

// ---- 自動更新（Mac）：手元のファイルが新しくなっていたら読み込み直す ----
// Mac では ~/apps/rojo を1時間ごとに git pull しているので、push すればここで拾える。
// 籠城中は読み込み直さない（更新を抜け道にしないため）。終わってから更新する。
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
  await evaluate();
  if (a.name === 'tick') selfUpdate();
});

function boot() {
  chrome.alarms.create('tick', { periodInMinutes: 1 });
  evaluate().then(selfUpdate);
}
chrome.runtime.onStartup.addListener(boot);
chrome.runtime.onInstalled.addListener(boot);
