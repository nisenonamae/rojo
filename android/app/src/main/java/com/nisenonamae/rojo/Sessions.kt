package com.nisenonamae.rojo

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * セッション（Freedom と同じ考え方。PC の rules.js・background.js と同じ形）。
 *  ・ブロックリストを選んで始める。決まり（閉じるもの・開けるもの）は始めたときに写し取る
 *  ・いくつ重なっても「閉じるほう」に合わせる。延ばす・強めることしかできない
 *  セッション：{ id, key, devs, start, until, mode, block, allow, lists, color, live, liveIds, ex, cancelUntil }
 */
object Sessions {
    const val DEV = "phone"
    private val DEVS = listOf("mac", "cb", "phone")
    private const val MAX_ENTRIES = 3000

    private fun strs(a: JSONArray?) = Policy.strList(a)
    private fun arr(l: Collection<String>) = JSONArray(l.toList())

    // ---- ブロックリスト ----
    fun lists(o: JSONObject): List<JSONObject> = Rules.list(o.optJSONArray("blocklists")).filter { !it.optBoolean("deleted") }
    fun entries(l: JSONObject, o: JSONObject): Set<String> {
        val out = LinkedHashSet(strs(l.optJSONArray("items")))
        for (id in strs(l.optJSONArray("shelves"))) Policy.shelves(o).firstOrNull { it.optString("id") == id }?.let { out += Policy.sites(it) }
        return out
    }
    /** 選んだブロックリストから、セッションの決まりを作る */
    fun rules(ids: List<String>, o: JSONObject): JSONObject {
        val ls = lists(o).filter { it.optString("id") in ids }
        val block = LinkedHashSet<String>(); val allows = mutableListOf<Set<String>>()
        for (l in ls) { val es = entries(l, o); if (l.optString("mode") == "allow") allows += es else block += es }
        val allow = if (allows.isEmpty()) emptyList() else allows[0].filter { e -> allows.all { e in it } && e !in block }
        return JSONObject().put("mode", if (allows.isEmpty()) "block" else "allow").put("block", arr(block)).put("allow", arr(allow))
            .put("lists", arr(ls.map { it.optString("id") })).put("color", ls.firstOrNull()?.optString("color")?.takeIf { it.isNotEmpty() } ?: "#e0a83e")
    }
    /** 同じセッションを2つ合わせる：終わりは遅いほう、決まりは閉じるほう */
    fun merge(a: JSONObject, b: JSONObject): JSONObject {
        val block = LinkedHashSet(strs(a.optJSONArray("block")) + strs(b.optJSONArray("block")))
        val aa = a.optString("mode") == "allow"; val ba = b.optString("mode") == "allow"
        var allow: List<String> = when {
            aa && ba -> { val B = strs(b.optJSONArray("allow")).toSet(); strs(a.optJSONArray("allow")).filter { it in B } }
            aa -> strs(a.optJSONArray("allow"))
            ba -> strs(b.optJSONArray("allow"))
            else -> emptyList()
        }
        allow = allow.filter { it !in block }
        fun inter(k: String): List<String> { val Y = strs(b.optJSONArray(k)).toSet(); return strs(a.optJSONArray(k)).filter { it in Y } }
        val sa = a.optLong("start"); val sb = b.optLong("start")
        return JSONObject()
            .put("id", a.optString("id")).put("key", a.optString("key").ifEmpty { b.optString("key") })
            .put("devs", arr(LinkedHashSet(strs(a.optJSONArray("devs")) + strs(b.optJSONArray("devs")))))
            .put("start", if (sa > 0 && sb > 0) minOf(sa, sb) else maxOf(sa, sb))
            .put("until", maxOf(a.optLong("until"), b.optLong("until")))
            .put("mode", if (aa || ba) "allow" else "block").put("block", arr(block)).put("allow", arr(allow))
            .put("lists", arr(LinkedHashSet(strs(a.optJSONArray("lists")) + strs(b.optJSONArray("lists")))))
            .put("color", a.optString("color").ifEmpty { b.optString("color") })
            .put("live", a.optBoolean("live") && b.optBoolean("live"))
            .put("liveIds", arr(inter("liveIds"))).put("ex", arr(inter("ex")))
            .put("cancelUntil", minOf(a.optLong("cancelUntil"), b.optLong("cancelUntil")))
            .put("by", a.optString("by").ifEmpty { b.optString("by") })
    }
    fun same(a: JSONObject, b: JSONObject): Boolean {
        fun n(x: JSONObject) = listOf(x.optLong("until").toString(), x.optString("mode"), x.optBoolean("live").toString(),
            strs(x.optJSONArray("block")).sorted().toString(), strs(x.optJSONArray("allow")).sorted().toString(),
            strs(x.optJSONArray("liveIds")).sorted().toString(), strs(x.optJSONArray("ex")).sorted().toString(), strs(x.optJSONArray("devs")).sorted().toString())
        return n(a) == n(b)
    }

