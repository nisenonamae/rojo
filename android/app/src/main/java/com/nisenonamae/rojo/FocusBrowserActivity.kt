package com.nisenonamae.rojo

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import java.io.ByteArrayInputStream

/** 集中ブラウザ。籠城中のスマホのネットはここだけ。閉門リストのサイトは開かない */
class FocusBrowserActivity : Activity() {

    private lateinit var web: WebView
    private lateinit var bar: EditText
    private lateinit var store: Store

    private val BG = 0xFF0D1117.toInt()
    private val WALL = 0xFF161C26.toInt()
    private val TEXT = 0xFFE8E4DA.toInt()
    private val GOLD = 0xFFE0A83E.toInt()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        window.statusBarColor = BG
        window.navigationBarColor = BG

        val dp = { v: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt() }

        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(BG) }
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), dp(8), dp(8), dp(8))
        }
        fun button(label: String, onClick: () -> Unit) = TextView(this).apply {
            text = label; setTextColor(GOLD); textSize = 22f
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(4), dp(12), dp(4))
            setOnClickListener { onClick() }
        }
        val back = button("‹") { if (web.canGoBack()) web.goBack() else finish() }
        bar = EditText(this).apply {
            setSingleLine(); textSize = 15f
            setTextColor(TEXT); setHintTextColor(0xFF8A93A3.toInt()); hint = "検索 または URL"
            setBackgroundColor(WALL); setPadding(dp(12), dp(8), dp(12), dp(8))
            imeOptions = EditorInfo.IME_ACTION_GO
            setOnEditorActionListener { _, _, _ -> go(text.toString()); true }
        }
        val home = button("城") { finish() }
        top.addView(back)
        top.addView(bar, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        top.addView(home)

        web = WebView(this)
        web.setBackgroundColor(BG)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                val u = r.url
                if (u.scheme != "http" && u.scheme != "https") return true
                if (blocked(u)) { showBlocked(u.host ?: ""); return true }
                return false
            }

            override fun onPageStarted(v: WebView, url: String?, favicon: Bitmap?) {
                if (url == null || url.startsWith("data:")) return
                val u = Uri.parse(url)
                if (blocked(u)) { v.stopLoading(); showBlocked(u.host ?: ""); return }
                bar.setText(url)
            }

            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
                if (r.isForMainFrame && blocked(r.url)) return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                return null
            }
        }

        root.addView(top)
        root.addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)

        go(intent.getStringExtra("url") ?: "https://www.google.com/")
    }

    private fun go(input: String) {
        val v = input.trim()
        if (v.isEmpty()) return
        val looksUrl = !v.contains(' ') && Regex("""\.[a-zA-Z]{2,}(/|$|:|\?)""").containsMatchIn(v)
        val url = when {
            v.startsWith("http://") || v.startsWith("https://") -> v
            looksUrl -> "https://$v"
            else -> "https://www.google.com/search?q=" + Uri.encode(v)
        }
        web.loadUrl(url)
    }

    private var comp: Pair<Long, Policy.Comp>? = null
    private fun blocked(u: Uri): Boolean {
        if (!Lock.isLocked(store)) return false
        val c0 = comp
        val c = if (c0 != null && System.currentTimeMillis() - c0.first < 5000) c0.second
                else Policy.compute(store).also { comp = System.currentTimeMillis() to it }
        return Policy.urlState(u.toString(), c) == 0
    }

    private fun showBlocked(host: String) {
        val html = """
            <html><body style="background:#0d1117;color:#e8e4da;font-family:sans-serif;display:flex;
            flex-direction:column;align-items:center;justify-content:center;height:90vh;margin:0">
            <div style="font-size:15px;letter-spacing:.5em;color:#8a93a3">閉門中</div>
            <div style="font-size:20px;margin-top:12px">$host</div></body></html>
        """.trimIndent()
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK && web.canGoBack()) { web.goBack(); return true }
        return super.onKeyDown(keyCode, event)
    }
}
