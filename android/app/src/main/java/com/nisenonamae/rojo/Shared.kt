package com.nisenonamae.rojo

import android.content.Context
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * 三台同時：籠城を3台に広げる（notion-daily の rojo/lock.json。PC の拡張機能と同じ形）。
 * 終わる時刻は延ばすことしかできない。取り消しは、予定で始まって3分以内のものだけ。
 */
object Shared {
    private const val API = "https://api.github.com/repos/nisenonamae/notion-daily/contents/rojo/lock.json"
    private val exec = Executors.newSingleThreadExecutor()

    private fun req(token: String, method: String, body: String? = null): Pair<Int, String> {
        val c = URL(API).openConnection() as HttpURLConnection
        c.requestMethod = method; c.connectTimeout = 10_000; c.readTimeout = 20_000; c.useCaches = false
        c.setRequestProperty("Authorization", "Bearer $token")
        c.setRequestProperty("Accept", "application/vnd.github+json")
        if (body != null) { c.doOutput = true; c.setRequestProperty("Content-Type", "application/json"); c.outputStream.use { it.write(body.toByteArray()) } }
        val code = c.responseCode
        val text = try { (if (code < 400) c.inputStream else c.errorStream)?.bufferedReader()?.readText() ?: "" } catch (e: Exception) { "" }
        c.disconnect()
        return code to text
    }

    private fun read(token: String): Pair<JSONObject?, String?> {
        val (code, text) = req(token, "GET")
        if (code == 404) return null to null
        if (code != 200) throw Exception("GitHub $code")
        val j = JSONObject(text)
        val data = try { JSONObject(String(Base64.decode(j.optString("content"), Base64.DEFAULT))) } catch (e: Exception) { null }
        return data to j.optString("sha")
    }

    private fun write(token: String, mutate: (JSONObject) -> JSONObject?) {
        repeat(3) {
            val (data, sha) = read(token)
            val next = mutate(data ?: JSONObject().put("until", 0).put("strength", 1).put("key", "").put("cancelUntil", 0).put("cancelled", JSONArray())) ?: return
            val body = JSONObject().put("message", "籠城：三台同時").put("content", Base64.encodeToString(next.toString().toByteArray(), Base64.NO_WRAP))
            if (sha != null) body.put("sha", sha)
            val (pc, _) = req(token, "PUT", body.toString())
            if (pc < 300) { Signal.send("lock"); return }
            if (pc != 409 && pc != 422) return
        }
    }

    fun pushLater(ctx: Context, until: Long, strength: Int, key: String, cancelUntil: Long, live: Boolean = false) {
        val app = ctx.applicationContext
        exec.execute {
            try {
                val s = Store(app)
                if (s.token.isEmpty()) return@execute
                val now = Lock.now(s)
                write(s.token) { r ->
                    val rUntil = r.optLong("until"); val rStr = r.optInt("strength", 1)
                    val active = rUntil > now
                    val rLive = r.optBoolean("live", false)
                    if (active && rUntil >= until && rStr >= strength && (live || !rLive)) return@write null
                    val longer = !active || until >= rUntil
                    JSONObject()
                        .put("until", if (active) maxOf(rUntil, until) else until)
                        .put("strength", if (active) maxOf(rStr, strength) else strength)
                        .put("key", if (longer) key else r.optString("key"))
                        .put("cancelUntil", if (longer) cancelUntil else r.optLong("cancelUntil"))
                        .put("cancelled", r.optJSONArray("cancelled") ?: JSONArray())
                        .put("live", if (active) rLive && live else live)      // どこか1台でも「だめ」ならだめ
                        .put("by", "phone")
                }
            } catch (_: Exception) {}
        }
    }

    fun cancelLater(ctx: Context, key: String, now: Long) {
        val app = ctx.applicationContext
        exec.execute {
            try {
                val s = Store(app)
                if (s.token.isEmpty()) return@execute
                write(s.token) { r ->
                    val c = Policy.strList(r.optJSONArray("cancelled")).toMutableList()
                    if (key !in c) c += key
                    val n = JSONObject(r.toString()).put("cancelled", JSONArray(c.takeLast(20)))
                    if (r.optString("key") == key) n.put("until", minOf(r.optLong("until"), now))
                    n
                }
            } catch (_: Exception) {}
        }
    }

    /** ほかの端末で始まった籠城をここでも始める／取り消されたものを終える */
    fun pull(ctx: Context, token: String) {
        val (r, _) = read(token)
        if (r == null) return
        synchronized(Store.LOCK) {
            val s = Store(ctx)
            val now = Lock.now(s)
            val cancelled = (s.cancelledKeys + Policy.strList(r.optJSONArray("cancelled"))).distinct()
            s.cancelledKeys = cancelled
            if (Lock.isLocked(s) && s.lockKey.isNotEmpty() && s.lockKey in cancelled && now < s.cancelUntil + 60_000) {
                Lock.endLock(ctx, s, cancelled = true); return
            }
            val until = r.optLong("until"); val str = r.optInt("strength", 1); val key = r.optString("key")
            val live = r.optBoolean("live", false)
            if (until > now && !(key.isNotEmpty() && key in cancelled) &&
                (!Lock.isLocked(s) || s.lockUntil < until - 30_000 || s.strength < str || (s.liveOk && !live))) {
                Lock.start(ctx, ((until - now) / 60_000 + 1).toInt(), str, key, r.optLong("cancelUntil"), fromShared = true, live = live)
            }
        }
    }
}
