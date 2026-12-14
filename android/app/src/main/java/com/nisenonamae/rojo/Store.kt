package com.nisenonamae.rojo

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** 籠城の状態と設定（端末の中に保存。設定だけは GitHub で3台に配る） */
class Store(ctx: Context) {
    companion object {
        /** 設定を読み書きするときの鍵（画面の操作と同期が同時に書かないように） */
        val LOCK = Any()
    }
    private val p = ctx.applicationContext.getSharedPreferences("rojo", Context.MODE_PRIVATE)

    private fun long(k: String) = p.getLong(k, 0)
    private fun putLong(k: String, v: Long) = p.edit().putLong(k, v).commit()
    private fun str(k: String, d: String) = p.getString(k, d) ?: d
    private fun putStr(k: String, v: String) = p.edit().putString(k, v).commit()

    var lockStart: Long get() = long("lockStart"); set(v) { putLong("lockStart", v) }
    var lockUntil: Long get() = long("lockUntil"); set(v) { putLong("lockUntil", v) }
    /** 1=ふつうの籠城 2=強い籠城 */
    var strength: Int get() = p.getInt("strength", 1); set(v) { p.edit().putInt("strength", v).commit() }
    /** ネットの時刻 − 端末の時刻 */
    var clockOffset: Long get() = long("clockOffset"); set(v) { putLong("clockOffset", v) }

    /** 籠城が一時停止をかけたアプリ（解除するときの控え） */
    var suspended: Set<String>
        get() = p.getStringSet("suspended", emptySet())!!.toSet()
        set(v) { p.edit().putStringSet("suspended", v.toSet()).commit() }
    /** 外すべき一時停止を、まだ外せていない */
    var pending: Boolean get() = p.getBoolean("pending", false); set(v) { p.edit().putBoolean("pending", v).commit() }
    var lastResuspend: Long get() = long("lastResuspend"); set(v) { p.edit().putLong("lastResuspend", v).apply() }
    var lastUpdateCheck: Long get() = long("lastUpdateCheck"); set(v) { p.edit().putLong("lastUpdateCheck", v).apply() }

    /** 3台で共通の設定 {shelves, exceptions, sets, plans, updatedAt} */
    var settings: JSONObject
        get() = try { JSONObject(str("settings", "")) } catch (e: Exception) { Defaults.settings(this) }
        set(v) { putStr("settings", v.toString()) }
    /** 予定の目印（取り消しに使う）と、取り消せる期限 */
    var lockKey: String get() = str("lockKey", ""); set(v) { putStr("lockKey", v) }
    var cancelUntil: Long get() = long("cancelUntil"); set(v) { putLong("cancelUntil", v) }
    /** 始まりに取り消した予定の目印 */
    var cancelledKeys: List<String>
        get() = try { JSONArray(str("cancelledKeys", "[]")).let { a -> List(a.length()) { a.getString(it) } } } catch (e: Exception) { emptyList() }
        set(v) { putStr("cancelledKeys", JSONArray(v.takeLast(30)).toString()) }
    /** 籠城中に変えた予定（終わってから効く） */
    var pendingPlans: JSONArray?
        get() = str("pendingPlans", "").let { if (it.isEmpty()) null else try { JSONArray(it) } catch (e: Exception) { null } }
        set(v) { putStr("pendingPlans", v?.toString() ?: "") }

    /** この端末で動いているセッション（PC の拡張機能と同じ形） */
    var sessions: JSONArray
        get() = try { JSONArray(str("sessions", "[]")) } catch (e: Exception) { JSONArray() }
        set(v) { putStr("sessions", v.toString()) }
    /** ブロックリストを最後に使った時刻（並べる順。端末の中だけ） */
    var listUsed: JSONObject
        get() = try { JSONObject(str("listUsed", "{}")) } catch (e: Exception) { JSONObject() }
        set(v) { putStr("listUsed", v.toString()) }
    /** この籠城で配信を見てよいか */
    var liveOk: Boolean get() = p.getBoolean("liveOk", false); set(v) { p.edit().putBoolean("liveOk", v).commit() }
    /** 籠城を始めたときの設定（途中で緩めても籠城が終わるまで効かない） */
    var lockSnap: JSONObject?
        get() = str("lockSnap", "").let { if (it.isEmpty()) null else try { JSONObject(it) } catch (e: Exception) { null } }
        set(v) { putStr("lockSnap", v?.toString() ?: "") }
    /** 10秒待ちを通ったもの {entry: 期限} */
    var passes: JSONObject
        get() = try { JSONObject(str("passes", "{}")) } catch (e: Exception) { JSONObject() }
        set(v) { putStr("passes", v.toString()) }
    /** ごほうび時間 {bal, on, at} */
    var reward: JSONObject
        get() = try { JSONObject(str("reward", "{}")) } catch (e: Exception) { JSONObject() }
        set(v) { putStr("reward", v.toString()) }
    /** 記録 {locks:[{start,end,str}], attempts:{日付:回数}} */
    var stats: JSONObject
        get() = try { JSONObject(str("stats", "{}")) } catch (e: Exception) { JSONObject() }
        set(v) { putStr("stats", v.toString()) }

    /** GitHub のトークン（この端末の中だけ） */
    var token: String get() = str("token", ""); set(v) { putStr("token", v) }
    /** -1=まだ 0=失敗 1=成功 */
    var syncOk: Int get() = p.getInt("syncOk", -1); set(v) { p.edit().putInt("syncOk", v).commit() }
    var syncErr: String get() = str("syncErr", ""); set(v) { putStr("syncErr", v) }
    var lastPull: Long get() = long("lastPull"); set(v) { p.edit().putLong("lastPull", v).apply() }
    /** GitHub に置いたアプリ一覧の控え（変わったときだけ置き直す） */
    var appsHash: String get() = str("appsHash", ""); set(v) { putStr("appsHash", v) }
    /** はじめの振り分けで一度入れたアプリ（消したあとで勝手に戻さないため） */
    var seeded: Set<String>
        get() = p.getStringSet("seeded", emptySet())!!.toSet()
        set(v) { p.edit().putStringSet("seeded", v.toSet()).commit() }

    var seedVersion: Int get() = p.getInt("seedVersion", 0); set(v) { p.edit().putInt("seedVersion", v).commit() }

    /** 0.2 までの設定（引き継ぎ用） */
    val oldBlockedApps: Set<String> get() = p.getStringSet("blockedApps", emptySet())!!.toSet()
    val oldBlocklist: List<String>
        get() = p.getString("blocklist", null)?.let { s -> val a = JSONArray(s); List(a.length()) { a.getString(it) } } ?: emptyList()
}
