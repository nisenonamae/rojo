package com.nisenonamae.rojo

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/** 配信：誰を見てよいか・配信中かを調べる（画面は PC と同じ live.js） */
object Live {
    val exec = Executors.newFixedThreadPool(3)
    private val HOSTS = Regex("^https://(www\\.youtube\\.com|kick\\.com|live\\.nicovideo\\.jp|decapi\\.me)/")

    fun chOk(p: String, ch: String) = if (p == "youtube") Regex("^UC[\\w-]{22}$").matches(ch)
        else p in setOf("twitch", "kick") && Regex("^[A-Za-z0-9_]{2,40}$").matches(ch)

    /** 今見てよい配信者の id（籠城中は、始めたときに「籠城中もOK」だった人だけ） */
    fun allowed(s: Store, locked: Boolean): JSONArray {
        val out = JSONArray()
        val list = s.settings.optJSONArray("live") ?: return out
        val act = if (locked) Sessions.active(s) else emptyList()
        if (act.any { !it.optBoolean("live") }) return out          // どれか1つでも「配信だめ」ならだめ
        for (i in 0 until list.length()) {
            val x = list.optJSONObject(i) ?: continue
            if (!chOk(x.optString("p"), x.optString("ch"))) continue
            if (locked) {
                if (!x.optBoolean("ok")) continue
                if (!act.all { x.optString("id") in Policy.strList(it.optJSONArray("liveIds")) }) continue   // 始めたときに「籠城中もOK」だった人だけ
            }
            out.put(x.optString("id"))
        }
        return out
    }

    /** 配信サイトのページを読む（読むだけ） */
    private val POST_OK = Regex("^https://www\\.youtube\\.com/youtubei/v1/(browse|next|search|player)(\\?|$)")
    fun peek(url: String, body: String? = null): JSONObject {
        if (!HOSTS.containsMatchIn(url)) return JSONObject().put("error", "host")
        if (body != null && !POST_OK.containsMatchIn(url)) return JSONObject().put("error", "post")   // 送れるのは YouTube の読み取りだけ
        return try {
            val c = URL(url).openConnection() as HttpURLConnection
            c.connectTimeout = 8_000; c.readTimeout = 12_000; c.useCaches = false
            c.setRequestProperty("Accept-Language", "ja")
            if (body != null) {
                c.requestMethod = "POST"; c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(body.take(20_000).toByteArray()) }
            }
            c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36")
            val code = c.responseCode
            val t = (if (code < 400) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            JSONObject().put("status", code).put("url", c.url.toString()).put("text", t.take(1_500_000))
        } catch (e: Exception) { JSONObject().put("error", e.message ?: e.toString()) }
    }
}
