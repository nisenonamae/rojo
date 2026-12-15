// 籠城 — 出撃ページの入れ物
// 画面そのものは GitHub Pages から読む（push すれば全端末に自動で届く）。
// 読めないとき（オフライン・github.io を閉門したとき）は、拡張機能の中にある控えの画面を出す。
const REMOTE = 'https://nisenonamae.github.io/rojo/extension/app.html';
const ORIGIN = new URL(REMOTE).origin;
const ui = document.getElementById('ui');
const q = new URLSearchParams(location.search);
q.set('v', chrome.runtime.getManifest().version);

let ready = false;
const fallback = () => { if (!ready) location.replace('app.html' + location.search); };
const timer = setTimeout(fallback, 3500);

window.addEventListener('message', async e => {
  if (e.source !== ui.contentWindow || e.origin !== ORIGIN) return;
  const d = e.data || {};
  if (d.rojo === 'ready') {
    ready = true; clearTimeout(timer); ui.classList.add('on');
    return;
  }
  if (d.rojo === 'title') { document.title = d.title; return; }
  if (d.rojo === 'close') { window.close(); return; }          // 配信の別窓を閉じる
  if (d.rojo === 'nav') {                       // ロック外でページを開く
    if (/^https?:\/\//i.test(d.url)) location.href = d.url;
    return;
  }
  if (d.rojo === 'call') {                      // 拡張機能の本体へ取り次ぐ
    let res;
    try { res = await chrome.runtime.sendMessage(d.msg); } catch (err) { res = { error: String(err) }; }
    ui.contentWindow.postMessage({ rojo: 'reply', id: d.id, res }, ORIGIN);
  }
});

// 本体の状態が変わったら、画面をすぐ描き直させる
chrome.runtime.onMessage.addListener(m => {
  if (m && m.type === 'state-changed' && ui.contentWindow) ui.contentWindow.postMessage({ rojo: 'refresh' }, ORIGIN);
});

// 窓が開いた・閉じたら画面に知らせる
const ping = () => ui.contentWindow && ui.contentWindow.postMessage({ rojo: 'windows' }, ORIGIN);
chrome.windows.onCreated.addListener(() => setTimeout(ping, 800));
chrome.windows.onRemoved.addListener(ping);
chrome.tabs.onUpdated.addListener((id, info) => { if (info.title) ping(); });
window.addEventListener('focus', ping);

// 開くたびに画面のファイルを取り直す（GitHub Pages の古い控えを使わない）
const base = REMOTE.replace(/[^/]+$/, '');
Promise.race([
  Promise.all(['app.html', 'app.js', 'lists.js', 'icons.js', 'rules.js', 'live.js', 'yt.js'].map(f => fetch(base + f, { cache: 'reload' }).catch(() => {}))),
  new Promise(r => setTimeout(r, 1500))
]).then(() => { ui.src = REMOTE + '?' + q.toString(); });
