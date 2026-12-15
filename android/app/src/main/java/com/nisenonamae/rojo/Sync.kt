package com.nisenonamae.rojo

import android.content.Context
import android.util.Base64
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/** 設定を GitHub（notion-daily の rojo/settings.json）で3台に配る。新しいほうが勝つ */
object Sync {
    private const val API = "https://api.github.com/repos/nisenonamae/notion-daily/contents/rojo/settings.json"
    private const val APPS_API = "https://api.github.com/repos/nisenonamae/notion-daily/contents/rojo/phone-apps.json"
    private val KEYS = listOf("shelves", "exceptions", "sets", "plans", "live", "blocklists", "yt", "stamps", "updatedAt")   // 全部書く（足りないと PC と書き合いになる）
    // 書き合いの歯止め：10分に6回より多く書いたら、30分は書かずに合図もしない
    private val writes = ArrayDeque<Long>()
    private var quietUntil = 0L
    private fun mayWrite(): Boolean {
        val n = System.currentTimeMillis()
        if (n < quietUntil) return false
        while (writes.isNotEmpty() && n - writes.first() > 10 * 60_000L) writes.removeFirst()
        if (writes.size >= 6) { quietUntil = n + 30 * 60_000L; writes.clear(); return false }
        writes.addLast(n); return true
    }

    private fun req(token: String, method: String, body: String? = null, url: String = API): Pair<Int, String> {
        val c = URL(url).openConnection() as HttpURLConnection
        c.requestMethod = method
        c.connectTimeout = 10_000; c.readTimeout = 20_000; c.useCaches = false
        c.setRequestProperty("Authorization", "Bearer $token")
        c.setRequestProperty("Accept", "application/vnd.github+json")
        if (body != null) {
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(body.toByteArray()) }
        }
        val code = c.responseCode
        val text = try { (if (code < 400) c.inputStream else c.errorStream)?.bufferedReader()?.readText() ?: "" } catch (e: Exception) { "" }
        c.disconnect()
        return code to text
    }

    /** 入っているアプリの一覧を GitHub に置く（PC からもスマホのアプリを棚に入れられるように） */
    private fun pushApps(ctx: Context, s: Store, token: String) {
        val list = Lock.launcherApps(ctx).filter { it != Shell.SHIZUKU_PKG }
            .map { it to Policy.label(ctx, it) }.sortedBy { it.second }
        val arr = org.json.JSONArray()
        for ((pkg, name) in list) arr.put(JSONObject().put("pkg", pkg).put("name", name))
        val hash = arr.toString().hashCode().toString()
        if (hash == s.appsHash) return
        val (gc, gt) = req(token, "GET", null, APPS_API)
        val sha = if (gc == 200) JSONObject(gt).optString("sha") else null
        val content = Base64.encodeToString(JSONObject().put("apps", arr).put("updatedAt", System.currentTimeMillis()).toString().toByteArray(), Base64.NO_WRAP)
        val body = JSONObject().put("message", "籠城：スマホのアプリ一覧").put("content", content)
        if (sha != null) body.put("sha", sha)
        val (pc, _) = req(token, "PUT", body.toString(), APPS_API)
        if (pc < 300) { s.appsHash = hash; Signal.send("sync") }
    }

    private val exec = Executors.newSingleThreadExecutor()
    @Volatile private var again = false

    /** 裏で同期する（画面の操作を待たせない） */
    fun later(ctx: Context) {
        val app = ctx.applicationContext
        again = true
        exec.execute {
            if (again) { again = false; now(app) }
            if (Lock.planWait != 0L) Lock.tickAsync(app)     // 予定が同期を待っていたら、もう一度見る
        }
    }

    @Synchronized
    fun now(ctx: Context) {
        val s = Store(ctx)
        val token = s.token
        if (token.isEmpty()) return
        try {
            repeat(3) {
                val (code, text) = req(token, "GET")
                var remote: JSONObject? = null
                var sha: String? = null
                if (code == 200) {
                    val j = JSONObject(text)
                    sha = j.optString("sha")
                    remote = try { JSONObject(String(Base64.decode(j.optString("content"), Base64.DEFAULT))) } catch (e: Exception) { null }
                } else if (code != 404) throw Exception("GitHub $code")
                // 取ってくる間に変わったかもしれないので、比べるのは「今の」設定と（画面の操作と同時に書かない）
                // 項目ごとに比べて、新しいほうを残す（2台で別々に変えても両方残る）
                var push: JSONObject? = null
                synchronized(Store.LOCK) {
                    val local = s.settings
                    val merged = Merge.merge(local, remote)
                    if (!Merge.same(merged, local)) {
                        s.settings = merged
                        Lock.reconcile(ctx, s)
                        Api.notifyChanged()
                    }
                    if (Policy.seed(ctx, s)) Api.notifyChanged()      // 入っているアプリを、まだ入れていない棚に足す
                    val cur = s.settings
                    if (remote == null || !remote.has("shelves") || !Merge.same(cur, remote)) {
                        push = JSONObject().also { d -> for (k in KEYS) if (cur.has(k)) d.put(k, cur.get(k)) }
                    }
                }
                val data = push ?: return finish(ctx, s, token)
                if (!mayWrite()) return finish(ctx, s, token)
                val content = Base64.encodeToString(data.toString(1).toByteArray(), Base64.NO_WRAP)
                val body = JSONObject().put("message", "籠城の設定").put("content", content)
                if (sha != null) body.put("sha", sha)
                val (pc, _) = req(token, "PUT", body.toString())
                if (pc == 409 || pc == 422) return@repeat        // 同時にほかの端末が書いた：取り直してやり直す
                if (pc >= 300) throw Exception("GitHub $pc")
                Signal.send("sync")                // ほかの端末にすぐ知らせる
                return finish(ctx, s, token)
            }
        } catch (e: Exception) {
            s.syncOk = 0; s.syncErr = e.message ?: e.toString()
            s.lastPull = System.currentTimeMillis()
            Api.notifyChanged()
        }
    }

    private fun finish(ctx: Context, s: Store, token: String) {
        try { pushApps(ctx, s, token) } catch (_: Exception) {}
        try { Shared.pull(ctx, token) } catch (_: Exception) {}
        s.syncOk = 1; s.syncErr = ""
        s.lastPull = System.currentTimeMillis()
        Api.notifyChanged()
    }
}
