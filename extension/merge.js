// 籠城の同期：設定を「項目ごと」に比べて、新しいほうを残す（スマホの Merge.kt と同じ）
// 項目＝棚ごとの 名前・サイト・端末ごとの開け閉め、例外、セット、予定、棚の並び
// ・どの項目を、いつ変えたか（stamps）を一緒に持つ
// ・2台で別々の項目を変えても、両方残る。同じ項目なら、あとで変えたほうが残る
// ・片方にしかない項目は、消さずに残す
const MERGE_DEVS = ['mac', 'cb', 'phone'];

const YT_KEYS = ['ch', 'later', 'pl', 'rate', 'pos'];
function flatSettings(set) {
  const m = {};
  for (const sh of set.shelves || []) {
    m[`s:${sh.id}:meta`] = JSON.stringify({ name: sh.name, group: sh.group });
    m[`s:${sh.id}:sites`] = JSON.stringify(sh.sites || []);
    for (const d of MERGE_DEVS) m[`s:${sh.id}:lv:${d}`] = JSON.stringify((sh.levels || {})[d] || null);
  }
  m.order = JSON.stringify((set.shelves || []).map(s => s.id));
  m.exceptions = JSON.stringify(set.exceptions || []);
  m.sets = JSON.stringify(set.sets || []);
  m.plans = JSON.stringify(set.plans || []);
  if (set.live && set.live.length) m.live = JSON.stringify(set.live);      // 配信者（空なら項目を作らない：古い版と同じに見えるように）
  for (const l of set.blocklists || []) if (l && l.id) m[`bl:${l.id}`] = JSON.stringify(l);   // ブロックリストは1つずつ（2台で別々のものを変えても両方残る）
  if (set.yt) for (const k of YT_KEYS) m['yt:' + k] = JSON.stringify(set.yt[k] || (k === 'rate' || k === 'pos' ? {} : []));   // YouTube の画面（どこまで見たかは、合わせるときに動画ごとに新しいほう）
  return m;
}

// 変わった項目に「今」の印をつける
function stampChanges(oldSet, newSet, now) {
  const a = flatSettings(oldSet || {}), b = flatSettings(newSet);
  const st = { ...((oldSet && oldSet.stamps) || {}) };
  for (const k in b) if (a[k] !== b[k]) st[k] = Math.max(now, (st[k] || 0) + 1);
  return st;
}

function mergeYt(pick, fl, fr) {
  const y = {};
  for (const k of YT_KEYS) y[k] = JSON.parse(pick['yt:' + k] || (k === 'rate' || k === 'pos' ? '{}' : '[]'));
  // どこまで見たか：2台で別々の動画を見ても両方残す（同じ動画なら新しいほう）
  const a = JSON.parse(fl['yt:pos'] || '{}'), b = JSON.parse(fr['yt:pos'] || '{}');
  const pos = { ...a };
  for (const v in b) if (!pos[v] || (b[v][2] || 0) > (pos[v][2] || 0)) pos[v] = b[v];
  const keep = Object.entries(pos).sort((p, q) => (q[1][2] || 0) - (p[1][2] || 0)).slice(0, 400);
  y.pos = Object.fromEntries(keep);
  return y;
}
function mergeSettings(L, R) {
  if (!R) return L;
  const fl = flatSettings(L), fr = flatSettings(R);
  const sl = L.stamps || {}, sr = R.stamps || {};
  const lNewer = (L.updatedAt || 0) >= (R.updatedAt || 0);
  const pick = {}, stamps = {};
  for (const k of new Set([...Object.keys(fl), ...Object.keys(fr)])) {
    const tl = sl[k] || 0, tr = sr[k] || 0;
    const useL = !(k in fr) ? true : !(k in fl) ? false : tl !== tr ? tl > tr : lNewer;
    pick[k] = useL ? fl[k] : fr[k];
    stamps[k] = Math.max(tl, tr);
  }
  const ids = JSON.parse(pick.order || '[]');
  for (const k in pick) { const m = /^s:(.+):meta$/.exec(k); if (m && !ids.includes(m[1])) ids.push(m[1]); }
  const shelves = ids.filter(id => pick[`s:${id}:meta`]).map(id => {
    const meta = JSON.parse(pick[`s:${id}:meta`]);
    const levels = {};
    for (const d of MERGE_DEVS) { const v = JSON.parse(pick[`s:${id}:lv:${d}`] || 'null'); if (v) levels[d] = v; }
    return { id, name: meta.name, group: meta.group, sites: JSON.parse(pick[`s:${id}:sites`] || '[]'), levels };
  });
  // 1つのサイトは1つの棚にだけ：2つの棚に入っていたら、あとで変えた棚に残す
  const owner = {};
  for (const sh of shelves) for (const e of sh.sites) {
    const t = stamps[`s:${sh.id}:sites`] || 0;
    if (!owner[e] || t > owner[e].t) owner[e] = { id: sh.id, t };
  }
  for (const sh of shelves) sh.sites = sh.sites.filter(e => owner[e].id === sh.id);
  return {
    shelves,
    exceptions: JSON.parse(pick.exceptions || '[]'),
    sets: JSON.parse(pick.sets || '[]'),
    plans: JSON.parse(pick.plans || '[]'),
    live: JSON.parse(pick.live || '[]'),
    blocklists: Object.keys(pick).filter(k => k.startsWith('bl:')).map(k => JSON.parse(pick[k])),
    ...(YT_KEYS.some(k => ('yt:' + k) in pick) ? { yt: mergeYt(pick, fl, fr) } : {}),
    stamps,
    updatedAt: Math.max(L.updatedAt || 0, R.updatedAt || 0)
  };
}

function sameSettings(a, b) {
  const fa = flatSettings(a), fb = flatSettings(b);
  const ka = Object.keys(fa), kb = Object.keys(fb);
  if (ka.length !== kb.length || ka.some(k => fa[k] !== fb[k])) return false;
  const sa = a.stamps || {}, sb = b.stamps || {};               // 印は並び順ではなく値で比べる（スマホと書き方が違っても同じと見る）
  const keys = new Set([...Object.keys(sa), ...Object.keys(sb)]);
  for (const k of keys) if ((sa[k] || 0) !== (sb[k] || 0)) return false;
  return true;
}

if (typeof module !== 'undefined') module.exports = { flatSettings, stampChanges, mergeSettings, sameSettings };
