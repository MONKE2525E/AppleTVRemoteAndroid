package com.privateremote.appletv.updates

import android.content.Context
import org.json.JSONObject

class UpdateStore(context: Context) {
    companion object { val lock = Any() }
    private val preferences = context.getSharedPreferences("app_updates", Context.MODE_PRIVATE)

    var notificationsEnabled: Boolean
        get() = preferences.getBoolean("notifications_enabled", true)
        set(value) { preferences.edit().putBoolean("notifications_enabled", value).apply() }

    fun beginDailyCheck(now: Long): Boolean = synchronized(lock) {
        val last = preferences.getLong("last_check", 0)
        if (!notificationsEnabled || (now >= last && now - last < 24 * 60 * 60 * 1000L)) false
        else preferences.edit().putLong("last_check", now).commit()
    }

    fun save(release: UpdateRelease?) {
        val json = release?.let {
            JSONObject().put("versionCode", it.versionCode).put("versionName", it.versionName)
                .put("apkUrl", it.apkUrl).put("sha256", it.sha256).put("size", it.size).toString()
        }
        preferences.edit().putString("release", json).apply()
    }

    fun release(repository: String): UpdateRelease? = try {
        preferences.getString("release", null)?.let { value ->
            val json = JSONObject(value)
            UpdateRelease(json.getLong("versionCode"), json.getString("versionName"), json.getString("apkUrl"), json.getString("sha256"), json.getLong("size")).validate(repository)
        }
    } catch (_: Exception) { null }
}
