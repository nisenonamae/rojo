package com.nisenonamae.rojo

import android.content.Context
import org.json.JSONArray

/** 籠城の状態と設定（端末の中だけに保存） */
class Store(ctx: Context) {
    private val p = ctx.applicationContext.getSharedPreferences("rojo", Context.MODE_PRIVATE)

    var lockStart: Long
        get() = p.getLong("lockStart", 0)
        set(v) { p.edit().putLong("lockStart", v).commit() }

    var lockUntil: Long
        get() = p.getLong("lockUntil", 0)
        set(v) { p.edit().putLong("lockUntil", v).commit() }

    /** ネットの時刻 − 端末の時刻 */
    var clockOffset: Long
        get() = p.getLong("clockOffset", 0)
        set(v) { p.edit().putLong("clockOffset", v).commit() }

    /** 籠城中に止めるアプリ（自分で選んだもの） */
    var blockedApps: Set<String>
        get() = p.getStringSet("blockedApps", DEFAULT_APPS)!!.toSet()
        set(v) { p.edit().putStringSet("blockedApps", v.toSet()).commit() }

    /** 籠城が一時停止をかけたアプリ（解除するときの控え） */
    var suspended: Set<String>
        get() = p.getStringSet("suspended", emptySet())!!.toSet()
        set(v) { p.edit().putStringSet("suspended", v.toSet()).commit() }

    /** 終了したのに、まだ一時停止を解けていない */
    var pending: Boolean
        get() = p.getBoolean("pending", false)
        set(v) { p.edit().putBoolean("pending", v).commit() }

    var lastResuspend: Long
        get() = p.getLong("lastResuspend", 0)
        set(v) { p.edit().putLong("lastResuspend", v).apply() }

    var lastUpdateCheck: Long
        get() = p.getLong("lastUpdateCheck", 0)
        set(v) { p.edit().putLong("lastUpdateCheck", v).apply() }

    /** 集中ブラウザで閉じるサイト */
    var blocklist: List<String>
        get() = p.getString("blocklist", null)?.let { s ->
            val a = JSONArray(s); List(a.length()) { a.getString(it) }
        } ?: DEFAULT_BLOCK
        set(v) { p.edit().putString("blocklist", JSONArray(v).toString()).commit() }

    /** 出撃先（[{name,url}] の JSON） */
    var sitesJson: String
        get() = p.getString("sites", DEFAULT_SITES)!!
        set(v) { p.edit().putString("sites", v).commit() }

    companion object {
        val DEFAULT_APPS = setOf("com.google.android.youtube")
        val DEFAULT_BLOCK = listOf("youtube.com", "x.com", "twitter.com", "instagram.com", "tiktok.com", "nicovideo.jp", "twitch.tv")
        const val DEFAULT_SITES = """[{"name":"Google","url":"https://www.google.com/"},{"name":"GitHub","url":"https://github.com/"},{"name":"Notion","url":"https://www.notion.so/"}]"""
    }
}
