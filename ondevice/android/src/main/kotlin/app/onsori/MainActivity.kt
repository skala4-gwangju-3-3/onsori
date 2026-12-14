// The Galaxy shell. It serves the bundled web files at https://appassets.androidplatform.net/, injects bridge.js before
// the page, answers the bridge's read/llm calls, and keeps every request inside the app. Nothing of the paper is logged.
package app.onsori

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.AssetManager
import android.net.Uri
import android.os.Bundle
import android.view.WindowManager.LayoutParams.FLAG_SECURE
import android.webkit.ConsoleMessage
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException

/** The app's own address: pages, scripts and calls to the native side are served and accepted only from here. */
const val HOST = "appassets.androidplatform.net"
const val ORIGIN = "https://$HOST"

class MainActivity : ComponentActivity() {
    lateinit var web: WebView
        private set
    private val reader = Reader()
    private lateinit var speech: Speech
    private var voice: ((String) -> Unit)? = null // where the voice's start, end and error go: the page that last spoke
    private val loader by lazy { WebViewAssetLoader.Builder().addPathHandler("/", WebFiles(assets)).build() }
    private var chosen: ValueCallback<Array<Uri>>? = null // the page's file input, waiting for the photo picker
    private var camera: PermissionRequest? = null // the page's camera request, waiting for the app's permission
    private var handedOver = false // a calendar file is with another app until this screen is back in front

    private val picker = registerForActivityResult(PickVisualMedia()) { uri ->
        chosen?.onReceiveValue(uri?.let { arrayOf(it) })
        chosen = null
    }
    private val cameraPermission = registerForActivityResult(RequestPermission()) { granted ->
        camera?.let { if (granted) it.grant(it.resources) else it.deny() }
        camera = null
    }
    // Android back steps back through the page's own history (app.js closes the camera, settings, a result on popstate).
    // why: always on and asked at the moment, since WebView does not report the page's pushState steps reliably
    private val back = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            if (web.canGoBack()) return web.goBack()
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
            isEnabled = true
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(FLAG_SECURE) // results never show in recent apps or screenshots
        calendarDir().deleteRecursively() // a calendar file handed over last time
        speech = Speech(this) { voice?.invoke(it) } // started now: the engine takes a moment before the first sentence
        enableEdgeToEdge()
        web = WebView(this)
        // why: debug APKs enable chrome://inspect by default, and the page shows the document text
        WebView.setWebContentsDebuggingEnabled(false)
        setContentView(FrameLayout(this).apply { addView(web) }.also(::keepClearOfSystemBars))
        onBackPressedDispatcher.addCallback(this, back)
        start()
    }

    override fun onResume() {
        super.onResume()
        // why: the file holds the due date and amount; once the calendar app is done it should not wait for the next start
        if (handedOver) calendarDir().deleteRecursively().also { handedOver = false }
    }

    override fun onDestroy() {
        reader.close()
        speech.close()
        web.destroy()
        super.onDestroy()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun start() {
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true // the reader's settings: text size, theme, speech
            allowFileAccess = false
            mediaPlaybackRequiresUserGesture = false // the camera preview starts after the permission answer, not on the tap
        }
        web.webViewClient = Client()
        web.webChromeClient = Chrome()
        web.setDownloadListener { url, _, _, _, _ -> if (url.startsWith("blob:$ORIGIN/")) readCalendar(url) }
        // fail closed: without the bridge the page would have no way to read, so it is not opened at all
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            val note = "<meta charset=utf-8><h1>휴대폰의 Android System WebView가 오래됐어요. Play 스토어에서 업데이트한 뒤 다시 열어 주세요.</h1>"
            return web.loadDataWithBaseURL(null, note, "text/html", "utf-8", null)
        }
        val bridge = assets.open("web/_od/bridge.js").bufferedReader().use { it.readText() }
        WebViewCompat.addDocumentStartJavaScript(web, bridge, setOf(ORIGIN))
        WebViewCompat.addWebMessageListener(web, "OnsoriNative", setOf(ORIGIN)) { _, message, _, isMainFrame, reply ->
            val call = message.data?.let { runCatching { JSONObject(it) }.getOrNull() }
            if (isMainFrame && call != null) answer(call) { reply.postMessage(it) }
        }
        // why: the page decides once, as it loads, whether it has a voice ('speechSynthesis' in window). It is given one
        // only when the phone has a Korean voice that needs no network; else it tells the reader it cannot speak.
        speech.whenReady { voiced ->
            if (voiced) WebViewCompat.addDocumentStartJavaScript(web, assets.open("speech.js").bufferedReader().use { it.readText() }, setOf(ORIGIN))
            web.loadUrl("$ORIGIN/")
        }
    }

    /**
     * One call from the page. bridge.js: { id, name: read|llm, payload } -> { id, result } or { id, error }, the error a
     * kind, never the paper's text. speech.js (speak, hush) and readCalendar (calendar) are not answered.
     */
    private fun answer(call: JSONObject, reply: (String) -> Unit) {
        val payload = call.optJSONObject("payload") ?: JSONObject()
        when (call.optString("name")) {
            "calendar" -> return share(payload.optString("text"))
            "hush" -> return speech.hush()
            "speak" -> {
                voice = reply
                return speech.speak(payload.optString("id"), payload.optString("text"), payload.optDouble("rate", 1.0))
            }
        }
        lifecycleScope.launch {
            val out = JSONObject().put("id", call.opt("id"))
            runCatching {
                withContext(Dispatchers.IO) { // reading waits on ML Kit
                    when (call.optString("name")) {
                        "read" -> reader.read(payload)
                        "llm" -> Model.ask(payload)
                        else -> throw IllegalArgumentException()
                    }
                }
            }.onSuccess { out.put("result", it) }.onFailure {
                if (it is CancellationException) throw it // the screen is gone: nobody to answer
                out.put("error", "failed")
            }
            reply(out.toString())
        }
    }

    // The calendar file is a blob made by the page (app.js 일정 등록): read there, then handed to a calendar app from here.
    private fun readCalendar(blob: String) {
        val js = "fetch(${JSONObject.quote(blob)}).then((r) => r.text())" +
            ".then((text) => OnsoriNative.postMessage(JSON.stringify({ name: 'calendar', payload: { text } })))"
        web.evaluateJavascript(js, null)
    }

    private fun share(text: String) {
        if (!text.startsWith("BEGIN:VCALENDAR")) return
        val file = File(calendarDir().apply { deleteRecursively(); mkdirs() }, "reminder.ics").apply { writeText(text) }
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        handedOver = true
        val open = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "text/calendar").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        try {
            startActivity(open)
        } catch (e: ActivityNotFoundException) { // no calendar app opens .ics files: let the reader choose where it goes
            val send = Intent(Intent.ACTION_SEND).setType("text/calendar").putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            startActivity(Intent.createChooser(send, null))
        }
    }

    private fun calendarDir() = File(cacheDir, "calendar")

    private fun keepClearOfSystemBars(view: FrameLayout) = ViewCompat.setOnApplyWindowInsetsListener(view) { v, insets ->
        val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
        WindowInsetsCompat.CONSUMED
    }

    private inner class Client : WebViewClient() {
        // Our files, or an empty 403: nothing the page asks for goes past this point.
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
            loader.shouldInterceptRequest(request.url) ?: WebFiles.empty(403, "Forbidden")

        // Only our pages open inside; tel: goes to the phone's dialer; everything else is refused.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            if (url.scheme == "https" && url.host == HOST) return false
            if (url.scheme == "tel") runCatching { startActivity(Intent(Intent.ACTION_DIAL, url)) }
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        // nothing the page prints reaches the system log (logcat), whatever a later version of it prints
        override fun onConsoleMessage(message: ConsoleMessage) = true

        // ponytail: a capture input (사진 찍기 when the in-page camera is refused) opens the photo picker too. The system
        // camera intent throws while CAMERA is declared but denied, which is exactly when the page falls back to it.
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            chosen?.onReceiveValue(null)
            chosen = callback
            picker.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly))
            return true
        }

        // The camera for our page only; the page never asks for the microphone.
        override fun onPermissionRequest(request: PermissionRequest) {
            val ours = request.origin.scheme == "https" && request.origin.host == HOST &&
                request.resources.toList() == listOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
            when {
                !ours -> request.deny()
                ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED ->
                    request.grant(request.resources)
                else -> {
                    camera?.deny()
                    camera = request
                    cameraPermission.launch(Manifest.permission.CAMERA)
                }
            }
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (camera == request) camera = null
        }
    }
}

