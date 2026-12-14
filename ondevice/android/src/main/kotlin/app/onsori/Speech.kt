package app.onsori

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import org.json.JSONObject
import java.io.Closeable

/**
 * The page's voice on Android (speech.js): each sentence goes to the phone's TextToSpeech, and its start, end or error
 * comes back as { voice: id, event } through [tell]. The words are the paper's, so only a Korean voice that is on the
 * phone and needs no network speaks. Without one the page is given no voice at all (see [whenReady]) and says so
 * itself, as it does in a browser without one: the results go to the screen and the screen reader.
 */
class Speech(context: Context, private val tell: (String) -> Unit) : UtteranceProgressListener(), Closeable {
    private val main = Handler(Looper.getMainLooper())
    private var ready: Boolean? = null // null until the engine has answered
    private val waiting = mutableListOf<(Boolean) -> Unit>()
    private val tts: TextToSpeech = TextToSpeech(context) { status -> settle(status == TextToSpeech.SUCCESS && useOfflineKorean()) }

    init {
        tts.setOnUtteranceProgressListener(this)
        main.postDelayed({ settle(false) }, 3000) // an engine that never answers: the app opens without a voice
    }

    /** then(true) when a voice is ready, then(false) when there is none: at once if that is known already. */
    fun whenReady(then: (Boolean) -> Unit) {
        val known = ready
        if (known == null) waiting += then else then(known)
    }

    private fun settle(voiced: Boolean) {
        if (ready != null) return
        ready = voiced
        waiting.forEach { it(voiced) }
        waiting.clear()
    }

    private fun useOfflineKorean(): Boolean = offlineKorean(tts.voices.orEmpty())?.let { tts.setVoice(it) == TextToSpeech.SUCCESS } ?: false

    fun speak(id: String, text: String, rate: Double) {
        if (ready != true) return event(id, "error")
        tts.setSpeechRate(rate.toFloat())
        if (tts.speak(text, TextToSpeech.QUEUE_ADD, null, id) != TextToSpeech.SUCCESS) event(id, "error")
    }

    fun hush() {
        tts.stop()
    }

    override fun onStart(id: String) = event(id, "start")

    override fun onDone(id: String) = event(id, "end")

    @Suppress("OVERRIDE_DEPRECATION") // onError(id, code) calls this one
    override fun onError(id: String) = event(id, "error")

    private fun event(id: String, kind: String) {
        main.post { tell(JSONObject().put("voice", id).put("event", kind).toString()) }
    }

    override fun close() {
        main.removeCallbacksAndMessages(null)
        tts.shutdown()
    }

    companion object {
        // why: an engine's network voice would send the paper's words away, and a voice not installed yet stays silent
        fun offlineKorean(voices: Collection<Voice>): Voice? = voices
            .filter { it.locale.language == "ko" && !it.isNetworkConnectionRequired && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features }
            .maxByOrNull { it.quality }
    }
}
