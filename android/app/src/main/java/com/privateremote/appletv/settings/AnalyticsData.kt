package com.privateremote.appletv.settings

import android.content.Context
import android.content.SharedPreferences
import java.io.File

/** Everything analytics has ever stored on the phone, including by older versions. */
object AnalyticsData {
    fun clear(context: Context, prefs: SharedPreferences) {
        // The JavaScript SDK's storage and pending crash records.
        val editor = prefs.edit()
        prefs.all.keys.filter { it.startsWith("ph_") }.forEach { editor.remove(it) }
        editor.commit()
        // The native SDK that older versions started: its ID and its queues.
        val dataDir = File(context.applicationInfo.dataDir)
        File(dataDir, "shared_prefs").list()
            ?.filter { it.startsWith("posthog-android-") }
            ?.forEach { context.deleteSharedPreferences(it.removeSuffix(".xml")) }
        val queues = listOf("posthog-disk-queue", "posthog-disk-replay-queue", "posthog-disk-logs-queue")
        (queues.map { File(context.cacheDir, it) } + File(dataDir, "app_app_posthog-disk-queue"))
            .forEach { it.deleteRecursively() }
    }
}
