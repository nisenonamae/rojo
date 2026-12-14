package com.nisenonamae.rojo

import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** はじめの設定（PC の拡張機能と同じ棚。スマホはアプリも入る） */
object Defaults {
    private fun shelf(id: String, name: String, group: String, sites: List<String>, lv: List<Int>) = JSONObject()
        .put("id", id).put("name", name).put("group", group).put("sites", JSONArray(sites))
        .put("levels", JSONObject().put("mac", JSONArray(lv)).put("cb", JSONArray(lv)).put("phone", JSONArray(lv)))

    fun settings(s: Store? = null): JSONObject {
        val shelves = JSONArray(listOf(
            shelf("apps", "自作アプリ", "study", listOf("nisenonamae.github.io"), listOf(1, 1, 1)),
            shelf("kyozai", "教材", "study", listOf(), listOf(1, 1, 1)),
            shelf("school", "学校・塾", "study", listOf(), listOf(1, 1, 1)),
            shelf("dict", "辞書", "study", listOf("weblio.jp", "eow.alc.co.jp"), listOf(1, 1, 1)),
            shelf("search", "検索", "look", listOf("google.com", "bing.com"), listOf(1, 1, 0)),
            shelf("wiki", "百科", "look", listOf("wikipedia.org"), listOf(1, 1, 0)),
            shelf("ai", "AI", "look", listOf("chatgpt.com", "claude.ai", "gemini.google.com"), listOf(1, 1, 0)),
            shelf("work", "作業", "work", listOf("github.com", "notion.so", "drive.google.com"), listOf(1, 1, 0)),
            shelf("contact", "連絡", "work", listOf("mail.google.com", "line.me"), listOf(1, 1, 0)),
            shelf("video", "動画", "fun", listOf("youtube.com", "nicovideo.jp"), listOf(1, 0, 0)),
            shelf("live", "配信", "fun", listOf("twitch.tv", "live.nicovideo.jp", "kick.com"), listOf(1, 0, 0)),
            shelf("sns", "SNS", "fun", listOf("x.com", "twitter.com", "instagram.com"), listOf(1, 0, 0)),
            shelf("game", "ゲーム", "fun", listOf(), listOf(1, 0, 0)),
            shelf("shop", "買い物", "fun", listOf("amazon.co.jp", "rakuten.co.jp"), listOf(1, 0, 0)),
            shelf("short", "ショート", "ban", listOf("tiktok.com", "youtube.com/shorts"), listOf(2, 0, 0))
        ))
        val sets = JSONArray()
            .put(JSONObject().put("k", "勉").put("min", 50).put("str", 1))
            .put(JSONObject().put("k", "数").put("min", 90).put("str", 2))
            .put(JSONObject().put("k", "軽").put("min", 25).put("str", 1))
        // 0.2 までの閉門リストを引き継ぐ
        if (s != null) {
            val video = (0 until shelves.length()).map { shelves.getJSONObject(it) }.first { it.getString("id") == "video" }
            val known = (0 until shelves.length()).flatMap { i -> val a = shelves.getJSONObject(i).getJSONArray("sites"); (0 until a.length()).map { a.getString(it) } }.toSet()
            for (d in s.oldBlocklist) if (d !in known) video.getJSONArray("sites").put(d)
        }
        return JSONObject().put("shelves", shelves).put("exceptions", JSONArray()).put("sets", sets).put("plans", JSONArray()).put("updatedAt", 0)
    }

    /** よく使うアプリを、はじめから棚に入れておく */
    val APP_SEEDS = mapOf(
        "video" to listOf("com.google.android.youtube", "jp.nicovideo.android"),
        "live" to listOf("tv.twitch.android.app"),
        "sns" to listOf("com.twitter.android", "com.instagram.android", "com.facebook.katana"),
        "short" to listOf("com.zhiliaoapp.musically", "com.ss.android.ugc.trill"),
        "contact" to listOf("jp.naver.line.android", "com.google.android.gm"),
        "ai" to listOf("com.openai.chatgpt", "com.anthropic.claude", "com.google.android.apps.bard"),
        "work" to listOf("com.github.android", "notion.id", "com.google.android.apps.docs"),
        "shop" to listOf("com.amazon.mShop.android.shopping", "jp.co.rakuten.android")
    )
}

/** 何を開いて何を閉じるか（PC の拡張機能と同じ決まり） */
object Policy {
    const val DEV = "phone"
    data class Comp(val locked: Boolean, val idx: Int, val strong: Boolean, val st: Map<String, Int>, val ex: List<String>, val rewardOn: Boolean)

    private val RANK = mapOf(0 to 2, 2 to 1, 1 to 0)
    private fun stronger(a: Int?, b: Int) = if (a == null || RANK[b]!! > RANK[a]!!) b else a

