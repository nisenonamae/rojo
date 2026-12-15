package com.nisenonamae.rojo

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** 3台の様子：この端末の籠城の状態を、ほかの端末に知らせる（籠城が変わったときと30分ごと。PC の brain.js と同じ形） */
object Status {
    private const val URL_ST = "https://ntfy.sh/rojo-231d2d30e49a-st"
    @Volatile private var last = ""
    @Volatile private var lastAt = 0L

    /** ほかの端末の画面に「現在の制限」を出すための、セッションの要約（ntfy の1通に収まる大きさまで。PC の briefSessions と同じ形） */
    private fun brief(list: List<JSONObject>): JSONArray {
        fun strs(a: JSONArray?) = (0 until (a?.length() ?: 0)).map { a!!.optString(it) }
        var cut = 60
        while (true) {
            val out = JSONArray()
            for (x in list) {
                val block = strs(x.optJSONArray("block")); val sites = block.filter { !it.startsWith("app:") }
                out.put(JSONObject().put("id", x.optString("id")).put("l", x.optJSONArray("lists") ?: JSONArray()).put("d", x.optJSONArray("devs") ?: JSONArray())
                    .put("by", x.optString("by")).put("s", x.optLong("start")).put("u", x.optLong("until")).put("lv", x.optBoolean("live"))
                    .put("m", x.optString("mode")).put("c", x.optString("color"))
                    .put("b", JSONArray(sites.take(cut))).put("na", block.size - sites.size).put("a", JSONArray(strs(x.optJSONArray("allow")).take(cut))))
            }
            if (out.toString().length <= 3000 || cut <= 0) return out
            cut -= 10
        }
    }

    fun maybe(ctx: Context, force: Boolean = false) {
        val s = Store(ctx)
        val locked = Lock.isLocked(s)
        val o = JSONObject().put("dev", "phone").put("locked", locked)
            .put("until", if (locked) s.lockUntil else 0).put("start", if (locked) s.lockStart else 0)
            .put("color", Sessions.main(s)?.optString("color") ?: "").put("live", locked && Sessions.active(s).all { it.optBoolean("live") }).put("at", System.currentTimeMillis())
        o.put("ss", brief(Sessions.active(s)))
        val key = "$locked|${o.optLong("until")}|${o.optString("color")}|${o.optJSONArray("ss")}"
        if (!force && key == last && System.currentTimeMillis() - lastAt < 30 * 60_000L) return
        last = key; lastAt = System.currentTimeMillis()
        Live.exec.execute {
            try {
                val c = URL(URL_ST).openConnection() as HttpURLConnection
                c.requestMethod = "POST"; c.doOutput = true; c.connectTimeout = 8_000; c.readTimeout = 8_000
                c.outputStream.use { it.write(o.toString().toByteArray()) }
                c.responseCode
            } catch (_: Exception) { last = "" }
        }
    }
}
