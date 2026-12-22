package com.privateremote.appletv.settings

import android.content.Context
import android.app.NotificationManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.telephony.TelephonyManager
import java.util.Locale
import com.facebook.react.bridge.Arguments
import com.privateremote.appletv.BuildConfig
import com.privateremote.appletv.MainActivity
import com.privateremote.appletv.MiniRemoteActivity
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.privateremote.appletv.specs.NativeAppSettingsSpec

class AppSettingsModule(context: ReactApplicationContext) : NativeAppSettingsSpec(context) {
    private val prefs = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
    override fun getName() = NAME

    override fun getAppInfo(promise: Promise) {
        val context = reactApplicationContext
        val installed = context.packageManager.getPackageInfo(context.packageName, 0)
        promise.resolve(Arguments.createMap().apply {
            putDouble("firstInstallTime", installed.firstInstallTime.toDouble())
            putDouble("lastUpdateTime", installed.lastUpdateTime.toDouble())
            putString("version", BuildConfig.VERSION_NAME)
            putString("build", BuildConfig.VERSION_CODE.toString())
            putString("namespace", BuildConfig.APPLICATION_ID)
        })
    }

    /** Where the phone actually is: a Canadian SIM on an en-US phone should still mean the Canadian App Store. */
    override fun getCountryCodes(promise: Promise) {
        val telephony = reactApplicationContext.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
        val codes = listOfNotNull(
            runCatching { telephony?.networkCountryIso }.getOrNull(),
            runCatching { telephony?.simCountryIso }.getOrNull(),
            Locale.getDefault().country,
        ).map { it.trim().lowercase(Locale.ROOT) }.filter { it.length == 2 }.distinct()
        promise.resolve(Arguments.createArray().apply { codes.forEach { pushString(it) } })
    }

    override fun canInstallPackages(promise: Promise) {
        promise.resolve(Build.VERSION.SDK_INT < 26 || reactApplicationContext.packageManager.canRequestPackageInstalls())
    }

    override fun openInstallSettings() {
        val context = reactApplicationContext
        if (Build.VERSION.SDK_INT >= 26) {
            launch(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")))
        } else openAppSettings()
    }

    override fun openAppSettings() {
        launch(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${reactApplicationContext.packageName}")))
    }

    override fun openApp() {
        val sheet = reactApplicationContext.currentActivity as? MiniRemoteActivity
        launch(Intent(reactApplicationContext, MainActivity::class.java))
        sheet?.runOnUiThread { sheet.finish() }
    }

    override fun canPostLiveUpdates(promise: Promise) {
        promise.resolve(Build.VERSION.SDK_INT >= 36 && reactApplicationContext.getSystemService(NotificationManager::class.java).canPostPromotedNotifications())
    }

    override fun openLiveUpdateSettings() {
        val intent = Intent("android.settings.APP_NOTIFICATION_PROMOTION_SETTINGS")
            .putExtra(Settings.EXTRA_APP_PACKAGE, reactApplicationContext.packageName)
        if (Build.VERSION.SDK_INT >= 36) {
            try { launch(intent) }
            catch (_: android.content.ActivityNotFoundException) { openAppSettings() }
        } else openAppSettings()
    }

    override fun getPreference(key: String, promise: Promise) {
        promise.resolve(prefs.getString(key, null))
    }

    override fun setPreference(key: String, value: String) {
        prefs.edit().putString(key, value).apply()
    }

    override fun getWallpaperPalettes(promise: Promise) {
        if (Build.VERSION.SDK_INT < 31) return promise.resolve(null)
        val context = reactApplicationContext
        val shades = listOf(0, 10, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000)
        promise.resolve(Arguments.createMap().apply {
            for (palette in listOf("accent1", "accent2", "neutral1")) putMap(palette, Arguments.createMap().apply {
                for (shade in shades) {
                    // Resource names are stable public API: android.R.color.system_accent1_200 and so on.
                    val id = context.resources.getIdentifier("system_${palette}_$shade", "color", "android")
                    if (id != 0) putString(shade.toString(), "#%06x".format(context.getColor(id) and 0xffffff))
                }
            })
        })
    }

    override fun clearAnalyticsData(promise: Promise) {
        runCatching { AnalyticsData.clear(reactApplicationContext, prefs) }
            .onSuccess { promise.resolve(null) }
            .onFailure { promise.reject("ANALYTICS_CLEAR_FAILED", it) }
    }

    override fun setCrashCapture(enabled: Boolean) {
        CrashCapture.set(prefs, enabled)
    }

    override fun takePendingCrash(promise: Promise) {
        promise.resolve(CrashCapture.take(prefs))
    }

    companion object {
        const val PREFERENCES = "app_settings"
    }

    private fun launch(intent: Intent) {
        reactApplicationContext.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
