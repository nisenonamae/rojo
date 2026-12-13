package com.nisenonamae.rojo

import android.content.pm.PackageManager
import rikka.shizuku.Shizuku

/** Shizuku 経由でシェル権限のコマンドを動かす */
object Shell {
    const val SHIZUKU_PKG = "moe.shizuku.privileged.api"

    /** none = Shizuku が動いていない / noperm = 許可がない / ready = 使える */
    fun state(): String = try {
        when {
            !Shizuku.pingBinder() -> "none"
            Shizuku.checkSelfPermission() != PackageManager.PERMISSION_GRANTED -> "noperm"
            else -> "ready"
        }
    } catch (e: Throwable) {
        "none"
    }

    fun ready() = state() == "ready"

    fun requestPermission() {
        try {
            if (Shizuku.pingBinder() && Shizuku.checkSelfPermission() != PackageManager.PERMISSION_GRANTED) {
                Shizuku.requestPermission(1)
            }
        } catch (_: Throwable) {}
    }

    /** 終了コードと出力を返す。使えないときは -1 */
    fun run(vararg cmd: String): Pair<Int, String> {
        if (!ready()) return -1 to "shizuku not ready"
        return try {
            val m = Shizuku::class.java.getDeclaredMethod(
                "newProcess",
                Array<String>::class.java, Array<String>::class.java, String::class.java
            )
            m.isAccessible = true
            val p = m.invoke(null, arrayOf(*cmd), null, null) as Process
            val out = p.inputStream.bufferedReader().readText() + p.errorStream.bufferedReader().readText()
            p.waitFor() to out
        } catch (e: Throwable) {
            -1 to (e.message ?: e.toString())
        }
    }

    fun suspend(pkg: String) = run("pm", "suspend", "--user", "0", pkg).first == 0
    fun unsuspend(pkg: String) = run("pm", "unsuspend", "--user", "0", pkg).first == 0
}
