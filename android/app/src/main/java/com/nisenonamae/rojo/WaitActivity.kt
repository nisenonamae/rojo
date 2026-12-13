package com.nisenonamae.rojo

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView

/** 10秒待ち：衝動で開くのを、いったん止める（アプリでもサイトでも） */
class WaitActivity : Activity() {

    private var pkg: String? = null
    private var url: String? = null
    private var browser: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = 0xFF0D1117.toInt()
        window.navigationBarColor = 0xFF0D1117.toInt()
        pkg = intent.getStringExtra("pkg")
        url = intent.getStringExtra("url")
        browser = intent.getStringExtra("browser")
        val title = pkg?.let { Policy.label(this, it) } ?: Uri.parse(if (url!!.startsWith("http")) url else "https://$url").host ?: ""
        Lock.exec.execute { val s = Store(this); Api.attempt(s) }

        val web = WebView(this)
        web.setBackgroundColor(0xFF0D1117.toInt())
        web.settings.javaScriptEnabled = true
        web.addJavascriptInterface(object {
            @JavascriptInterface fun back() = runOnUiThread { goHome() }
            @JavascriptInterface fun go() = runOnUiThread { pass() }
        }, "W")
        val safe = title.replace("<", "").replace(">", "")
        web.loadDataWithBaseURL("file:///android_asset/app/", """
<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
html,body{margin:0;height:100%;background:#0d1117;color:#e8e4da;font-family:sans-serif}
body{display:flex;align-items:center;justify-content:center}.box{width:280px;text-align:center}
.s{font-size:15px;color:#8a93a3;margin-bottom:18px}.r{display:flex;gap:10px;margin-top:28px}
button{flex:1;height:60px;border-radius:16px;border:1px solid #2a3445;background:#161c26;color:#e8e4da;display:flex;align-items:center;justify-content:center}
.b{background:#e0a83e;border-color:#e0a83e;color:#1a1204}.g{opacity:.3}.g.on{opacity:1}
</style></head><body><div class="box"><div class="s">$safe</div>
<svg viewBox="0 0 120 120" width="160" height="160"><circle cx="60" cy="60" r="50" fill="none" stroke="#1d2532" stroke-width="8"/>
<circle id="ring" cx="60" cy="60" r="50" fill="none" stroke="#e0a83e" stroke-width="8" stroke-linecap="round" stroke-dasharray="314.2" transform="rotate(-90 60 60)"/>
<text id="n" x="60" y="72" text-anchor="middle" font-size="36" fill="#e8e4da">10</text></svg>
<div class="r"><button class="b" id="bk"></button><button class="g" id="go"></button></div></div>
<script src="icons.js"></script><script>
document.getElementById('bk').innerHTML=ic('arrow-back-up',28);document.getElementById('go').innerHTML=ic('door-enter',28);
let t=10;const iv=setInterval(()=>{t--;document.getElementById('n').textContent=t;document.getElementById('ring').style.strokeDashoffset=314.2*(1-t/10);
if(t<=0){clearInterval(iv);document.getElementById('go').classList.add('on')}},1000);
document.getElementById('bk').onclick=()=>W.back();document.getElementById('go').onclick=()=>{if(t<=0)W.go()};
</script></body></html>""".trimIndent(), "text/html", "utf-8", null)
        setContentView(web)
    }

    private fun goHome() {
        startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        finish()
    }

    private fun pass() {
        Lock.exec.execute {
            val s = Store(this)
            if (!Lock.isLocked(s)) {
                val c = Policy.compute(s)
                val p = s.passes
                for (e in Policy.waitEntries(url, pkg, c)) p.put(e, Lock.now(s) + Lock.PASS_MIN * 60_000L)
                s.passes = p
                GuardService.passedUntil = System.currentTimeMillis() + 5_000
            }
            runOnUiThread {
                if (pkg != null) Policy.launch(this, pkg!!)
                else if (url != null) {
                    val i = Intent(Intent.ACTION_VIEW, Uri.parse(if (url!!.startsWith("http")) url else "https://$url"))
                    browser?.let { i.setPackage(it) }
                    try { startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (e: Exception) {}
                }
                finish()
            }
        }
    }

    override fun onBackPressed() = goHome()
}
