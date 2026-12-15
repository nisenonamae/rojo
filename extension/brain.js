// 籠城の頭脳（GitHub Pages から自動で届く。Chromebook でも入れ直し不要）
// 受け持つもの：GitHub との設定の同期・三台同時・更新の合図・スマホのアプリ一覧
// 本体へは頼むだけ。決まり（籠城は延ばすだけ・取り消しは3分以内・籠城中は緩めない）は本体が守る
const SIGNAL = 'https://ntfy.sh/rojo-231d2d30e49a';
const SETTINGS_PATH = 'rojo/settings.json';
const LOCK_PATH = 'rojo/lock.json';
const APPS_PATH = 'rojo/phone-apps.json';

let callId = 0;
const waiting = new Map();
const core = msg => new Promise(res => {
  const id = ++callId;
  waiting.set(id, res);
  parent.postMessage({ rojo: 'b-call', id, msg }, '*');
  setTimeout(() => { if (waiting.has(id)) { waiting.delete(id); res({ error: 'timeout' }); } }, 20000);
});
window.addEventListener('message', e => {
  if (e.source !== parent) return;
  const d = e.data || {};
  if (d.rojo === 'b-reply' && waiting.has(d.id)) { waiting.get(d.id)(d.res || {}); waiting.delete(d.id); }
  if (d.rojo === 'b-event') onEvent(d.ev || {});
});

const b64enc = str => btoa(unescape(encodeURIComponent(str)));
const b64dec = str => decodeURIComponent(escape(atob(String(str).replace(/\n/g, ''))));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const signal = msg => fetch(SIGNAL, { method: 'POST', body: msg }).catch(() => {});

async function readFile(path) {
  const r = await core({ type: 'b:gh', method: 'GET', path });
  if (r.status === 404) return { data: null, sha: undefined };
  if (r.status !== 200 || !r.json) throw new Error('GitHub ' + (r.status || r.error || '?'));
  let data = null;
  try { data = JSON.parse(b64dec(r.json.content)); } catch (e) {}
  return { data, sha: r.json.sha };
}
async function writeFile(path, data, sha, message) {
  const r = await core({ type: 'b:gh', method: 'PUT', path, body: { message, content: b64enc(JSON.stringify(data, null, 1)), sha } });
  return r.status;
}

// ---- 設定の同期：項目ごとに比べて、新しいほうを残す ----
let syncing = false, again = false, lastOk = 0, failed = false;
// 書き合いの歯止め：10分に6回より多く書いたら、30分は書かずに合図もしない（今日、スマホと PC が数百回書き合って ntfy が止まった）
const writes = []; let quietUntil = 0;
function mayWrite() {
  const n = Date.now();
  if (n < quietUntil) return false;
  while (writes.length && n - writes[0] > 10 * 60e3) writes.shift();
  if (writes.length >= 6) { quietUntil = n + 30 * 60e3; writes.length = 0; return false; }
  writes.push(n); return true;
}
async function syncNow(force) {
  if (syncing) { again = true; return; }
  syncing = true;
  try {
    let n = 0;
    do { again = false; await syncOnce(force); } while (again && ++n < 4);
  } finally { syncing = false; }
}

async function syncOnce(force) {
  const st = await core({ type: 'b:get' });
  if (!st || !st.hasToken) return;
  try {
    const { data: remote, sha } = await readFile(SETTINGS_PATH);
    const cur = (await core({ type: 'b:get' })).settings;          // 取ってくる間に変わったかもしれないので、今のと比べる
    const merged = remote && remote.shelves ? mergeSettings(cur, remote) : cur;
    if (!sameSettings(merged, cur)) await core({ type: 'b:applySettings', settings: merged });
    if ((!remote || !remote.shelves || !sameSettings(merged, remote)) && mayWrite()) {
      const code = await writeFile(SETTINGS_PATH, merged, sha, '籠城の設定');
      if (code === 409 || code === 422) again = true;                   // 同時にほかの端末が書いた：取り直してやり直す
      else if (code >= 300 || !code) throw new Error('GitHub ' + code);
      else signal('sync');                                              // ほかの端末にすぐ知らせる
    }
    await pullPhoneApps(force || st.phoneAppsCount === 0 || Date.now() - st.appsPull > 5 * 60e3);
    await pullShared();
    report();                                                          // ほかの端末から籠城が届いたら、すぐ知らせる
    lastOk = Date.now(); failed = false;
    await core({ type: 'b:setLocal', sync: { ok: true, err: '' } });
  } catch (e) {
    failed = true;
    await core({ type: 'b:setLocal', sync: { ok: false, err: String(e.message || e) } });
  }
}

// ---- スマホのアプリ一覧 ----
async function pullPhoneApps(need) {
  if (!need) return;
  try {
    const { data } = await readFile(APPS_PATH);
    if (data && Array.isArray(data.apps)) await core({ type: 'b:setLocal', phoneApps: data.apps });
  } catch (e) {}
}

