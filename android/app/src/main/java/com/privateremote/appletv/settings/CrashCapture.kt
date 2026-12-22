package com.privateremote.appletv.settings

import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/**
 * Stores an uncaught Java or Kotlin exception for JavaScript to send on the
 * next launch, so it passes through the same scrubber as every other report.
 * Nothing is installed until the person opts in.
 */
object CrashCapture {
    private const val KEY = "ph_pending_crash"
    private const val MAX_CAUSES = 5
    private const val MAX_FRAMES = 50

    @Volatile private var enabled = false
    private var installed = false

    @Synchronized
    fun set(prefs: SharedPreferences, value: Boolean) {
        enabled = value
        if (!value) {
            prefs.edit().remove(KEY).apply()
            return
        }
        if (installed) return
        installed = true
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            // Fatal JavaScript errors are rethrown natively and already reported.
            if (enabled && !error.javaClass.name.endsWith("JavascriptException")) {
                runCatching { prefs.edit().putString(KEY, encode(error).toString()).commit() }
            }
            previous?.uncaughtException(thread, error)
        }
    }

    fun take(prefs: SharedPreferences): String? {
        val stored = prefs.getString(KEY, null) ?: return null
        prefs.edit().remove(KEY).apply()
        return stored
    }

    private fun encode(error: Throwable) = JSONArray().apply {
        generateSequence(error) { it.cause }.take(MAX_CAUSES).forEach { cause ->
            val frames = JSONArray()
            // Outermost call first, the order PostHog expects.
            cause.stackTrace.take(MAX_FRAMES).asReversed().forEach { frame ->
                frames.put(
                    JSONObject()
                        .put("module", frame.className)
                        .put("function", frame.methodName)
                        .put("filename", frame.fileName)
                        .put("lineno", frame.lineNumber),
                )
            }
            put(
                JSONObject()
                    .put("type", cause.javaClass.name)
                    .put("value", cause.message.orEmpty())
                    .put("frames", frames),
            )
        }
    }
}
