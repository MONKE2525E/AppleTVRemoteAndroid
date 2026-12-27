package com.privateremote.appletv.appletv

import android.content.Context
import dev.atvremote.protocol.discovery.AppleTvDevice
import dev.atvremote.protocol.discovery.DeviceKind
import dev.atvremote.protocol.googletv.GoogleTvIdentity
import dev.atvremote.protocol.hap.Credentials

/**
 * Persists pairing credentials, the saved devices and the last-selected device identity in
 * app-private SharedPreferences (`android:allowBackup="false"` at the
 * manifest level already excludes this file from Android auto-backup).
 * Values are opaque [AppleTvSecureStore] blobs — never plaintext.
 *
 * The last-device record is what lets [AppleTVService] restore a reconnect
 * intent after process death, independent of whether React Native is alive.
 * Disconnecting clears it; the device itself stays in [saved].
 */
class CredentialStore(context: Context) {

    private val prefs = context.applicationContext
        .getSharedPreferences("appletv_secure", Context.MODE_PRIVATE)

    /** Every device the user has, which outlives both its keys and the connection. */
    internal val saved = SavedDevices(prefs).also { it.startWith(loadLastDevice()) }

    // ------------------------------------------------------- Companion Link

    fun saveCompanion(deviceKey: String, credentials: Credentials) {
        prefs.edit()
            .putString(companionKey(deviceKey), AppleTvSecureStore.encrypt(credentials.serialize()))
            .apply()
    }

    fun loadCompanion(deviceKey: String): Credentials? =
        prefs.getString(companionKey(deviceKey), null)
            ?.let(AppleTvSecureStore::decrypt)
            ?.let { runCatching { Credentials.parse(it) }.getOrNull() }

    fun forgetCompanion(deviceKey: String) {
        prefs.edit().remove(companionKey(deviceKey)).apply()
    }

    // ------------------------------------------------- AirPlay (MRP tunnel)

    fun saveAirPlay(deviceKey: String, credentials: Credentials) {
        prefs.edit()
            .putString(airplayKey(deviceKey), AppleTvSecureStore.encrypt(credentials.serialize()))
            .apply()
    }

    fun loadAirPlay(deviceKey: String): Credentials? =
        prefs.getString(airplayKey(deviceKey), null)
            ?.let(AppleTvSecureStore::decrypt)
            ?.let { runCatching { Credentials.parse(it) }.getOrNull() }

    /** Presence only, so listing devices does not decrypt anything. */
    fun hasCredentials(device: AppleTvDevice): Boolean = when {
        // Neither asks who is controlling it.
        device.isRoku || device.kind == DeviceKind.CAST -> true
        device.isGoogleTv -> prefs.contains("googletv:${device.credentialKey}")
        device.isFireTv -> prefs.contains("firetv:${device.credentialKey}")
        device.kind == DeviceKind.HOMEPOD || device.kind == DeviceKind.AIRPLAY -> isAirPlayPaired(device.credentialKey)
        else -> prefs.contains(companionKey(device.credentialKey))
    }

    fun isAirPlayPaired(deviceKey: String): Boolean = prefs.contains(airplayKey(deviceKey))

    fun forgetAirPlay(deviceKey: String) {
        prefs.edit().remove(airplayKey(deviceKey)).apply()
    }

    fun loadFireTvAlias(id: String): String? {
        prefs.getString("firetv-alias:$id", null)?.let { return it }
        val certificate = id.removePrefix("firetv:cert:").takeIf { it != id } ?: return null
        val existing = prefs.all.keys.asSequence().filter { it.startsWith("firetv:firetv:") }
            .map { it.removePrefix("firetv:") }.firstOrNull { loadFireTv(it)?.second == certificate }
        if (existing != null) saveFireTvAlias(id, existing)
        return existing
    }

    fun saveFireTvAlias(id: String, canonical: String) {
        prefs.edit().putString("firetv-alias:$id", canonical).apply()
    }

    fun saveFireTv(deviceKey: String, token: String, certificate: String) {
        saveFireTvAlias("firetv:cert:$certificate", deviceKey)
        prefs.edit().putString("firetv:$deviceKey", AppleTvSecureStore.encrypt(org.json.JSONObject().put("token", token).put("certificate", certificate).toString())).apply()
    }

    fun loadFireTv(deviceKey: String): Pair<String, String>? =
        prefs.getString("firetv:$deviceKey", null)?.let(AppleTvSecureStore::decrypt)?.let {
            runCatching { org.json.JSONObject(it).let { json -> Pair(json.getString("token"), json.getString("certificate")) } }.getOrNull()
        }

    /** One key for this phone, made on first use. Null before then, or when it can't be read any more. */
    fun loadGoogleTvIdentity(): GoogleTvIdentity? =
        prefs.getString(GOOGLE_TV_IDENTITY, null)?.let(AppleTvSecureStore::decrypt)?.let { runCatching { GoogleTvIdentity.parse(it) }.getOrNull() }

