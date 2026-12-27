package com.privateremote.appletv.appletv

import android.content.SharedPreferences
import dev.atvremote.protocol.discovery.AppleTvDevice
import dev.atvremote.protocol.discovery.DeviceKind
import dev.atvremote.protocol.discovery.classifyDevice
import org.json.JSONArray
import org.json.JSONObject

/** What a Roku or Fire TV is called until it tells its own name. */
private val PLACEHOLDER_NAMES = setOf("Roku", "Fire TV")

private val APPLE_KINDS = setOf(DeviceKind.APPLE_TV, DeviceKind.HOMEPOD, DeviceKind.AIRPLAY)

/** The same hardware under another ID: Apple's Companion and AirPlay records each have their own. */
private fun sameHardware(a: AppleTvDevice, b: AppleTvDevice): Boolean =
    a.outputUid != null && a.outputUid == b.outputUid && a.kind in APPLE_KINDS && b.kind in APPLE_KINDS

/** Whether [found] is [saved], perhaps at a new address or under another ID. */
internal fun isSameDevice(saved: AppleTvDevice, found: AppleTvDevice): Boolean =
    saved.credentialKey == found.credentialKey || saved.kind == found.kind && sameHardware(saved, found)

/** [found] with what only [saved] knows. It keeps the saved ID, which its keys are stored under. */
private fun merge(saved: AppleTvDevice, found: AppleTvDevice): AppleTvDevice = found.copy(
    identifier = saved.credentialKey,
    name = if (found.name in PLACEHOLDER_NAMES) saved.name else found.name,
    model = if (found.model == null || found.name in PLACEHOLDER_NAMES) saved.model ?: found.model else found.model,
    outputUid = found.outputUid ?: saved.outputUid,
    // Without an AirPlay record the port is only the default.
    airplayPort = if (found.outputUid == null) saved.airplayPort else found.airplayPort,
)

/**
 * Every device that was ever connected or paired, until it is forgotten. It holds no keys, and losing
 * a key does not remove a device.
 *
 * It shares its preferences with [CredentialStore], because a device is also known by what is stored
 * under its ID there: a pairing, or the `routed:` flag every successful connection leaves behind.
 * Releases up to 1.7.0 saved only those, so [found] adds such a device once discovery gives it a name.
 */
internal class SavedDevices(private val prefs: SharedPreferences) {

    fun list(): List<AppleTvDevice> = synchronized(LOCK) { read() }

    fun find(id: String): AppleTvDevice? = list().firstOrNull { it.credentialKey == id }

    operator fun contains(id: String): Boolean = find(id) != null

    /** Starts the list with the one device older releases did save by name. */
    fun startWith(last: AppleTvDevice?) = synchronized(LOCK) {
        if (!prefs.contains(LIST)) write(listOfNotNull(last?.let { merge(it, it) }))
    }

    /** Whether discovery has anything to update or bring back. */
    fun anyKnown(prefix: String = ""): Boolean = synchronized(LOCK) {
        read().any { it.credentialKey.startsWith(prefix) } || prefs.all.keys.any { key -> MARKERS.any { key.startsWith(it + prefix) } }
    }

    /** Call when a device was connected or paired. True if the list changed. */
    fun remember(device: AppleTvDevice): Boolean = synchronized(LOCK) {
        val devices = read()
        val at = devices.indexOfFirst { it.credentialKey == device.credentialKey }
        update(devices, if (at < 0) devices + merge(device, device) else devices.replaced(at, merge(devices[at], device)))
    }

    /**
     * Call with what discovery finds. Updates a saved device, and adds one that is only known by its keys.
     * Returns it under its saved ID, and whether the list changed.
     */
    fun found(device: AppleTvDevice): Pair<AppleTvDevice, Boolean> = synchronized(LOCK) {
        val devices = read()
        val id = device.credentialKey
        var at = devices.indexOfFirst { it.credentialKey == id }
        if (at < 0) {
            at = devices.indexOfFirst { isSameDevice(it, device) }
            if (at >= 0) adopt(id, devices[at].credentialKey)
        }
        if (at >= 0) {
            val merged = merge(devices[at], device)
            return merged to update(devices, devices.replaced(at, merged))
        }
        // An Apple TV whose Companion record was missed this time looks like an AirPlay receiver.
        if (device.kind == DeviceKind.AIRPLAY && devices.any { sameHardware(it, device) }) return device to false
        if (!isKnown(device)) return device to false
        return device to update(devices, devices + merge(device, device))
    }

