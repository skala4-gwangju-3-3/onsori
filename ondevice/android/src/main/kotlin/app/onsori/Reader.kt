package app.onsori

import android.graphics.BitmapFactory
import android.os.SystemClock
import android.util.Base64
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.Closeable

/**
 * read: photo -> lines, in the shape the Apple shell gives, so both phones run the same brain (pipeline.js).
 * payload: { image: base64 JPEG }. reply: { lines: [{ text, conf, c: [[x, y] x4] }], tableRows: [], ms },
 * corners in pixels from the top left, clockwise from the top-left one (ML Kit's order is Vision's order).
 * There is no table reader on Android: the brain straightens the lines by their corners and groups rows itself (deskew).
 */
class Reader : Closeable {
    private val recognizer = TextRecognition.getClient(KoreanTextRecognizerOptions.Builder().build())

    /** Blocks until ML Kit is done: call it off the main thread. */
    fun read(payload: JSONObject): JSONObject {
        val t0 = SystemClock.elapsedRealtime()
        val bytes = Base64.decode(payload.getString("image"), Base64.DEFAULT)
        val photo = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: throw IllegalArgumentException("not an image")
        val text = Tasks.await(recognizer.process(InputImage.fromBitmap(photo, 0)))
        val lines = JSONArray()
        for (line in text.textBlocks.flatMap { it.lines }) {
            val corners = line.cornerPoints ?: continue
            lines.put(JSONObject()
                .put("text", line.text)
                .put("conf", line.confidence.toDouble())
                .put("c", JSONArray(corners.map { JSONArray(listOf(it.x, it.y)) })))
        }
        return JSONObject().put("lines", lines).put("tableRows", JSONArray()).put("ms", SystemClock.elapsedRealtime() - t0)
    }

    override fun close() = recognizer.close()
}
