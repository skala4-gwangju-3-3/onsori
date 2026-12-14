// Device check of the Galaxy shell (an emulator has no Gemini Nano, so the samples read with the rules alone there).
// Only pass/fail, timings and addresses are logged: no text of the papers.
package app.onsori

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.speech.tts.TextToSpeech
import android.speech.tts.Voice
import android.util.Log
import android.view.KeyEvent
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.net.InetSocketAddress
import java.net.Socket
import java.util.Collections
import java.util.Locale
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class ShellTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var scenario: ActivityScenario<MainActivity>
    private lateinit var web: WebView
    private val seen = Collections.synchronizedList(mutableListOf<String>()) // every address shouldInterceptRequest was asked for

    @Before
    fun launch() {
        listOf("input keyevent KEYCODE_WAKEUP", "wm dismiss-keyguard", "svc power stayon true").forEach(::shell) // the page reads only while it is seen
        scenario = ActivityScenario.launch(MainActivity::class.java)
        scenario.onActivity { web = it.web }
        // the first load happened in onCreate, before the note below was attached: wait for it, mark it, load again
        assertTrue("첫 화면 준비", until(READY, 30))
        js("window.__first = true")
        scenario.onActivity {
            val inner = web.webViewClient
            web.webViewClient = object : WebViewClient() { // the app's own client, with a note of what it was asked
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    seen += request.url.toString()
                    return inner.shouldInterceptRequest(view, request)
                }
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = inner.shouldOverrideUrlLoading(view, request)
            }
            web.reload()
        }
        assertTrue("다시 연 첫 화면 준비", until("!window.__first && $READY", 30))
    }

    @After
    fun close() = scenario.close()

    @Test
    fun samplesReachTheResultAndNothingLeaves() {
        shot("1-home")
        var reached = 0
        for (sample in listOf("1-electric.png", "2-health.png", "3-delivery.png", "4-job.png", "5-blurry.png")) {
            val state = read(sample)
            Log.i(TAG, "$sample: $state ${js("window.__od")}")
            if (state == "result") reached++
            if (sample == "1-electric.png") electricBill()
            js("document.getElementById('b-clear').click()")
            assertTrue("$sample 뒤 첫 화면", until(SHOWN.format("home"), 10))
        }
        assertEquals("① 결과 화면 도달", 5, reached)

        // ③ on the real page, served with the CSP: an outside fetch, <img> and WebSocket are refused by the policy itself
        js(PROBE)
        assertTrue(until("window.__probe", 10))
        val probe = JSONObject(js("window.__probe"))
        assertEquals("③ 밖으로 가는 fetch", "blocked", probe.getString("fetch"))
        assertEquals("③ 밖으로 가는 <img>", "blocked", probe.getString("img"))
        assertEquals("③ 밖으로 가는 WebSocket", "blocked", probe.getString("socket"))
        assertTrue("③-CSP 위반 보고 ${probe.getInt("violations")}건", probe.getInt("violations") >= 3)

        // ② every address the page asked for was ours
        val outside = seen.toList().filterNot { it.startsWith("$ORIGIN/") }
        Log.i(TAG, "shouldInterceptRequest: ${seen.size}건, 밖 ${outside.size}건")
        assertTrue("② 본 주소 ${seen.size}건", seen.size >= 10)
        assertEquals("② 우리 주소 밖", emptyList<String>(), outside)

        // the calendar file (일정 등록) is a blob in the page: it reaches the app as a file to hand over
        assertEquals("result", read("1-electric.png"))
        val ics = File(instrumentation.targetContext.cacheDir, "calendar/reminder.ics")
        tap("#b-ics")
        assertTrue("일정 파일", untilTrue(10) { ics.exists() && ics.readText().startsWith("BEGIN:VCALENDAR") })
        // back from the calendar app, the file (due date and amount) is gone at once, not at the next start. First wait for the
        // calendar to come to the front: checked too early, this screen is still resumed and no back would be sent
        assertTrue("캘린더 앱으로 넘어감", untilTrue(10) { "app.onsori/" !in resumed() })
        val home = untilTrue(15) {
            "app.onsori/" in resumed() || false.also { instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK); Thread.sleep(1500) }
        }
        assertTrue("앱으로 돌아옴 (앞 화면: ${resumed().trim()})", home)
        assertTrue("일정 파일 지움", untilTrue(5) { !ics.exists() })
    }

    @Test
    fun theShellRefusesEveryOtherAddress() {
        lateinit var client: WebViewClient
        scenario.onActivity { client = it.web.webViewClient }
        val asked = { url: String -> client.shouldInterceptRequest(web, request(url)) }
        assertEquals("우리 파일", 200, asked("$ORIGIN/index.html")?.statusCode)
        assertEquals("없는 파일", 404, asked("$ORIGIN/nothing.js")?.statusCode)
        for (url in listOf("https://example.com/x", "http://$HOST/index.html")) { // a WebSocket never comes here: the CSP above
            assertEquals("차단 $url", 403, asked(url)?.statusCode)
        }
        scenario.onActivity {
            assertFalse("우리 화면은 웹뷰 안에서", client.shouldOverrideUrlLoading(web, request("$ORIGIN/")))
            assertTrue("밖 주소는 열지 않음", client.shouldOverrideUrlLoading(web, request("https://example.com/")))
        }
    }

    @Test
    fun theAppHasNoNetwork() {
        // INTERNET is removed from the manifest: the OS refuses the socket itself (with it, a closed port would refuse instead)
        val e = runCatching { Socket().use { it.connect(InetSocketAddress("10.0.2.2", 9), 2000) } }.exceptionOrNull()
        assertTrue("소켓 거절: $e", e is SecurityException || "EACCES" in "$e" || "EPERM" in "$e")
    }

    @Test
    fun theScreenIsSecureAndBackStepsThroughThePage() {
        var flags = 0
        scenario.onActivity { flags = it.window.attributes.flags }
        assertTrue("FLAG_SECURE", flags and FLAG_SECURE != 0)
        assertTrue("FLAG_SECURE 화면은 캡처에 검게", middleOf(capture()).all { it == BLACK })
        assertFalse("FLAG_SECURE를 빼면 보인다(위 검사가 헛돌지 않음)", unsecured { middleOf(capture()) }.all { it == BLACK })
        assertEquals("result", read("4-job.png"))
        instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
        assertTrue("뒤로 가기 → 첫 화면", until(SHOWN.format("home"), 10))
        var finishing = true
        scenario.onActivity { finishing = it.isFinishing }
        assertFalse("앱은 닫히지 않음", finishing)
    }

    @Test
    fun theCameraOpensInThePage() {
        shell("pm grant ${instrumentation.targetContext.packageName} android.permission.CAMERA") // the system's own prompt is not driven here
        tap("#shoot")
        assertTrue("카메라 화면과 영상", until("${SHOWN.format("camera")} && document.querySelector('#camera video')?.readyState >= 2", 15))
    }

    @Test
    fun theAlbumOpensThePhotoPickerAgainAfterACancel() {
        repeat(2) { round ->
            tap("#pick")
            assertTrue("사진 고르기 화면 ${round + 1}번째", untilTrue(10) { "photopicker" in resumed().lowercase() })
            // closed without a photo; the picker sometimes takes a second back (a panel of its own closes first)
            val home = untilTrue(15) {
                "app.onsori/" in resumed() || false.also { instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK); Thread.sleep(1500) }
            }
            assertTrue("앱으로 돌아옴 (앞 화면: ${resumed().trim()})", home)
            instrumentation.uiAutomation.waitForIdle(1000, 10_000) // a tap during the picker's closing transition goes nowhere
        }
    }

    @Test
    fun theCallButtonGoesToTheDialer() {
        assertEquals("result", read("1-electric.png"))
        tap("#b-call")
        assertTrue("전화 앱", untilTrue(10) { "dialer" in resumed().lowercase() })
    }

    @Test
    fun thePageHasAVoiceOnlyWhenThePhoneCanSpeakOffline() {
        if (js("'speechSynthesis' in window") == "true") { // a phone with a Korean voice of its own: the page reads aloud
            js("window.__voice = []; const u = new SpeechSynthesisUtterance('가상 견본입니다'); " +
                "u.onstart = u.onend = u.onerror = (e) => __voice.push(e.type); speechSynthesis.speak(u); true")
            assertTrue("음성의 끝 소식", until("window.__voice.includes('end') || window.__voice.includes('error')", 20))
            assertEquals("휴대폰 음성이 읽음", "[\"start\",\"end\"]", JSONObject("{\"v\":${js("JSON.stringify(window.__voice)")}}").getString("v"))
        } else { // none (this emulator: every Korean voice is not installed): the page says it cannot speak
            assertTrue("소리로 못 읽는다는 안내", js("document.getElementById('autoread-note').textContent").contains("소리로 읽어 드릴 수 없어요"))
        }
        Log.i(TAG, "이 기기의 음성: ${js("'speechSynthesis' in window")}")
    }

    @Test
    fun eachSentenceGoesToThePhoneAndItsEndComesBack() {
        val voiced = js("'speechSynthesis' in window") == "true"
        if (!voiced) { // the app gave this page no voice: put speech.js in all the same, to see the way there and back
            val speech = instrumentation.targetContext.assets.open("speech.js").bufferedReader().use { it.readText() }
            scenario.onActivity { androidx.webkit.WebViewCompat.addDocumentStartJavaScript(web, speech, setOf(ORIGIN)) }
            js("window.__first = true")
            scenario.onActivity { web.reload() }
            assertTrue(until("!window.__first && $READY", 30))
        }
        js("window.__voice = []; const u = new SpeechSynthesisUtterance('가상 견본입니다'); " +
            "u.onstart = u.onend = u.onerror = (e) => __voice.push(e.type); speechSynthesis.speak(u); window.__speaking = speechSynthesis.speaking; true")
        assertTrue("말하는 중", js("window.__speaking") == "true")
        assertTrue("휴대폰의 답", until("window.__voice.includes('end') || window.__voice.includes('error')", 20))
        val heard = JSONObject("{\"v\":${js("JSON.stringify(window.__voice)")}}").getString("v")
        assertEquals(if (voiced) """["start","end"]""" else """["error"]""", heard)
        assertEquals("다 읽은 뒤", "false", js("speechSynthesis.speaking"))
    }

    @Test
    fun theVoiceIsKoreanInstalledAndOffline() {
        fun voice(name: String, lang: String, network: Boolean, quality: Int, vararg features: String) =
            Voice(name, Locale.forLanguageTag(lang), quality, Voice.LATENCY_NORMAL, network, features.toSet())
        val local = voice("ko-local", "ko-KR", false, Voice.QUALITY_NORMAL)
        val voices = listOf(
            voice("ko-network", "ko-KR", true, Voice.QUALITY_VERY_HIGH), // the best one, but it sends the words away
            voice("ko-missing", "ko-KR", false, Voice.QUALITY_HIGH, TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED),
            voice("en-local", "en-US", false, Voice.QUALITY_VERY_HIGH),
            local,
        )
        assertEquals(local, Speech.offlineKorean(voices))
        assertEquals(null, Speech.offlineKorean(voices - local))
    }

    @Test
    fun theModelAnswerKeepsOnlyListedValues() {
        val asked = kotlinx.coroutines.runBlocking { Model.ask(JSONObject().put("prompt", "").put("props", JSONArray())) }
        Log.i(TAG, "이 기기의 모델: ${asked.optString("error", "answered")}")
        assertTrue("답 또는 오류 하나", asked.has("answer") != asked.has("error"))
        val props = JSONArray("""[{"name":"amount","type":"enum","values":["없음","A1","A12"]},
            {"name":"doc_type","type":"enum","values":["공과금 고지서","기타"]},{"name":"signals","type":"enums","values":["message_link","short_url"]}]""")
        val a = Model.parse("amount: A99\ndoc_type: 공과금 고지서\nsignals: short_url, made_up", props)
        assertFalse("없는 후보 번호는 버림", a.has("amount"))
        assertEquals("공과금 고지서", a.getString("doc_type"))
        assertEquals("""["short_url"]""", a.getJSONArray("signals").toString())
        assertEquals("A12", Model.parse("**amount**: A12", props).getString("amount"))
        assertEquals("A1", Model.parse("- amount: A1 (청구 금액)", props).getString("amount"))
        assertFalse("A13은 A1이 아님", Model.parse("amount: A13", props).has("amount"))
        assertFalse("질문의 꼴을 따라 쓴 줄은 고른 것이 아님",
            Model.parse("signals: 여럿이면 쉼표로, 없으면 비움: message_link, short_url", props).has("signals"))
    }

    @Test
    fun thePageFollowsThePhonesDarkMode() {
        try {
            shell("cmd uimode night yes")
            scenario.recreate() // the app keeps running through a switch (uiMode); a new window takes the phone's look
            scenario.onActivity { web = it.web }
            assertTrue(until(READY, 30))
            assertEquals("어두운 화면", "true", js("matchMedia('(prefers-color-scheme: dark)').matches"))
        } finally {
            shell("cmd uimode night no")
        }
    }

    @Test
    fun theResultStaysWhenTheFontSizeChanges() {
        assertEquals("result", read("1-electric.png"))
        var before: Any? = null
        scenario.onActivity { before = it }
        try {
            shell("settings put system font_scale 1.3")
            Thread.sleep(2000)
            var after: Any? = null
            scenario.onActivity { after = it }
            assertTrue("같은 화면", before === after)
            assertEquals("결과가 그대로", "true", js(SHOWN.format("result")))
        } finally {
            shell("settings put system font_scale 1.0")
        }
    }

    @Test
    fun thePagePrintsNothingToTheSystemLog() {
        js("console.log('onsori-console-marker'); true")
        Thread.sleep(500)
        assertFalse("로그에 페이지 출력 없음", "onsori-console-marker" in String(shell("logcat -d")))
    }

    // ④ the electricity bill: amount, deadline and the 고객센터 number (not the 고객번호 next to it), each vouched
    private fun electricBill() {
        val e = JSONObject(js(ELECTRIC))
        Log.i(TAG, "전기요금: $e")
        assertTrue("④ 금액 58,320원 원문과 일치", e.getBoolean("amount"))
        assertTrue("④ 기한 2027년 3월 10일 원문과 일치", e.getBoolean("due"))
        assertTrue("④ 문의 전화 1600-0000", e.getBoolean("phone"))
        shot("2-electric-result")
    }

    /** Taps a sample on the first screen and waits for the result or the error screen. */
    private fun read(sample: String): String {
        tap("[data-sample=\"$sample\"]")
        if (!until("${SHOWN.format("result")} || ${SHOWN.format("loading-error")}", 60)) return "timeout"
        return if (js(SHOWN.format("result")) == "true") "result" else "error"
    }

    @Test
    fun webViewDebuggingIsOffEvenInTheDebugBuild() {
        // a debug build opens chrome://inspect by default: its socket would be listed here as @webview_devtools_remote_<pid>
        // an emulator image with ro.debuggable=1 (userdebug) keeps WebView debugging on whatever the app asks, so only a user build can tell
        assumeTrue("userdebug 이미지는 WebView 디버깅이 늘 켜짐", String(shell("getprop ro.debuggable")).trim() == "0")
        val sockets = String(shell("cat /proc/net/unix"))
        assertTrue("/proc/net/unix 읽힘", sockets.lines().size > 5)
        assertFalse("WebView 원격 디버깅 소켓 없음", "webview_devtools_remote_${android.os.Process.myPid()}" in sockets)
    }

    // A finger on the screen, not a script's click(): the page's history steps and the download need a real tap
    // (WebView skips history entries made without one when it goes back).
    private fun tap(selector: String) {
        val at = JSONObject(js("(() => { const e = document.querySelector('$selector'); e.scrollIntoView({ block: 'center' }); " +
            "const r = e.getBoundingClientRect(); return { x: (r.left + r.width / 2) * devicePixelRatio, y: (r.top + r.height / 2) * devicePixelRatio }; })()"))
        val web = IntArray(2)
        scenario.onActivity { it.web.getLocationOnScreen(web) }
        shell("input tap ${web[0] + at.getDouble("x").toInt()} ${web[1] + at.getDouble("y").toInt()}")
    }

    private fun js(script: String): String {
        val result = CompletableFuture<String>()
        instrumentation.runOnMainSync { web.evaluateJavascript(script) { result.complete(it) } }
        return result.get(20, TimeUnit.SECONDS)
    }

    private fun until(condition: String, seconds: Long) = untilTrue(seconds) { js("Boolean($condition)") == "true" }

    private fun untilTrue(seconds: Long, check: () -> Boolean): Boolean {
        val end = System.currentTimeMillis() + seconds * 1000
        while (System.currentTimeMillis() < end) {
            if (check()) return true
            Thread.sleep(300)
        }
        return false
    }

    private fun shell(command: String): ByteArray =
        android.os.ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command)).use { it.readBytes() }

    /** The activity in front, as the system sees it ("package/.Activity"). */
    private fun resumed() = String(shell("dumpsys activity activities")).lineSequence().firstOrNull { "ResumedActivity" in it }.orEmpty()

    private fun capture(): Bitmap = shell("screencap -p").let { BitmapFactory.decodeByteArray(it, 0, it.size) }

    /** Pixels from the middle of the page (the status and navigation bars are the system's, never secure). */
    private fun middleOf(screen: Bitmap) = (2..8).flatMap { i -> (3..7).map { j -> screen.getPixel(screen.width * i / 10, screen.height * j / 10) } }

    /** FLAG_SECURE is lifted for the moment of a capture only: with it the page is black on screen captures. */
    private fun <T> unsecured(take: () -> T): T {
        scenario.onActivity { it.window.clearFlags(FLAG_SECURE) }
        Thread.sleep(800)
        return take().also { scenario.onActivity { it.window.addFlags(FLAG_SECURE) } }
    }

    private fun shot(name: String) = unsecured { shell("screencap -p /data/local/tmp/onsori-$name.png") }

    private fun request(url: String) = object : WebResourceRequest {
        override fun getUrl(): Uri = Uri.parse(url)
        override fun isForMainFrame() = false
        override fun isRedirect() = false
        override fun hasGesture() = false
        override fun getMethod() = "GET"
        override fun getRequestHeaders() = emptyMap<String, String>()
    }

    companion object {
        const val TAG = "onsori-test"
        const val BLACK = -0x1000000
        const val SHOWN = "!document.getElementById('%s').hidden"
        const val READY = "document.getElementById('pick') && !document.getElementById('pick').disabled"
        const val ELECTRIC = """(() => {
            const t = (id) => (document.getElementById(id)?.innerText || '').replace(/\s+/g, ' ');
            return {
              amount: t('tile-amount').includes('58,320원') && t('tile-amount').includes('원문과 일치'),
              due: t('tile-due').includes('2027년 3월 10일') && t('tile-due').includes('원문과 일치'),
              phone: document.getElementById('b-call').getAttribute('href') === 'tel:16000000' && t('row-phone').includes('원문에서 확인'),
            };
          })()"""
        const val PROBE = """window.__probe = null; (async () => {
            const violations = [];
            document.addEventListener('securitypolicyviolation', () => violations.push(1));
            const fetchTry = await fetch('https://example.com/x', { mode: 'no-cors', cache: 'no-store' }).then(() => 'LEAKED', () => 'blocked');
            const imgTry = await new Promise((done) => { const i = new Image(); i.onload = () => done('LEAKED'); i.onerror = () => done('blocked'); i.src = 'https://example.com/i.png'; });
            const socketTry = await new Promise((done) => {
              try { const w = new WebSocket('wss://example.com/s'); w.onopen = () => done('LEAKED'); w.onerror = () => done('blocked'); } catch { done('blocked'); }
            });
            await new Promise((r) => setTimeout(r, 300));
            window.__probe = { fetch: fetchTry, img: imgTry, socket: socketTry, violations: violations.length };
          })(); true"""
    }
}