    // ---- この端末のセッション ----
    fun all(s: Store): List<JSONObject> = Rules.list(s.sessions)
    fun active(s: Store): List<JSONObject> { val n = Lock.now(s); return all(s).filter { it.optLong("until") > n } }
    fun main(s: Store): JSONObject? = active(s).maxByOrNull { it.optLong("until") }
    /** 一覧を入れ替える（lockUntil・lockStart は一番遅い終わり／一番早い始まり） */
    fun put(s: Store, list: List<JSONObject>) {
        s.sessions = JSONArray(list)
        s.lockUntil = list.maxOfOrNull { it.optLong("until") } ?: 0
        s.lockStart = list.minOfOrNull { it.optLong("start").takeIf { v -> v > 0 } ?: it.optLong("until") } ?: 0
    }

    fun clean(x: JSONObject, s: Store): JSONObject {
        val n = Lock.now(s)
        fun a(k: String) = arr(strs(x.optJSONArray(k)).take(MAX_ENTRIES))
        val col = x.optString("color")
        return JSONObject().put("id", x.optString("id").take(80)).put("key", x.optString("key").take(120))
            .put("devs", arr(strs(x.optJSONArray("devs")).filter { it in DEVS }))
            .put("start", x.optLong("start").takeIf { it > 0 } ?: n)
            .put("until", minOf(x.optLong("until"), n + (Rules.LOCK_MAX_MIN + 2) * 60_000L))     // 24時間より先へは延ばせない
            .put("mode", if (x.optString("mode") == "allow") "allow" else "block")
            .put("block", a("block")).put("allow", a("allow")).put("lists", arr(strs(x.optJSONArray("lists")).take(50)))
            .put("color", if (Regex("^#[0-9a-fA-F]{6}$").matches(col)) col else "#e0a83e")
            .put("live", x.optBoolean("live")).put("liveIds", a("liveIds")).put("ex", a("ex"))
            .put("cancelUntil", x.optLong("cancelUntil"))
            .put("by", x.optString("by").let { if (it in DEVS) it else if (x.optString("id").startsWith("plan:")) "plan" else "" })   // どこで始めたか
    }

    /** セッションを足す・合わせる。うまくいかなかった理由を返す（null なら成功か、変わらなかった） */
    fun add(ctx: Context, raw: JSONObject, fromShared: Boolean): String? {
        val s = Store(ctx)
        if (!fromShared) Lock.syncClock(s)
        val sess = clean(raw, s)
        val n = Lock.now(s)
        if (sess.optString("id").isEmpty() || sess.optLong("until") <= n) return null
        if (sess.optString("key").isNotEmpty() && sess.optString("key") in s.cancelledKeys) return null
        val mine = DEV in strs(sess.optJSONArray("devs"))
        val list = all(s).filter { it.optLong("until") > n }.toMutableList()
        val i = list.indexOfFirst { it.optString("id") == sess.optString("id") }
        var next: JSONObject? = null
        if (i >= 0) {
            val m = merge(list[i], sess)
            if (same(m, list[i])) return null
            list[i] = m; next = m
        } else if (mine) {
            if (!GuardService.running && !Revive.ensureGuard(ctx)) return "guard"
            if (!Shell.ready()) return "shizuku"
            next = sess.put("start", n); list += next
        }
        if (!fromShared) Shared.pushLater(ctx, next ?: sess)      // 自分が入っていないセッションも、ほかの端末に広げる
        if (next == null) return null
        val was = Lock.isLocked(s)
        Lock.settleReward(s)
        put(s, list)
        if (!was) { s.reward = s.reward.put("on", false); s.passes = JSONObject() }
        Lock.reconcile(ctx, s)
        Api.notifyChanged()
        Status.maybe(ctx)
        return null
    }

