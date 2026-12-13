package com.nisenonamae.rojo

import android.content.Context
import android.util.Base64
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** 設定を GitHub（notion-daily の rojo/settings.json）で3台に配る。新しいほうが勝つ */
object Sync {
    private const val API = "https://api.github.com/repos/nisenonamae/notion-daily/contents/rojo/settings.json"
    private const val APPS_API = "https://api.github.com/repos/nisenonamae/notion-daily/contents/rojo/phone-apps.json"
    private val KEYS = listOf("shelves", "exceptions", "sets", "plans", "updatedAt")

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

    @Synchronized
    fun now(ctx: Context) {
        val s = Store(ctx)
        val token = s.token
        if (token.isEmpty()) return
        try {
            val (code, text) = req(token, "GET")
            var remote: JSONObject? = null
            var sha: String? = null
            if (code == 200) {
                val j = JSONObject(text)
                sha = j.optString("sha")
                remote = try { JSONObject(String(Base64.decode(j.optString("content"), Base64.DEFAULT))) } catch (e: Exception) { null }
            } else if (code != 404) throw Exception("GitHub $code")
            val local = s.settings
            if (remote != null && remote.optLong("updatedAt") > local.optLong("updatedAt")) {
                val take = JSONObject()
                for (k in KEYS) if (remote.has(k)) take.put(k, remote.get(k)) else if (local.has(k)) take.put(k, local.get(k))
                s.settings = take
                Policy.seed(ctx, s)                 // 入っているアプリを、まだ入れていない棚に足す
                Lock.reconcile(ctx, s)
            }
            val cur = s.settings
            if (remote == null || cur.optLong("updatedAt") > remote.optLong("updatedAt")) {
                val data = JSONObject()
                for (k in KEYS) if (cur.has(k)) data.put(k, cur.get(k))
                val content = Base64.encodeToString(data.toString(1).toByteArray(), Base64.NO_WRAP)
                val body = JSONObject().put("message", "籠城の設定").put("content", content)
                if (sha != null) body.put("sha", sha)
                val (pc, _) = req(token, "PUT", body.toString())
                if (pc >= 300) throw Exception("GitHub $pc")
                Signal.send("sync")                // ほかの端末にすぐ知らせる
            }
            pushApps(ctx, s, token)
            s.syncOk = 1; s.syncErr = ""
        } catch (e: Exception) {
            s.syncOk = 0; s.syncErr = e.message ?: e.toString()
        }
        s.lastPull = System.currentTimeMillis()
    }
}
