// 籠城：配信の画面（GitHub Pages から自動で届く）
// ・登録した配信者を並べ、配信中かどうかを1分ごとに調べる
// ・押すと、映像とチャットだけの画面で見る（おすすめ・関連動画は出ない）
// ・籠城中は「籠城中もOK」にした人だけ（籠城を始めたとき「配信 ✓」にしたときだけ）
const LIVE_PARENT = 'nisenonamae.github.io';
const PF = {
  twitch: { ic: 'brand-twitch', col: '#9146ff' },
  youtube: { ic: 'brand-youtube', col: '#ff3b3b' },
  kick: { ic: 'brand-kick', col: '#53fc18' }
};
const liveStat = {};          // id → { on, title, thumb, vid, at }
let watching = null, listScroll = 0, liveTimer = null, adding = false;

const lid = () => Math.random().toString(36).slice(2, 9);
const txt = u => fetch(u, { cache: 'no-store' }).then(r => r.text());
const peek = async u => { const r = await send({ type: 'peek', url: u }); return r && r.text ? r : null; };

// ---- 入力から配信者を見分ける ----
async function parseStreamer(raw) {
  let v = raw.trim();
  if (!v) return null;
  const m = v.match(/(?:twitch\.tv\/)([A-Za-z0-9_]{2,40})/i);
  if (m) return { p: 'twitch', ch: m[1].toLowerCase(), name: m[1] };
  const k = v.match(/(?:kick\.com\/)([A-Za-z0-9_]{2,40})/i);
  if (k) return { p: 'kick', ch: k[1].toLowerCase(), name: k[1] };
  const uc = v.match(/(UC[\w-]{22})/);
  const hd = v.match(/youtube\.com\/(@[^/?#\s]+)/i) || (v.startsWith('@') ? [0, v] : null);
  if (uc || hd) {
    const page = await peek(uc ? `https://www.youtube.com/channel/${uc[1]}` : `https://www.youtube.com/${encodeURI(decodeURI(hd[1]))}`);
    const t = page ? page.text : '';
    const id = uc ? uc[1] : ((t.match(/"externalId":"(UC[\w-]{22})"/) || t.match(/<meta itemprop="identifier" content="(UC[\w-]{22})"/) || t.match(/"channelId":"(UC[\w-]{22})"/) || [])[1]);
    if (!id) return { err: 1 };
    const nm = (t.match(/<meta property="og:title" content="([^"]+)"/) || [])[1];
    return { p: 'youtube', ch: id, name: nm ? decodeHtml(nm) : (hd ? hd[1] : id), h: hd ? hd[1] : '' };
  }
  if (/^[A-Za-z0-9_]{2,40}$/.test(v)) return { p: 'twitch', ch: v.toLowerCase(), name: v };   // 名前だけなら Twitch
  return { err: 1 };
}
function decodeHtml(s) { const d = document.createElement('textarea'); d.innerHTML = s; return d.value; }

// ---- 配信中か調べる ----
async function check(x) {
  const o = { on: false, title: '', thumb: '', vid: '', at: Date.now() };
  try {
    if (x.p === 'twitch') {
      const up = await txt(`https://decapi.me/twitch/uptime/${x.ch}`);
      o.on = !/offline|not found|error/i.test(up);
      if (o.on) {
        o.title = (await txt(`https://decapi.me/twitch/title/${x.ch}`)).trim();
        o.thumb = `https://static-cdn.jtvnw.net/previews-ttv/live_user_${x.ch}-440x248.jpg?t=${Math.floor(Date.now() / 60000)}`;
      }
    } else if (x.p === 'youtube') {
      const r = await peek(`https://www.youtube.com/channel/${x.ch}/live`);
      const t = r ? r.text : '';
      // /live は、配信中ならその配信の視聴ページになる（していなければチャンネルのページ）
      const main = (t.match(/"currentVideoEndpoint":\{[^{]*\{[^{]*\{[^}]*"url":"\/watch\?v=([\w-]{11})/) || [])[1] || '';
      const upcoming = /"isUpcoming":true|"upcomingEventData"/.test(t.slice(0, 400000));
      o.on = !!main && !upcoming;
      if (o.on) {
        o.vid = main;
        o.title = decodeHtml(((t.match(/"playerOverlayVideoDetailsRenderer":\{"title":\{"simpleText":"((?:[^"\\]|\\.)*)"/) || [])[1] || '').replace(/\\u0026/g, '&').replace(/\\"/g, '"'));
        o.thumb = `https://i.ytimg.com/vi/${o.vid}/mqdefault_live.jpg?t=${Math.floor(Date.now() / 60000)}`;
      }
    } else if (x.p === 'kick') {
      const r = await peek(`https://kick.com/api/v2/channels/${x.ch}`);
      const j = r ? JSON.parse(r.text) : null;
      o.on = !!(j && j.livestream);
      if (o.on) { o.title = j.livestream.session_title || ''; o.thumb = (j.livestream.thumbnail && j.livestream.thumbnail.url) || ''; }
    }
  } catch (e) { o.err = 1; }
  liveStat[x.id] = o;
}
async function checkAll(force) {
  const list = (st && st.live) || [];
  await Promise.all(list.filter(x => force || !liveStat[x.id] || Date.now() - liveStat[x.id].at > 55e3).map(check));
  noteStarts();
  if (tab === 4 && !watching) renderLive();
  if (watching) renderOthers();
}

// ---- 一覧 ----
const canWatch = x => !st.locked || (st.liveNow || []).includes(x.id);
function renderLive() {
  const box = $('#s4');
  if (!box || watching) return;
  const list = (st.live || []).slice().sort((a, b) => (liveStat[b.id] && liveStat[b.id].on ? 1 : 0) - (liveStat[a.id] && liveStat[a.id].on ? 1 : 0));
  const head = st.locked
    ? `<div class="lvh">${ic('lock', 16)}${ic(st.liveOk ? 'broadcast' : 'broadcast-off', 18)}</div>` : '';
  box.innerHTML = head + `<div class="lvgrid">${list.map(x => {
    const s = liveStat[x.id] || {};
    const pf = PF[x.p] || PF.twitch;
    const ok = canWatch(x);
    return `<div class="lv ${s.on ? 'on' : ''} ${ok ? '' : 'no'}" data-id="${esc(x.id)}">
      <div class="th" style="${s.on && s.thumb ? `background-image:url('${esc(s.thumb)}')` : ''}">
        ${s.on ? '' : `<span class="pf" style="color:${pf.col}">${ic(pf.ic, 28)}</span>`}
        ${s.on ? '<span class="ld">LIVE</span>' : ''}
        ${ok ? '' : `<span class="lk">${ic('lock', 22)}</span>`}
      </div>
      <div class="lb"><span class="pi" style="color:${pf.col}">${ic(pf.ic, 14)}</span><span class="nm2">${esc(x.name)}</span>
        <button class="okb ${x.ok ? 'on' : ''}" data-ok="${esc(x.id)}" aria-label="籠城中も見てよい">${ic(x.ok ? 'shield-check' : 'lock', 16)}</button></div>
      ${s.on && s.title ? `<div class="tt">${esc(s.title)}</div>` : ''}
    </div>`;
  }).join('')}
    <div class="lv add" id="lvadd">${adding ? `<form class="add" id="lvform" style="margin:0;padding:10px"><input placeholder="twitch.tv/... @..." autocomplete="off"><button>${ic('check', 18)}</button></form>` : `<div class="th">${ic('plus', 26)}</div>`}</div>
  </div>
  <div class="lvedit">${(st.live || []).length ? `<button class="ib" id="lvdel" aria-label="消す">${ic('trash', 18)}</button>` : ''}</div>`;
  box.querySelectorAll('.lv[data-id]').forEach(el => el.onclick = e => {
    if (e.target.closest('[data-ok]')) return;
    const x = st.live.find(y => y.id === el.dataset.id);
    if (box.classList.contains('del')) { saveLive(st.live.filter(y => y.id !== x.id)); return; }
    if (!canWatch(x)) { shake(el); return; }
    openWatch(x);
  });
  box.querySelectorAll('[data-ok]').forEach(b => b.onclick = () => {
    saveLive(st.live.map(y => y.id === b.dataset.ok ? { ...y, ok: !y.ok } : y));
  });
  const del = $('#lvdel');
  if (del) del.onclick = () => { box.classList.toggle('del'); del.classList.toggle('on'); };
  const add = $('#lvadd');
  if (!adding) add.onclick = () => { adding = true; renderLive(); setTimeout(() => { const i = $('#lvform input'); if (i) i.focus(); }, 0); };
  const f = $('#lvform');
  if (f) f.onsubmit = async e => {
    e.preventDefault();
    const inp = f.querySelector('input');
    const r = await parseStreamer(inp.value);
    if (!r || r.err) { shake(f); return; }
    if ((st.live || []).some(y => y.p === r.p && y.ch === r.ch)) { adding = false; renderLive(); return; }
    adding = false;
    const x = { id: lid(), ...r, ok: false };
    await saveLive([...(st.live || []), x]);
    check(x).then(() => renderLive());
  };
}
async function saveLive(list) {
  if (refuse({ type: 'setLive', live: list })) { renderLive(); return false; }   // 籠城中に「見てよい人」を増やすことはできない
  st.live = list;
  renderLive();
  await refresh({ type: 'setLive', live: list });
}

// ---- 見る画面 ----
function playerUrl(x) {
  const s = liveStat[x.id] || {};
  if (x.p === 'twitch') return `https://player.twitch.tv/?channel=${x.ch}&parent=${LIVE_PARENT}&autoplay=true&muted=false`;
  if (x.p === 'youtube') return s.vid ? `https://www.youtube.com/embed/${s.vid}?autoplay=1&playsinline=1` : `https://www.youtube.com/embed/live_stream?channel=${x.ch}&autoplay=1&playsinline=1`;
  if (x.p === 'kick') return `https://player.kick.com/${x.ch}?autoplay=true`;
}
function chatUrl(x) {
  const s = liveStat[x.id] || {};
  if (x.p === 'youtube' && s.vid) return `https://www.youtube.com/live_chat?v=${s.vid}&embed_domain=${LIVE_PARENT}&dark_theme=1`;
  return '';
}
async function openWatch(x) {
  const sv = liveStat[x.id] || {};
  if (x.p === 'youtube' && sv.vid) await send({ type: 'liveVid', id: x.id, vid: sv.vid });   // 籠城中でもこの配信だけ通るように
  if (typeof ytNow !== 'undefined' && ytNow) ytClose(true);
  listScroll = window.scrollY;
  watching = x;
  document.body.classList.add('watching');
  if (window.RojoA && RojoA.setWatching) RojoA.setWatching(true);      // スマホ：離れたら小窓に
  if (window.RojoA && RojoA.setPipChat) RojoA.setPipChat(x.p === 'twitch');   // Twitch は小窓に最新のコメントも
  const box = $('#s4');
  const yc = x.p === 'youtube' ? chatUrl(x) : '';
  // 見る画面は「配信」と「チャット」だけ。閉じるボタンはチャットの右上に小さく（映像には何も重ねない）
  // 右の列（縦長なら下）：上に小さなボタン（ほかの配信者・全画面・閉じる）、ほかの配信者の列、チャット
  box.innerHTML = `<div class="wt" id="wt">
    <div class="wp"><iframe src="${esc(playerUrl(x))}" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>
    <div class="wc">
      <div class="wtool">
        <button class="ib ${othersOn ? 'on' : ''}" id="wothers" aria-label="ほかの配信者">${ic('users', 18)}<span class="wnew" id="wnew"></span></button>
        ${ANDROID || POPOUT ? '' : `<button class="ib" id="wpop" aria-label="別の窓で見る">${ic('app-window', 18)}</button>`}
        ${ANDROID && window.RojoA && RojoA.enterPip ? `<button class="ib" id="wpip" aria-label="小窓">${ic('picture-in-picture', 18)}</button>` : ''}
        <button class="ib" id="wfull" aria-label="全画面">${ic(isFull() ? 'arrows-minimize' : 'arrows-maximize', 18)}</button>
        <button class="ib" id="wback" aria-label="戻る">${ic('x', 18)}</button>
      </div>
      <div class="others" id="others" style="display:${othersOn ? '' : 'none'}"></div>
      <div class="wchat">${x.p === 'twitch' ? `<div class="chat" id="chat"></div><button class="cdown" id="cdown" aria-label="新しいコメントへ">${ic('arrow-left', 18)}</button>` : yc ? `<iframe src="${esc(yc)}"></iframe>` : ''}
        <div class="peek" id="peek" style="display:none"></div></div>
    </div>
  </div>`;
  window.scrollTo(0, 0);
  $('#wback').onclick = () => POPOUT ? closeWindow() : closeWatch();
  if ($('#wpip')) $('#wpip').onclick = () => { if (window.RojoA && RojoA.enterPip) RojoA.enterPip(); };   // スマホ：自分で小窓に
  $('#wfull').onclick = toggleFull;
  const wp = $('#wpop');
  if (wp) wp.onclick = () => { send({ type: 'popout', watch: x.id }); closeWatch(); };   // 別の窓（タブやアドレスの帯がない窓）で見る
  $('#wothers').onclick = () => {
    othersOn = !othersOn;
    try { localStorage.setItem('rojo-others', othersOn ? '1' : '0'); } catch (e) {}
    $('#others').style.display = othersOn ? '' : 'none';
    $('#wothers').classList.toggle('on', othersOn);
    renderOthers();
  };
  renderOthers();
  if (x.p === 'twitch') startChat(x.ch);
}

// ---- 全画面：映像とチャットだけを画面いっぱいに（Chrome のタブやアドレスの帯を消す）----
const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
function toggleFull() {
  try {
    if (isFull()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else { const el = document.documentElement; (el.requestFullscreen || el.webkitRequestFullscreen).call(el); }
  } catch (e) {}
}
document.addEventListener('fullscreenchange', () => { const b = $('#wfull'); if (b) b.innerHTML = ic(isFull() ? 'arrows-minimize' : 'arrows-maximize', 18); });

// ---- 見ている間も、ほかの配信者の今を並べる（1分ごと。新しく始まった人には金の印）----
let othersOn = true, seenOn = null;
const fresh = {};                         // id → 始まったのに気づいた時刻
try { othersOn = localStorage.getItem('rojo-others') !== '0'; } catch (e) {}
function noteStarts() {
  const on = new Set((st.live || []).filter(x => liveStat[x.id] && liveStat[x.id].on).map(x => x.id));
  if (seenOn) for (const id of on) if (!seenOn.has(id)) fresh[id] = Date.now();
  for (const id of Object.keys(fresh)) if (!on.has(id) || Date.now() - fresh[id] > 10 * 60e3) delete fresh[id];
  seenOn = on;
}
function renderOthers() {
  if (!watching) return;
  const box = $('#others');
  const list = (st.live || []).filter(x => x.id !== watching.id && canWatch(x) && liveStat[x.id] && liveStat[x.id].on);
  const nb = $('#wnew');
  if (nb) nb.style.display = list.some(x => fresh[x.id]) ? '' : 'none';
  if (!box || !othersOn) return;
  box.innerHTML = list.length ? list.map(x => {
    const s = liveStat[x.id]; const pf = PF[x.p] || PF.twitch;
    return `<button class="oc ${fresh[x.id] ? 'new' : ''}" data-o="${esc(x.id)}">
      <span class="ot" style="${s.thumb ? `background-image:url('${esc(s.thumb)}')` : ''}"><span class="old"></span></span>
      <span class="onm"><span style="color:${pf.col}">${ic(pf.ic, 12)}</span>${esc(x.name)}</span><span class="otl">${esc(s.title || '')}</span></button>`;
  }).join('') : `<span class="onone">${ic('moon', 16)}</span>`;
  box.querySelectorAll('[data-o]').forEach(b => b.onclick = () => {
    const x = st.live.find(y => y.id === b.dataset.o);
    if (!x) return;
    delete fresh[x.id];
    openPeek(x);
    renderOthers();
  });
  box.querySelectorAll('.oc').forEach(b => b.classList.toggle('peeking', !!peekOf && b.dataset.o === peekOf.id));
}

// ---- のぞき見：ほかの配信者のコメント欄だけを見る（移るかどうかを決めるため）----
let peekOf = null;
function openPeek(x) {
  if (peekOf && peekOf.id === x.id) { stopPeek(); return; }      // もう一度押すと閉じる
  stopPeek();
  peekOf = x;
  const p = $('#peek');
  const pf = PF[x.p] || PF.twitch;
  const sv = liveStat[x.id] || {};
  const yc = x.p === 'youtube' && sv.vid ? `https://www.youtube.com/live_chat?v=${sv.vid}&embed_domain=${LIVE_PARENT}&dark_theme=1` : '';
  p.style.display = '';
  p.innerHTML = `<div class="pbar"><span style="color:${pf.col}">${ic(pf.ic, 15)}</span><span class="pnm">${esc(x.name)}</span>
      <button class="pgo" id="pgo" aria-label="この配信に移る">${ic('player-play', 15)}</button>
      <button class="ib" id="pclose" aria-label="のぞき見を閉じる">${ic('x', 16)}</button></div>
    <div class="pbody">${x.p === 'twitch' ? '<div class="chat" id="pchat"></div>' : yc ? `<iframe src="${esc(yc)}"></iframe>` : `<span class="onone">${ic('message-circle-off', 18)}</span>`}</div>`;
  $('#pclose').onclick = () => { stopPeek(); renderOthers(); };
  $('#pgo').onclick = () => { const y = peekOf; stopChat(); openWatch(y); };
  if (x.p === 'twitch') peekChat = makeChat(x.ch, $('#pchat'), null);
}
function stopPeek() {
  if (peekChat) peekChat.stop();
  peekChat = null; peekOf = null;
  const p = $('#peek'); if (p) { p.style.display = 'none'; p.innerHTML = ''; }
}

// ---- 別の窓で見る（Chromebook で画面を半分ずつ使うとき。タブやアドレスの帯がない）----
const POPOUT = !!params.get('watch');
function closeWindow() { stopChat(); if (LOCAL) window.close(); else parent.postMessage({ rojo: 'close' }, '*'); }
if (POPOUT) {
  document.body.classList.add('popout');
  const wid = params.get('watch');
  const tryOpen = async () => {
    if (!st) { setTimeout(tryOpen, 300); return; }
    const x = (st.live || []).find(y => y.id === wid);
    if (!x) return;
    go(4);
    await checkAll(true);
    if (canWatch(x)) openWatch(x);
  };
  tryOpen();
}
function closeWatch() {
  stopChat();
  watching = null;
  document.body.classList.remove('watching', 'pip');
  if (window.RojoA && RojoA.setWatching) RojoA.setWatching(false);
  renderLive();
  window.scrollTo(0, listScroll);
}

// ---- Twitch のチャット（自前）----
// Twitch の埋め込みチャットは、ログインの案内や広告・表示崩れが多いので使わない。
// Twitch のチャットの通信（IRC）にログインなしでつなぎ、コメントだけを受け取って並べる（読むだけ）
// 見ている配信のチャットと、ほかの配信者の「のぞき見」のチャットで、同じしくみを2つ使う
const CHAT_MAX = 200;
function makeChat(ch, box, down) {
  let ws = null, retry = 0, timer = null, alive = true, stick = true;
  box.onscroll = () => {
    stick = box.scrollHeight - box.scrollTop - box.clientHeight < 40;     // 一番下を見ているときだけ自動で流す
    if (down) down.classList.toggle('show', !stick);
  };
  if (down) down.onclick = () => { box.scrollTop = box.scrollHeight; };
  const connect = () => {
    if (!alive) return;
    const w = ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
    w.onopen = () => {
      w.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      w.send('PASS SCHMOOPIIE');
      w.send('NICK justinfan' + Math.floor(10000 + Math.random() * 80000));
      w.send('JOIN #' + ch);
    };
    w.onmessage = e => String(e.data).split('\r\n').forEach(line => line && onIrc(line, w));
    w.onclose = () => { if (alive && ws === w) timer = setTimeout(connect, Math.min(15000, 1000 * 2 ** retry++)); };   // 切れたらつなぎ直す
  };
  function onIrc(line, w) {
    if (line.startsWith('PING')) { w.send('PONG' + line.slice(4)); return; }
    let tags = {}, rest = line;
    if (rest[0] === '@') { const sp = rest.indexOf(' '); tags = parseTags(rest.slice(1, sp)); rest = rest.slice(sp + 1); }
    const m = rest.match(/^:(\S+) (\S+)(?: (\S+))?(?: :(.*))?$/);
    if (!m) return;
    const [, prefix, cmd, , text] = m;
    if (cmd === '001' || cmd === 'JOIN') retry = 0;
    if (cmd === 'PRIVMSG') addMsg(box, tags, prefix.split('!')[0], text || '', stick);
    else if (cmd === 'CLEARMSG') box.querySelectorAll(`[data-m="${CSS.escape(tags['target-msg-id'] || '')}"]`).forEach(n => n.remove());
    else if (cmd === 'CLEARCHAT') {
      const uid = tags['target-user-id'];
      box.querySelectorAll(uid ? `[data-u="${CSS.escape(uid)}"]` : ':scope > div').forEach(n => n.remove());
    }
  }
  connect();
  return { stop() { alive = false; clearTimeout(timer); if (ws) { ws.onclose = null; try { ws.close(); } catch (e) {} ws = null; } } };
}
let mainChat = null, peekChat = null;
function startChat(ch) { stopChat(); mainChat = makeChat(ch, $('#chat'), $('#cdown')); }
function stopChat() { if (mainChat) mainChat.stop(); mainChat = null; stopPeek(); }
function parseTags(raw) {
  const t = {};
  raw.split(';').forEach(kv => { const i = kv.indexOf('='); t[kv.slice(0, i)] = kv.slice(i + 1).replace(/\\s/g, ' ').replace(/\\:/g, ';').replace(/\\\\/g, '\\'); });
  return t;
}
// 暗い背景で読めるように、暗すぎる名前の色を明るくする
function nameColor(c) {
  if (!/^#[0-9a-f]{6}$/i.test(c || '')) return '#b9a3e3';
  let [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  const l = (0.299 * r + 0.587 * g + 0.114 * b);
  if (l < 110) { const k = 110 / Math.max(l, 1); [r, g, b] = [r, g, b].map(v => Math.min(255, Math.round(v * k + 40))); }
  return `rgb(${r},${g},${b})`;
}
function msgHtml(text, emotes) {
  // emotes の形：ID:始まり-終わり,始まり-終わり/ID:...（文字の位置は絵文字も1文字と数える）
  const chars = [...text];
  const marks = [];
  (emotes || '').split('/').filter(Boolean).forEach(part => {
    const [id, pos] = part.split(':');
    (pos || '').split(',').forEach(r => { const [a, b] = r.split('-').map(Number); if (!isNaN(a)) marks.push([a, b, id]); });
  });
  marks.sort((p, q) => p[0] - q[0]);
  let out = '', i = 0;
  for (const [a, b, id] of marks) {
    out += esc(chars.slice(i, a).join(''));
    const name = chars.slice(a, b + 1).join('');
    out += `<img class="em" alt="${esc(name)}" title="${esc(name)}" src="https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(id)}/default/dark/1.0" srcset="https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(id)}/default/dark/2.0 2x">`;
    i = b + 1;
  }
  return out + esc(chars.slice(i).join(''));
}
function addMsg(box, tags, login, text, stick) {
  if (!box || !box.isConnected) return;
  let me = false;
  if (text.startsWith('\u0001ACTION ') && text.endsWith('\u0001')) { text = text.slice(8, -1); me = true; }
  const d = document.createElement('div');
  d.dataset.m = tags.id || '';
  d.dataset.u = tags['user-id'] || '';
  const col = nameColor(tags.color);
  d.innerHTML = `<b style="color:${col}">${esc(tags['display-name'] || login)}</b> <span${me ? ` style="color:${col}"` : ''}>${msgHtml(text, tags.emotes)}</span>`;
  box.append(d);
  while (box.childElementCount > CHAT_MAX) box.firstElementChild.remove();
  if (stick) box.scrollTop = box.scrollHeight;
}

// スマホの「戻る」：見ている画面を閉じる
window.liveBack = () => { if (peekOf) { stopPeek(); renderOthers(); return true; } if (watching) { closeWatch(); return true; } return false; };

// 籠城が始まって見られなくなったら、閉じる
function liveGuard() {
  if (watching && !canWatch(watching)) closeWatch();
  if (tab === 4) { renderLive(); if (!Object.keys(liveStat).length) checkAll(); }
}

clearInterval(liveTimer);
liveTimer = setInterval(() => { if (tab === 4 || watching) checkAll(); }, 60e3);   // 見ている間も、ほかの配信者を調べ続ける
