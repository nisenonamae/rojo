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

    private fun spawn(cmd: Array<String>): Process {
        val m = Shizuku::class.java.getDeclaredMethod(
            "newProcess",
            Array<String>::class.java, Array<String>::class.java, String::class.java
        )
        m.isAccessible = true
        return m.invoke(null, cmd, null, null) as Process
    }

    /** APK をシェル権限で入れる（確認画面なし）。ファイルの中身を pm に流し込む */
    fun install(f: java.io.File): Pair<Int, String> {
        if (!ready()) return -1 to "shizuku not ready"
        return try {
            val p = spawn(arrayOf("pm", "install", "-r", "-S", f.length().toString()))
            f.inputStream().use { i -> p.outputStream.use { o -> i.copyTo(o) } }
            val out = p.inputStream.bufferedReader().readText() + p.errorStream.bufferedReader().readText()
            p.waitFor() to out
        } catch (e: Throwable) {
            -1 to (e.message ?: e.toString())
        }
    }

    /** 終了コードと出力を返す。使えないときは -1 */
    fun run(vararg cmd: String): Pair<Int, String> {
        if (!ready()) return -1 to "shizuku not ready"
        return try {
            val p = spawn(arrayOf(*cmd))
            val out = p.inputStream.bufferedReader().readText() + p.errorStream.bufferedReader().readText()
            p.waitFor() to out
        } catch (e: Throwable) {
            -1 to (e.message ?: e.toString())
        }
    }

    fun suspend(pkg: String) = run("pm", "suspend", "--user", "0", pkg).first == 0
    fun unsuspend(pkg: String) = run("pm", "unsuspend", "--user", "0", pkg).first == 0
}