// ---- セッションを端末どうしで受け渡す（rojo/lock.json：{ v: 2, sessions: [...], cancelled: [...] }）----
// 同じセッション（同じ id）は、終わりは遅いほう・決まりは閉じるほうに合わせる（mergeSession。緩む方向には動かない）
async function writeShared(mutate) {
  for (let i = 0; i < 3; i++) {
    const { data, sha } = await readFile(LOCK_PATH);
    const cur = data && data.v === 2 ? data : { v: 2, sessions: [], cancelled: (data && data.cancelled) || [] };
    const next = mutate(cur);
    if (!next) return;
    const code = await writeFile(LOCK_PATH, next, sha, '籠城：セッション');
    if (code >= 200 && code < 300) { signal('lock'); return; }
    if (code !== 409 && code !== 422) return;
  }
}
async function pushSession(sess, now) {
  await writeShared(r => {
    const list = (r.sessions || []).filter(x => x.until > now - 10 * 60e3);   // 終わって10分たったものは片づける
    const i = list.findIndex(x => x.id === sess.id);
    if (i >= 0) {
      const m = mergeSession(list[i], sess);
      if (sameSession(m, list[i])) return null;
      list[i] = m;
    } else list.push(sess);
    return { v: 2, sessions: list, cancelled: (r.cancelled || []).slice(-20) };
  });
}
async function pullShared() {
  const { data: r } = await readFile(LOCK_PATH);
  if (!r || r.v !== 2) return;
  if ((r.cancelled || []).length) await core({ type: 'b:cancelled', keys: r.cancelled });
  const st = await core({ type: 'b:get' });
  for (const x of r.sessions || []) {
    if (!(x.devs || []).includes(st.device) || x.until <= st.now) continue;
    if (x.key && (r.cancelled || []).includes(x.key)) continue;
    await core({ type: 'b:session', session: x });
  }
}

// ---- 3台の様子：この端末の籠城の状態を、ほかの端末に知らせる ----
// 籠城が変わったときと、30分ごと（起きていることの知らせ）。GitHub ではなく合図と同じ通り道（ntfy）
const STATUS = SIGNAL + '-st';
let lastSt = '', lastStAt = 0;
// ほかの端末の画面に「現在の制限」を出すための、セッションの要約（ntfy の1通に収まる大きさまで）
function briefSessions(list) {
  const out = list.map(x => {
    const sites = (x.block || []).filter(e => !String(e).startsWith('app:'));
    return { id: x.id, l: x.lists || [], d: x.devs || [], by: x.by || '', s: x.start || 0, u: x.until, lv: !!x.live, m: x.mode, c: x.color || '',
      b: sites, na: (x.block || []).length - sites.length, a: (x.allow || []).slice(0, 60) };
  });
  for (let cut = 40; JSON.stringify(out).length > 3000 && cut >= 0; cut -= 10) out.forEach(x => { x.b = x.b.slice(0, cut); x.a = x.a.slice(0, cut); });
  return out;
}
async function report(force) {
  const st = await core({ type: 'b:get' });
  if (!st || !st.device) return;
  const L = st.lock || {};
  const o = { dev: st.device, locked: !!st.locked, until: st.locked ? L.until : 0, start: st.locked ? L.start : 0, color: L.color || '', live: !!L.live, at: Date.now() };
  o.ss = briefSessions(st.sessions || []);
  const key = [o.locked, o.until, o.color, JSON.stringify(o.ss)].join('|');
  if (!force && key === lastSt && Date.now() - lastStAt < 30 * 60e3) return;
  lastSt = key; lastStAt = Date.now();
  fetch(STATUS, { method: 'POST', body: JSON.stringify(o) }).catch(() => { lastSt = ''; });
}

// ---- 本体からの知らせ ----
let pushTimer = null;
async function onEvent(ev) {
  if (ev.type === 'tick' || ev.type === 'sessionStarted' || ev.type === 'lockCancelled') setTimeout(() => report(), 1500);
  const st = await core({ type: 'b:get' });
  if (!st || !st.hasToken) return;
  switch (ev.type) {
    case 'changed':                 // 設定が変わった：少し待ってまとめて送る
      clearTimeout(pushTimer);
      pushTimer = setTimeout(() => syncNow(), 800);
      break;
    case 'syncNow':
      syncNow(true);
      break;
    case 'apps':
      pullPhoneApps(st.phoneAppsCount === 0 || Date.now() - st.appsPull > 60e3);
      break;
    case 'sessionStarted':
      try { await pushSession(ev.session, st.now); } catch (e) {}
      break;
    case 'lockCancelled':
      try {
        await writeShared(r => ({
          v: 2,
          sessions: (r.sessions || []).filter(x => x.key !== ev.key),
          cancelled: [...new Set([...(r.cancelled || []), ev.key])].slice(-20)
        }));
      } catch (e) {}
      break;
    case 'tick':                    // ふだんは3分ごと。失敗していたら毎分
      if (failed || Date.now() - lastOk > 3 * 60e3) syncNow();
      break;
  }
}

// ---- 更新の合図（Claude やほかの端末から）----
let ws = null;
function listen() {
  if (ws && ws.readyState <= 1) return;
  try {
    ws = new WebSocket(SIGNAL.replace('https://', 'wss://') + '/ws');
    ws.onmessage = e => { try { const d = JSON.parse(e.data); if (d.event === 'message') onSignal(String(d.message || '').trim()); } catch (err) {} };
    ws.onclose = () => { ws = null; setTimeout(listen, 5000); };
  } catch (e) { ws = null; setTimeout(listen, 10000); }
}
async function onSignal(msg) {
  if (msg === 'sync' || msg === 'lock' || msg === 'all') syncNow(true);
  if (msg === 'lock') [8000, 25000].forEach(t => setTimeout(() => syncNow(true), t));   // GitHub の返事が遅れても取りこぼさないよう、もう2回
  if (msg === 'ui' || msg === 'all') {
    await core({ type: 'b:reloadScreens' });
    parent.postMessage({ rojo: 'b-reload' }, '*');                     // 頭脳も新しくする
  }
  if (msg === 'pull' || msg === 'all') {
    for (let i = 0; i < 24; i++) { await sleep(5000); await core({ type: 'b:selfUpdate' }); }   // Mac：見張り役が取ってきたら読み込み直す
  }
}

listen();
parent.postMessage({ rojo: 'b-ready' }, '*');
setTimeout(() => report(true), 3000);
setTimeout(() => syncNow(true), 1500);