/** Serves assets/web/ with the headers vercel.json gives the site: the page runs under the same CSP as on the web. */
class WebFiles(private val assets: AssetManager) : WebViewAssetLoader.PathHandler {
    override fun handle(path: String): WebResourceResponse {
        val name = path.ifEmpty { "index.html" }
        val type = TYPES[name.substringAfterLast('.')] ?: "application/octet-stream"
        return try {
            WebResourceResponse(type, "utf-8", 200, "OK", HEADERS, assets.open("web/$name"))
        } catch (e: IOException) {
            empty(404, "Not Found")
        }
    }

    companion object {
        // why connect-src also has blob: here: the calendar file is read from the page's own in-memory blob (readCalendar);
        // a blob: address is made by the page itself and goes nowhere. Otherwise the same policy as vercel.json.
        val HEADERS = mapOf(
            "Content-Security-Policy" to "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; " +
                "connect-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            "X-Content-Type-Options" to "nosniff",
            "Referrer-Policy" to "no-referrer",
            "Permissions-Policy" to "camera=(self), microphone=(), geolocation=()",
            "Cache-Control" to "no-store",
        )
        private val TYPES = mapOf("html" to "text/html", "js" to "text/javascript", "css" to "text/css", "json" to "application/json",
            "png" to "image/png", "jpg" to "image/jpeg", "svg" to "image/svg+xml")

        fun empty(status: Int, reason: String) = WebResourceResponse("text/plain", "utf-8", status, reason, HEADERS, ByteArrayInputStream(ByteArray(0)))
    }
}
