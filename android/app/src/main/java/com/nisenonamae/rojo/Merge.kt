package com.nisenonamae.rojo

import org.json.JSONArray
import org.json.JSONObject

/**
 * 籠城の同期：設定を「項目ごと」に比べて、新しいほうを残す（extension/merge.js と同じ）。
 * 項目＝棚ごとの 名前・サイト・端末ごとの開け閉め、例外、セット、予定、棚の並び
 */
object Merge {
    private val DEVS = listOf("mac", "cb", "phone")

    fun flat(set: JSONObject): Map<String, String> {
        val m = LinkedHashMap<String, String>()
        val shelves = set.optJSONArray("shelves") ?: JSONArray()
        val order = JSONArray()
        for (i in 0 until shelves.length()) {
            val sh = shelves.getJSONObject(i)
            val id = sh.optString("id")
            order.put(id)
            m["s:$id:meta"] = JSONObject().put("name", sh.optString("name")).put("group", sh.optString("group")).toString()
            m["s:$id:sites"] = (sh.optJSONArray("sites") ?: JSONArray()).toString()
            for (d in DEVS) m["s:$id:lv:$d"] = sh.optJSONObject("levels")?.optJSONArray(d)?.toString() ?: "null"
        }
        m["order"] = order.toString()
        m["exceptions"] = (set.optJSONArray("exceptions") ?: JSONArray()).toString()
        m["sets"] = (set.optJSONArray("sets") ?: JSONArray()).toString()
        m["plans"] = (set.optJSONArray("plans") ?: JSONArray()).toString()
        val live = set.optJSONArray("live")
        if (live != null && live.length() > 0) m["live"] = live.toString()     // 配信者（空なら項目を作らない）
        val bl = set.optJSONArray("blocklists")                                  // ブロックリストは1つずつ
        if (bl != null) for (i in 0 until bl.length()) { val l = bl.optJSONObject(i) ?: continue; if (l.optString("id").isNotEmpty()) m["bl:${l.optString("id")}"] = l.toString() }
        return m
    }

    /** 変わった項目に「今」の印をつける */
    fun stampChanges(old: JSONObject, new: JSONObject, now: Long): JSONObject {
        val a = flat(old); val b = flat(new)
        val st = JSONObject((old.optJSONObject("stamps") ?: JSONObject()).toString())
        for ((k, v) in b) if (a[k] != v) st.put(k, maxOf(now, st.optLong(k) + 1))
        return st
    }

    fun merge(L: JSONObject, R: JSONObject?): JSONObject {
        if (R == null || !R.has("shelves")) return L
        val fl = flat(L); val fr = flat(R)
        val sl = L.optJSONObject("stamps") ?: JSONObject(); val sr = R.optJSONObject("stamps") ?: JSONObject()
        val lNewer = L.optLong("updatedAt") >= R.optLong("updatedAt")
        val pick = HashMap<String, String>(); val stamps = JSONObject()
        for (k in (fl.keys + fr.keys)) {
            val tl = sl.optLong(k); val tr = sr.optLong(k)
            val useL = when { k !in fr -> true; k !in fl -> false; tl != tr -> tl > tr; else -> lNewer }
            pick[k] = (if (useL) fl[k] else fr[k])!!
            stamps.put(k, maxOf(tl, tr))
        }
        val order = JSONArray(pick["order"] ?: "[]")
        val ids = (0 until order.length()).map { order.getString(it) }.toMutableList()
        for (k in pick.keys) Regex("^s:(.+):meta$").find(k)?.let { if (it.groupValues[1] !in ids) ids += it.groupValues[1] }
        val shelves = ids.filter { pick["s:$it:meta"] != null }.map { id ->
            val meta = JSONObject(pick["s:$id:meta"]!!)
            val levels = JSONObject()
            for (d in DEVS) { val v = pick["s:$id:lv:$d"] ?: "null"; if (v != "null") levels.put(d, JSONArray(v)) }
            JSONObject().put("id", id).put("name", meta.optString("name")).put("group", meta.optString("group"))
                .put("sites", JSONArray(pick["s:$id:sites"] ?: "[]")).put("levels", levels)
        }
        // 1つのサイトは1つの棚にだけ：2つの棚に入っていたら、あとで変えた棚に残す
        val owner = HashMap<String, Pair<String, Long>>()
        for (sh in shelves) {
            val id = sh.getString("id"); val t = stamps.optLong("s:$id:sites")
            val a = sh.getJSONArray("sites")
            for (i in 0 until a.length()) { val e = a.getString(i); val o = owner[e]; if (o == null || t > o.second) owner[e] = id to t }
        }
        val outShelves = JSONArray()
        for (sh in shelves) {
            val id = sh.getString("id"); val a = sh.getJSONArray("sites"); val keep = JSONArray()
            for (i in 0 until a.length()) if (owner[a.getString(i)]?.first == id) keep.put(a.getString(i))
            outShelves.put(sh.put("sites", keep))
        }
        return JSONObject().put("shelves", outShelves)
            .put("exceptions", JSONArray(pick["exceptions"] ?: "[]")).put("sets", JSONArray(pick["sets"] ?: "[]"))
            .put("plans", JSONArray(pick["plans"] ?: "[]")).put("live", JSONArray(pick["live"] ?: "[]"))
            .put("blocklists", JSONArray(pick.keys.filter { it.startsWith("bl:") }.sorted().map { JSONObject(pick[it]!!) }))
            .put("stamps", stamps)
            .put("updatedAt", maxOf(L.optLong("updatedAt"), R.optLong("updatedAt")))
    }

    /** 中身で比べる（キーの並び・書き方の違いは同じと見る。PC の sameSettings と同じ） */
    private fun canon(v: Any?): String = when (v) {
        is JSONObject -> v.keys().asSequence().sorted().joinToString(",", "{", "}") { JSONObject.quote(it) + ":" + canon(v.opt(it)) }
        is JSONArray -> (0 until v.length()).joinToString(",", "[", "]") { canon(v.opt(it)) }
        is String -> JSONObject.quote(v)
        null, JSONObject.NULL -> "null"
        is Number -> if (v.toDouble() == Math.floor(v.toDouble()) && !v.toDouble().isInfinite()) v.toLong().toString() else v.toString()
        else -> v.toString()
    }
    private fun canonStr(s: String): String = try { canon(org.json.JSONTokener(s).nextValue()) } catch (e: Exception) { s }
    fun same(a: JSONObject, b: JSONObject): Boolean {
        val fa = flat(a); val fb = flat(b)
        if (fa.keys != fb.keys || fa.any { (k, v) -> v != fb[k] && canonStr(v) != canonStr(fb[k] ?: "") }) return false
        val sa = a.optJSONObject("stamps") ?: JSONObject(); val sb = b.optJSONObject("stamps") ?: JSONObject()
        val keys = sa.keys().asSequence().toSet() + sb.keys().asSequence().toSet()
        return keys.all { sa.optLong(it) == sb.optLong(it) }
    }
}