    /** Removes the device and everything stored under its ID, for good. */
    fun forget(id: String) {
        synchronized(LOCK) {
            val editor = prefs.edit().putString(LIST, encode(read().filterNot { it.credentialKey == id }))
            MARKERS.forEach { editor.remove(it + id) }
            // Written before returning: a killed app must not bring it back.
            editor.commit()
        }
    }

    /** An Apple TV that was only paired for sound has no remote to show, so an AirPlay key alone does not count. */
    private fun isKnown(device: AppleTvDevice): Boolean = MARKERS.any {
        prefs.contains(it + device.credentialKey) && !(it == AIRPLAY && device.kind == DeviceKind.APPLE_TV)
    }

    /** Moves what is stored under another ID of a saved device, so forgetting the device removes that too. */
    private fun adopt(from: String, to: String) {
        val editor = prefs.edit().remove(ROUTED + from)
        prefs.getString(AIRPLAY + from, null)?.let {
            if (!prefs.contains(AIRPLAY + to)) editor.putString(AIRPLAY + to, it)
            editor.remove(AIRPLAY + from)
        }
        editor.apply()
    }

    private fun List<AppleTvDevice>.replaced(at: Int, device: AppleTvDevice) = toMutableList().also { it[at] = device }

    private fun update(before: List<AppleTvDevice>, after: List<AppleTvDevice>): Boolean {
        // Compared as stored: groups and home theaters come and go, and are not saved.
        val text = encode(after)
        if (text == encode(before)) return false
        prefs.edit().putString(LIST, text).apply()
        return true
    }

    private fun write(devices: List<AppleTvDevice>) = prefs.edit().putString(LIST, encode(devices)).apply()

    private fun read(): List<AppleTvDevice> {
        val list = prefs.getString(LIST, null)?.let { runCatching { JSONArray(it) }.getOrNull() } ?: return emptyList()
        return (0 until list.length()).mapNotNull { runCatching { decode(list.getJSONObject(it)) }.getOrNull() }
    }

    private fun encode(devices: List<AppleTvDevice>): String = JSONArray().apply {
        devices.forEach { device ->
            put(JSONObject()
                .put("id", device.credentialKey)
                .put("name", device.name)
                .put("address", device.address)
                .put("port", device.port)
                .putOpt("model", device.model)
                .put("kind", device.kind.wireValue)
                .putOpt("outputUid", device.outputUid)
                .put("airplayPort", device.airplayPort)
                .put("hasScreen", device.hasScreen)
                .put("airPlay2", device.airPlay2))
        }
    }.toString()

    private fun decode(json: JSONObject): AppleTvDevice {
        fun text(key: String) = if (json.has(key)) json.getString(key) else null
        val id = json.getString("id")
        val model = text("model")
        return AppleTvDevice(
            name = json.getString("name"),
            address = json.getString("address"),
            port = json.getInt("port"),
            model = model,
            identifier = id,
            kind = DeviceKind.entries.firstOrNull { it.wireValue == text("kind") } ?: classifyDevice(model, id),
            outputUid = text("outputUid"),
            airplayPort = json.optInt("airplayPort", 7000),
            hasScreen = json.optBoolean("hasScreen"),
            airPlay2 = json.optBoolean("airPlay2", true),
        )
    }

    private companion object {
        const val LIST = "saved_devices"
        const val AIRPLAY = "airplay:"
        const val ROUTED = "routed:"
        val MARKERS = listOf("companion:", AIRPLAY, "firetv:", "googletv:", ROUTED)
        /** Process-wide, because each user of the preferences makes its own [CredentialStore]. */
        val LOCK = Any()
    }
}
