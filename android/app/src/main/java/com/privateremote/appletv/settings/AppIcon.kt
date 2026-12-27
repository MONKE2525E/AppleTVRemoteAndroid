package com.privateremote.appletv.settings

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager

/** The launcher icon: the one of the manifest's launcher entries that is on. */
object AppIcon {
    private const val DEFAULT = "blue"
    private val entries = mapOf(
        DEFAULT to "MainActivity",
        "violet" to "IconViolet",
        "rose" to "IconRose",
        "ember" to "IconEmber",
        "teal" to "IconTeal",
    )

    /**
     * Turns on the icon chosen in settings. Android closes the screen that the old icon opened,
     * so this waits until the app is out of sight.
     */
    fun apply(context: Context) {
        val stored = context.getSharedPreferences(AppSettingsModule.PREFERENCES, Context.MODE_PRIVATE).getString("appIcon", null)
        val chosen = stored?.takeIf { it in entries } ?: DEFAULT
        // The new one goes on first, so the launcher never sees the app without an entry.
        for (name in listOf(chosen) + (entries.keys - chosen)) {
            // The class keeps the plain namespace when the application ID has a suffix.
            val entry = ComponentName(context.packageName, "com.privateremote.appletv.${entries.getValue(name)}")
            val on = when (context.packageManager.getComponentEnabledSetting(entry)) {
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
                PackageManager.COMPONENT_ENABLED_STATE_DISABLED -> false
                else -> name == DEFAULT
            }
            if (on == (name == chosen)) continue
            context.packageManager.setComponentEnabledSetting(
                entry,
                if (on) PackageManager.COMPONENT_ENABLED_STATE_DISABLED else PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                PackageManager.DONT_KILL_APP,
            )
        }
    }
}
