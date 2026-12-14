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
            val cur = if (data != null && data.optInt("v") == 2) data
                      else JSONObject().put("v", 2).put("sessions", JSONArray()).put("cancelled", data?.optJSONArray("cancelled") ?: JSONArray())
            val next = mutate(cur) ?: return
            val body = JSONObject().put("message", "籠城：セッション").put("content", Base64.encodeToString(next.toString().toByteArray(), Base64.NO_WRAP))
            if (sha != null) body.put("sha", sha)
            val (pc, _) = req(token, "PUT", body.toString())
            if (pc < 300) { Signal.send("lock"); return }
            if (pc != 409 && pc != 422) return
        }
    }

    /** セッションをほかの端末に広げる（同じ id は、終わりは遅いほう・決まりは閉じるほうに合わせる） */
    fun pushLater(ctx: Context, sess: JSONObject) {
        val app = ctx.applicationContext
        exec.execute {
            try {
                val s = Store(app)
                if (s.token.isEmpty()) return@execute
                val now = Lock.now(s)
                write(s.token) { r ->
                    val list = Rules.list(r.optJSONArray("sessions")).filter { it.optLong("until") > now - 10 * 60_000L }.toMutableList()
                    val i = list.indexOfFirst { it.optString("id") == sess.optString("id") }
                    if (i >= 0) {
                        val m = Sessions.merge(list[i], sess)
                        if (Sessions.same(m, list[i])) return@write null
                        list[i] = m
                    } else list += sess
                    val c = r.optJSONArray("cancelled") ?: JSONArray()
                    JSONObject().put("v", 2).put("sessions", JSONArray(list)).put("cancelled", JSONArray(Policy.strList(c).takeLast(20)))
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
                    JSONObject().put("v", 2)
                        .put("sessions", JSONArray(Rules.list(r.optJSONArray("sessions")).filter { it.optString("key") != key }))
                        .put("cancelled", JSONArray(c.takeLast(20)))
                }
            } catch (_: Exception) {}
        }
    }

    /** ほかの端末で始まったセッションをここでも／取り消されたものを終える */
    fun pull(ctx: Context, token: String) {
        val (r, _) = read(token)
        if (r == null || r.optInt("v") != 2) return
        val incoming = mutableListOf<JSONObject>()
        synchronized(Store.LOCK) {
            val s = Store(ctx)
            val now = Lock.now(s)
            val cancelled = (s.cancelledKeys + Policy.strList(r.optJSONArray("cancelled"))).distinct()
            s.cancelledKeys = cancelled
            val drop = Sessions.active(s).filter { it.optString("key").isNotEmpty() && it.optString("key") in cancelled && now < it.optLong("cancelUntil") + 60_000 }
            if (drop.isNotEmpty()) {
                val ids = drop.map { it.optString("id") }.toSet()
                Sessions.finish(ctx, s, drop, Sessions.all(s).filter { it.optString("id") !in ids }, cancelled = true)
            }
            for (x in Rules.list(r.optJSONArray("sessions"))) {
                if ("phone" !in Policy.strList(x.optJSONArray("devs")) || x.optLong("until") <= now) continue
                if (x.optString("key").isNotEmpty() && x.optString("key") in cancelled) continue
                incoming += x
            }
            for (x in incoming) Sessions.add(ctx, x, fromShared = true)
        }
    }
}
