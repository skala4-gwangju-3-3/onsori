package app.onsori

import android.os.SystemClock
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.prompt.Generation
import com.google.mlkit.genai.prompt.TextPart
import com.google.mlkit.genai.prompt.generateContentRequest
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

/**
 * llm: candidate ids from the on-device model (Gemini Nano through ML Kit GenAI). Text in, ids out; nothing leaves the phone.
 * payload: { instructions, prompt, props: [{ name, type: string|int|enum|enums, values?, desc?, optional? }] }.
 * reply: { answer, ms } or { error, ms }. An error is not fatal: the page reads with its rules alone. A phone without
 * the model (and the emulator) always takes that way. The model is never downloaded from here.
 */
object Model {
    suspend fun ask(q: JSONObject): JSONObject {
        val t0 = SystemClock.elapsedRealtime()
        val reply = try {
            pick(q)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            JSONObject().put("error", "failed") // the kind only: an error's message can quote the prompt, which is the paper's text
        }
        return reply.put("ms", SystemClock.elapsedRealtime() - t0)
    }

    private suspend fun pick(q: JSONObject): JSONObject {
        val model = Generation.getClient()
        try {
            if (model.checkStatus() != FeatureStatus.AVAILABLE) return JSONObject().put("error", "unavailable")
            val props = q.optJSONArray("props") ?: JSONArray()
            val response = model.generateContent(generateContentRequest(TextPart(question(q, props))) { temperature = 0f })
            val answer = parse(response.candidates.firstOrNull()?.text.orEmpty(), props)
            return if (answer.length() == 0) JSONObject().put("error", "unparsed") else JSONObject().put("answer", answer)
        } finally {
            model.close()
        }
    }

    // why: the Prompt API takes no schema that changes per photo (its structured output is experimental), so the answer's
    // form goes into the question, one "name: value" line per field, and parse() keeps only the listed values.
    fun question(q: JSONObject, props: JSONArray): String = buildString {
        appendLine(q.optString("instructions")).appendLine()
        appendLine(q.optString("prompt")).appendLine()
        appendLine("아래 항목마다 한 줄씩 \"이름: 값\" 꼴로만 답하세요. 값은 보기 중에서만 고릅니다.")
        for (p in props.objects()) {
            val values = p.optJSONArray("values")?.strings().orEmpty()
            val choices = when (p.optString("type")) {
                "enum" -> values.joinToString(" | ")
                "enums" -> "여럿이면 쉼표로, 없으면 비움: " + values.joinToString(", ")
                else -> "글에 있는 그대로, 없으면 null"
            }
            appendLine("${p.optString("name")}: $choices (${p.optString("desc")})")
        }
    }

    /** The model's lines -> { name: value } for the listed values only: an id that is not a candidate is dropped. */
    fun parse(text: String, props: JSONArray): JSONObject {
        val said = text.lines().mapNotNull { FIELD.find(it) }.associate { it.groupValues[1] to it.groupValues[2].trim() }
        val answer = JSONObject()
        for (p in props.objects()) {
            val name = p.optString("name")
            val raw = said[name]?.trimStart('`', '"', '\'', '*', ' ') ?: continue
            if (ECHO.any { it in raw }) continue // the form line of the question written back: no choice in it
            val values = p.optJSONArray("values")?.strings().orEmpty()
            when (p.optString("type")) {
                // a listed value the answer starts with, whole: "A13" is not read as "A1"
                "enum" -> values.filter { raw.startsWith(it) && raw.getOrNull(it.length)?.isLetterOrDigit() != true }
                    .maxByOrNull { it.length }?.let { answer.put(name, it) }
                "enums" -> answer.put(name, JSONArray(raw.split(SEPARATOR).filter { it in values }.distinct()))
                "int" -> raw.toIntOrNull()?.let { answer.put(name, it) }
                else -> raw.trimEnd('`', '"', '\'', '*', ' ').takeUnless { it.isEmpty() || it == "null" }?.let { answer.put(name, it) }
            }
        }
        return answer
    }

    private val FIELD = Regex("""([a-z_]+)\**\s*[:=]\s*(.*)""")
    private val ECHO = listOf(" | ", "여럿이면 쉼표로", "글에 있는 그대로")
    private val SEPARATOR = Regex("""[\s,`"'*\[\]]+""")
    private fun JSONArray.objects() = (0 until length()).mapNotNull { optJSONObject(it) }
    private fun JSONArray.strings() = (0 until length()).map { optString(it) }
}
