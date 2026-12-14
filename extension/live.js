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
let watching = null, chatOn = true, wide = false, listScroll = 0, liveTimer = null, adding = false;
try { chatOn = localStorage.getItem('rojo-chat') !== '0'; wide = localStorage.getItem('rojo-wide') === '1'; } catch (e) {}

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
      const at = Math.max(t.indexOf('"isLiveNow":true'), t.indexOf('"isLive":true'));
      o.on = at >= 0 && !/"isUpcoming":true/.test(t.slice(Math.max(0, at - 3000), at + 3000));
      if (o.on) {
        // 今の配信の動画：「配信中」の印のすぐ前にある動画の番号（なければ canonical）
        const near = [...t.slice(Math.max(0, at - 4000), at + 200).matchAll(/"videoId":"([\w-]{11})"/g)].map(x => x[1]);
        o.vid = near.pop() || (t.match(/watch\?v=([\w-]{11})"/) || [])[1] || '';
        if (o.vid) {
          const oe = await peek(`https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${o.vid}&format=json`);
          try { o.title = JSON.parse(oe.text).title || ''; } catch (e) {}
        }
        if (o.vid) o.thumb = `https://i.ytimg.com/vi/${o.vid}/mqdefault_live.jpg?t=${Math.floor(Date.now() / 60000)}`;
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
  if (tab === 4 && !watching) renderLive();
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
  if (x.p === 'twitch') return `https://www.twitch.tv/embed/${x.ch}/chat?parent=${LIVE_PARENT}&darkpopout`;
  if (x.p === 'youtube' && s.vid) return `https://www.youtube.com/live_chat?v=${s.vid}&embed_domain=${LIVE_PARENT}&dark_theme=1`;
  return '';
}
async function openWatch(x) {
  const sv = liveStat[x.id] || {};
  if (x.p === 'youtube' && sv.vid) await send({ type: 'liveVid', id: x.id, vid: sv.vid });   // 籠城中でもこの配信だけ通るように
  listScroll = window.scrollY;
  watching = x;
  document.body.classList.add('watching');
  const box = $('#s4');
  const pf = PF[x.p] || PF.twitch;
  const s = liveStat[x.id] || {};
  const cu = chatUrl(x);
  box.innerHTML = `<div class="wt ${wide ? 'wide' : ''} ${chatOn && cu ? 'chat' : ''}" id="wt">
    <div class="wbar2">
      <button class="ib" id="wback" aria-label="戻る">${ic('arrow-left', 22)}</button>
      <span class="pi" style="color:${pf.col}">${ic(pf.ic, 16)}</span>
      <span class="wn">${esc(x.name)}</span><span class="wtt">${esc(s.title || '')}</span>
      ${cu ? `<button class="ib ${chatOn ? 'on' : ''}" id="wchat" aria-label="チャット">${ic(chatOn ? 'message-circle' : 'message-circle-off', 20)}</button>` : ''}
      <button class="ib" id="wwide" aria-label="大きく">${ic(wide ? 'arrows-minimize' : 'arrows-maximize', 20)}</button>
    </div>
    <button class="wexit" id="wexit" aria-label="小さく">${ic('arrows-minimize', 20)}</button>
    <div class="wmain">
      <div class="wp"><iframe src="${esc(playerUrl(x))}" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>
      ${cu ? `<div class="wc"><iframe src="${esc(cu)}"></iframe></div>` : ''}
    </div>
  </div>`;
  window.scrollTo(0, 0);
  $('#wback').onclick = closeWatch;
  const wc = $('#wchat');
  if (wc) wc.onclick = () => { chatOn = !chatOn; try { localStorage.setItem('rojo-chat', chatOn ? '1' : '0'); } catch (e) {} $('#wt').classList.toggle('chat', chatOn); wc.innerHTML = ic(chatOn ? 'message-circle' : 'message-circle-off', 20); wc.classList.toggle('on', chatOn); };
  $('#wexit').onclick = () => $('#wwide').onclick();
  $('#wwide').onclick = () => { wide = !wide; try { localStorage.setItem('rojo-wide', wide ? '1' : '0'); } catch (e) {} $('#wt').classList.toggle('wide', wide); $('#wwide').innerHTML = ic(wide ? 'arrows-minimize' : 'arrows-maximize', 20); };
}
function closeWatch() {
  watching = null;
  document.body.classList.remove('watching');
  renderLive();
  window.scrollTo(0, listScroll);
}

// スマホの「戻る」：見ている画面を閉じる
window.liveBack = () => { if (watching) { closeWatch(); return true; } return false; };

// 籠城が始まって見られなくなったら、閉じる
function liveGuard() {
  if (watching && !canWatch(watching)) closeWatch();
  if (tab === 4) { renderLive(); if (!Object.keys(liveStat).length) checkAll(); }
}

clearInterval(liveTimer);
liveTimer = setInterval(() => { if (tab === 4 && !watching) checkAll(); }, 60e3);