    fun shelves(o: JSONObject): List<JSONObject> = o.optJSONArray("shelves")?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } } ?: emptyList()
    fun sites(sh: JSONObject): List<String> = sh.optJSONArray("sites")?.let { a -> (0 until a.length()).map { a.getString(it) } } ?: emptyList()
    fun levels(sh: JSONObject): List<Int> {
        val a = sh.optJSONObject("levels")?.optJSONArray(DEV) ?: return listOf(1, 1, 0)
        return (0 until 3).map { a.optInt(it, 0) }
    }
    fun strList(a: JSONArray?): List<String> = a?.let { (0 until it.length()).map { i -> it.getString(i) } } ?: emptyList()

    fun compute(s: Store): Comp {
        val locked = Lock.isLocked(s)
        val act = if (locked) Sessions.active(s) else emptyList()
        val now = Lock.now(s)
        val rw = s.reward
        val rewardOn = !locked && rw.optBoolean("on") && rw.optDouble("bal", 0.0) > 0
        val cur = s.settings
        val passes = s.passes
        val st = HashMap<String, Int>()
        // ふだんの決まり（セッション中も効く。10秒待ちはセッション中は閉じる）
        for (sh in shelves(cur)) {
            if (sh.optString("group") == "__deleted") continue     // 消した棚
            val L = levels(sh)
            for (e in sites(sh)) {
                var v = L.getOrElse(0) { 1 }
                if (locked && v == 2) v = 0
                if (!locked && v != 1 && rewardOn && sh.optString("group") != "ban") v = 1
                if (!locked && v != 1 && passes.optLong(e, 0) > now) v = 1
                st[e] = stronger(st[e], v)
            }
        }
        // セッション：閉じるものは閉じる。「これだけ開ける」があれば、どのセッションでも開いているものだけ開く
        var strong = false
        var allow: Set<String>? = null
        for (x in act) {
            for (e in strList(x.optJSONArray("block"))) st[e] = 0
            if (x.optString("mode") == "allow") {
                strong = true
                val A = strList(x.optJSONArray("allow")).toSet()
                allow = allow?.filter { it in A }?.toSet() ?: A
            }
        }
        if (strong) {
            val A = allow ?: emptySet()
            for (e in st.keys.toList()) if (st[e] == 1 && e !in A) st[e] = 0
            for (e in A) if (st[e] != 0) st[e] = 1
        }
        var ex = strList(cur.optJSONArray("exceptions"))
        for (x in act) { val E = strList(x.optJSONArray("ex")).toSet(); ex = ex.filter { it in E } }   // 例外は、始めたときにもあったものだけ
        return Comp(locked, 0, strong, st, ex, rewardOn)
    }

    /** アプリがいまどうなるか。棚に入っていなければ null */
    fun appState(pkg: String, c: Comp): Int? = c.st["app:$pkg"]

    /** URL がいまどうなるか */
    fun urlState(url: String, c: Comp): Int {
        val u = try { Uri.parse(if (url.startsWith("http")) url else "https://$url") } catch (e: Exception) { return 1 }
        val host = (u.host ?: return 1).lowercase().removePrefix("www.")
        val full = host + (u.encodedPath ?: "") + (u.encodedQuery?.let { "?$it" } ?: "")
        if (c.ex.any { full.startsWith(it) }) return 1
        var best: String? = null
        for (e in c.st.keys) {
            if (e.startsWith("app:")) continue
            val hit = if (e.contains('/')) full.startsWith(e) else host == e || host.endsWith(".$e")
            if (hit && (best == null || e.length > best.length)) best = e
        }
        if (best != null) return c.st[best]!!
        return if (c.strong) 0 else 1
    }

    /** 当てはまる 10秒待ちの項目（通ったら開けるもの） */
    fun waitEntries(url: String?, pkg: String?, c: Comp): List<String> {
        if (pkg != null) return listOf("app:$pkg").filter { c.st[it] == 2 }
        val u = Uri.parse(if (url!!.startsWith("http")) url else "https://$url")
        val host = (u.host ?: "").lowercase().removePrefix("www.")
        val full = host + (u.encodedPath ?: "")
        return c.st.filter { (e, v) -> v == 2 && !e.startsWith("app:") && (if (e.contains('/')) full.startsWith(e) else host == e || host.endsWith(".$e")) }.keys.toList()
    }

    /** 入っているアプリを棚に振り分ける（はじめて見たアプリだけ。消したものは戻さない） */
    fun seed(ctx: Context, s: Store): Boolean {
        val pm = ctx.packageManager
        val installed = Lock.launcherApps(ctx)
        if (s.seedVersion < 2) { s.seeded = emptySet(); s.seedVersion = 2 }   // 前の同期で消えた振り分けを、一度だけやり直す
        val before = s.settings
        val o = JSONObject(before.toString())
        val all = shelves(o).filter { it.optString("group") != "__deleted" }
        val inShelf = all.flatMap { sites(it) }.toSet()
        val seeded = s.seeded.toMutableSet()
        var changed = false
        fun add(shelfId: String, pkg: String) {
            val e = "app:$pkg"
            if (e in seeded) return
            seeded += e
            if (e in inShelf) return
            all.firstOrNull { it.optString("id") == shelfId }?.getJSONArray("sites")?.put(e)
            changed = true
        }
        for ((id, list) in Defaults.APP_SEEDS) for (pkg in list) if (pkg in installed) add(id, pkg)
        // 自作アプリ（Anki2・行軍表など）は勉強の棚へ。強い籠城でも開いている
        for (pkg in installed) if (pkg.startsWith("com.nisenonamae.") && pkg != ctx.packageName) add("apps", pkg)
        for (pkg in s.oldBlockedApps) if (pkg in installed) add("video", pkg)
        for (pkg in installed) {
            val cat = try { pm.getApplicationInfo(pkg, 0).category } catch (e: Exception) { -1 }
            when (cat) {
                ApplicationInfo.CATEGORY_GAME -> add("game", pkg)
                ApplicationInfo.CATEGORY_VIDEO -> add("video", pkg)
                ApplicationInfo.CATEGORY_SOCIAL -> add("sns", pkg)
            }
        }
        s.seeded = seeded
        if (changed) {
            val now = maxOf(Lock.now(s), o.optLong("updatedAt") + 1)
            o.put("stamps", Merge.stampChanges(before, o, now))
            o.put("updatedAt", now)
            s.settings = o
        }
        return changed
    }

    fun label(ctx: Context, pkg: String): String = try {
        val pm = ctx.packageManager
        pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
    } catch (e: PackageManager.NameNotFoundException) { pkg }

    fun launch(ctx: Context, pkg: String) {
        ctx.packageManager.getLaunchIntentForPackage(pkg)?.let { ctx.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}