    fun saveGoogleTvIdentity(identity: GoogleTvIdentity) {
        prefs.edit().putString(GOOGLE_TV_IDENTITY, AppleTvSecureStore.encrypt(identity.serialize())).apply()
    }

    fun saveGoogleTvPaired(deviceKey: String) {
        prefs.edit().putBoolean("googletv:$deviceKey", true).apply()
    }

    fun forgetFireTv(deviceKey: String) {
        prefs.edit().remove("firetv:$deviceKey").apply()
    }

    /** Drops the key this device no longer accepts. The device itself stays saved. */
    fun forgetRejectedKey(device: AppleTvDevice) = when {
        device.isFireTv -> forgetFireTv(device.credentialKey)
        device.kind == DeviceKind.HOMEPOD || device.kind == DeviceKind.AIRPLAY -> forgetAirPlay(device.credentialKey)
        device.kind == DeviceKind.APPLE_TV -> forgetCompanion(device.credentialKey)
        // A Google TV refuses this phone the same way while it starts up, so that proves nothing.
        else -> Unit
    }

    /** The user's own choice: the device and its keys are gone for good. */
    fun forgetDevice(deviceKey: String) = saved.forget(deviceKey)

    /** Devices reached through a router, for which the same-subnet check does not apply. */
    fun isRouted(deviceKey: String): Boolean = prefs.getBoolean("routed:$deviceKey", false)

    fun setRouted(deviceKey: String, routed: Boolean) {
        prefs.edit().putBoolean("routed:$deviceKey", routed).apply()
    }

    // ------------------------------------------------- last-device identity

    /** Called on every successful connect; read back by the service after process death. */
    fun saveLastDevice(device: AppleTvDevice) {
        prefs.edit()
            .putString(LAST_ID, device.credentialKey)
            .putString(LAST_NAME, device.name)
            .putString(LAST_ADDRESS, device.address)
            .putInt(LAST_PORT, device.port)
            .putString(LAST_MODEL, device.model)
            .putString(LAST_IDENTIFIER, device.identifier)
            .putString(LAST_KIND, device.kind.wireValue)
            .putString(LAST_OUTPUT_UID, device.outputUid)
            .putInt(LAST_AIRPLAY_PORT, device.airplayPort)
            .putBoolean(LAST_HAS_SCREEN, device.hasScreen)
            .apply()
    }

    fun loadLastDevice(): AppleTvDevice? {
        val address = prefs.getString(LAST_ADDRESS, null) ?: return null
        val name = prefs.getString(LAST_NAME, null) ?: return null
        val port = prefs.getInt(LAST_PORT, -1)
        if (port < 0) return null
        return AppleTvDevice(
            name = name,
            address = address,
            port = port,
            model = prefs.getString(LAST_MODEL, null),
            identifier = prefs.getString(LAST_IDENTIFIER, null),
            // Releases before "fire_tv" saved Fire TV records as another kind.
            kind = dev.atvremote.protocol.discovery.DeviceKind.entries.firstOrNull {
                it.wireValue == prefs.getString(LAST_KIND, null) && prefs.getString(LAST_IDENTIFIER, null)?.startsWith("firetv:") != true
            }
                ?: dev.atvremote.protocol.discovery.classifyDevice(prefs.getString(LAST_MODEL, null), prefs.getString(LAST_IDENTIFIER, null)),
            outputUid = prefs.getString(LAST_OUTPUT_UID, null),
            airplayPort = prefs.getInt(LAST_AIRPLAY_PORT, 7000),
            hasScreen = prefs.getBoolean(LAST_HAS_SCREEN, false),
        )
    }

    fun clearLastDevice() {
        prefs.edit()
            .remove(LAST_ID).remove(LAST_NAME).remove(LAST_ADDRESS)
            .remove(LAST_PORT).remove(LAST_MODEL).remove(LAST_IDENTIFIER)
            .remove(LAST_KIND).remove(LAST_OUTPUT_UID).remove(LAST_AIRPLAY_PORT).remove(LAST_HAS_SCREEN)
            .apply()
    }

    private fun companionKey(deviceKey: String) = "companion:$deviceKey"
    private fun airplayKey(deviceKey: String) = "airplay:$deviceKey"

    private companion object {
        const val GOOGLE_TV_IDENTITY = "googletv_identity"
        const val LAST_KIND = "last_device_kind"
        const val LAST_OUTPUT_UID = "last_output_uid"
        const val LAST_HAS_SCREEN = "last_has_screen"
        const val LAST_AIRPLAY_PORT = "last_airplay_port"
        const val LAST_ID = "last_device_id"
        const val LAST_NAME = "last_device_name"
        const val LAST_ADDRESS = "last_device_address"
        const val LAST_PORT = "last_device_port"
        const val LAST_MODEL = "last_device_model"
        const val LAST_IDENTIFIER = "last_device_identifier"
    }
}