    /** 終わったセッションを片づける（cancelled：取り消し＝ごほうびも記録もつけない） */
    fun finish(ctx: Context, s: Store, ended: List<JSONObject>, keep: List<JSONObject>, cancelled: Boolean) {
        if (!cancelled) {
            val n = Lock.now(s)
            var bal = s.reward.optDouble("bal", 0.0)
            val st = s.stats
            val locks = st.optJSONArray("locks") ?: JSONArray()
            for (x in ended) {
                val end = minOf(x.optLong("until"), n); val start = x.optLong("start").takeIf { it > 0 } ?: end
                bal = minOf(120.0, bal + maxOf(0.0, (end - start) / 60_000.0) * 0.2)
                locks.put(JSONObject().put("start", start).put("end", end).put("color", x.optString("color")))
            }
            while (locks.length() > 200) locks.remove(0)
            s.stats = st.put("locks", locks)
            s.reward = s.reward.put("bal", bal)
        }
        put(s, keep)
        if (!Lock.isLocked(s)) {
            // セッション中に変えたスケジュールは、終わってから効く
            s.pendingPlans?.let { pp ->
                s.pendingPlans = null
                val old = s.settings
                val o = JSONObject(old.toString()).put("plans", pp)
                val t = maxOf(Lock.now(s), old.optLong("updatedAt") + 1)
                o.put("stamps", Merge.stampChanges(old, o, t)).put("updatedAt", t)
                s.settings = o
                Sync.later(ctx)
            }
        }
        Lock.reconcile(ctx, s)
        Api.notifyChanged()
        Status.maybe(ctx)
    }

    // ---- はじめて：ふつう・強い を、同じ中身のブロックリストにする ----
    fun migrate(o: JSONObject): Boolean {
        var changed = false
        if (o.optJSONArray("blocklists") == null || o.optJSONArray("blocklists")!!.length() == 0) {
            fun lv(sh: JSONObject, i: Int): Int { val l = sh.optJSONObject("levels"); val a = l?.optJSONArray("phone") ?: l?.optJSONArray("mac"); return a?.optInt(i, -1) ?: -1 }
            val sh = Policy.shelves(o)
            o.put("blocklists", JSONArray()
                .put(JSONObject().put("id", "normal").put("name", "ふつう").put("icon", "door-off").put("color", "#e0a83e").put("mode", "block")
                    .put("shelves", arr(sh.filter { lv(it, 1) == 0 }.map { it.optString("id") })).put("items", JSONArray()).put("pin", true))
                .put(JSONObject().put("id", "strong").put("name", "強い").put("icon", "wall").put("color", "#e06a5a").put("mode", "allow")
                    .put("shelves", arr(sh.filter { lv(it, 2) == 1 }.map { it.optString("id") })).put("items", JSONArray()).put("pin", true)))
            changed = true
        }
        val plans = o.optJSONArray("plans") ?: JSONArray()
        for (i in 0 until plans.length()) { val p = plans.optJSONObject(i) ?: continue; if (migratePlan(p)) changed = true }
        return changed
    }
    fun migratePlan(p: JSONObject): Boolean {
        if (p.optJSONArray("lists") != null) return false
        p.put("id", p.optString("id").ifEmpty { java.lang.Long.toString(System.nanoTime(), 36).takeLast(7) })
        p.put("lists", JSONArray().put(if (p.optInt("str", 1) == 2) "strong" else "normal"))
        return true
    }
}
