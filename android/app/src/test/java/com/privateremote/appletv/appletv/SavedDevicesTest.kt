package com.privateremote.appletv.appletv

import android.content.SharedPreferences
import dev.atvremote.protocol.discovery.AppleTvDevice
import dev.atvremote.protocol.discovery.DeviceKind
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

/** The phone's storage: it outlives every [SavedDevices] made from it, as it does a killed app. */
private class FakePreferences(val values: MutableMap<String, Any?> = mutableMapOf()) : SharedPreferences {
    override fun getAll() = values.toMutableMap()
    override fun getString(key: String, fallback: String?) = values[key] as String? ?: fallback
    override fun getStringSet(key: String, fallback: MutableSet<String>?) = fallback
    override fun getInt(key: String, fallback: Int) = values[key] as Int? ?: fallback
    override fun getLong(key: String, fallback: Long) = values[key] as Long? ?: fallback
    override fun getFloat(key: String, fallback: Float) = values[key] as Float? ?: fallback
    override fun getBoolean(key: String, fallback: Boolean) = values[key] as Boolean? ?: fallback
    override fun contains(key: String) = key in values
    override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) = Unit
    override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) = Unit
    override fun edit() = object : SharedPreferences.Editor {
        private val changes = mutableListOf<() -> Unit>()
        private fun change(block: () -> Unit) = apply { changes += block }
        override fun putString(key: String, value: String?) = change { values[key] = value }
        override fun putStringSet(key: String, value: MutableSet<String>?) = change { values[key] = value }
        override fun putInt(key: String, value: Int) = change { values[key] = value }
        override fun putLong(key: String, value: Long) = change { values[key] = value }
        override fun putFloat(key: String, value: Float) = change { values[key] = value }
        override fun putBoolean(key: String, value: Boolean) = change { values[key] = value }
        override fun remove(key: String) = change { values.remove(key) }
        override fun clear() = change { values.clear() }
        override fun commit(): Boolean { changes.forEach { it() }; return true }
        override fun apply() { commit() }
    }
}

class SavedDevicesTest {
    private val phone = FakePreferences()
    private fun saved() = SavedDevices(phone)
    private fun names() = saved().list().map { it.name }

    private val appleTv = AppleTvDevice("Living Room", "192.168.1.10", 49152, "AppleTV14,1", "MR-1", outputUid = "UID-1", airplayPort = 7000)
    private val roku = AppleTvDevice("Bedroom Roku", "192.168.1.11", 8060, "Roku Ultra", "roku:X1")
    private val cast = AppleTvDevice("Kitchen", "192.168.1.12", 8009, "Nest Audio", "cast:c1")
    private val homePod = AppleTvDevice("Office", "192.168.1.13", 49300, "AudioAccessory5,1", "HP-1", DeviceKind.HOMEPOD, "UID-2", 7001)
    private val airPlay = AppleTvDevice("Sonos", "192.168.1.14", 7000, "One", "AA:BB", DeviceKind.AIRPLAY, "UID-3", airPlay2 = false, hasScreen = true)
    private val fireTv = AppleTvDevice("Den", "192.168.1.15", 8080, "Fire TV", "firetv:cert:ab")
    private val googleTv = AppleTvDevice("Bravia", "192.168.1.16", 6466, "Sony", "googletv:00:11")
    private val all = listOf(appleTv, roku, cast, homePod, airPlay, fireTv, googleTv)

    @Test fun `every kind of device survives the app being killed`() {
        saved().startWith(null)
        all.forEach { assertTrue(saved().remember(it)) }
        assertEquals(all, saved().list())
        assertFalse(saved().remember(roku), "nothing changed")
        assertEquals(all, saved().list())
    }

    @Test fun `discovery updates a saved device and never adds it twice`() {
        saved().remember(appleTv)
        val moved = appleTv.copy(name = "Den TV", address = "192.168.1.99", port = 50000)
        assertEquals(moved to true, saved().found(moved))
        assertEquals(moved to false, saved().found(moved))
        assertEquals(listOf(moved), saved().list())
    }

    @Test fun `a device nobody chose is not saved`() {
        all.forEach { assertEquals(it to false, saved().found(it)) }
        assertEquals(emptyList<String>(), names())
    }

    @Test fun `a placeholder name does not replace the real one`() {
        saved().remember(roku)
        saved().remember(fireTv)
        // What a Roku with control turned off, and a Fire TV found by its certificate, are listed as.
        saved().found(AppleTvDevice("Roku", "192.168.1.50", 8060, "Roku TV", "roku:X1"))
        saved().found(AppleTvDevice("Fire TV", "192.168.1.51", 8080, "Fire TV", "firetv:cert:ab"))
        assertEquals(listOf(roku.copy(address = "192.168.1.50"), fireTv.copy(address = "192.168.1.51")), saved().list())
    }

    @Test fun `without an AirPlay record the saved AirPlay port stays`() {
        saved().remember(homePod)
        saved().found(homePod.copy(outputUid = null, airplayPort = 7000))
        assertEquals(listOf(homePod), saved().list())
    }

    @Test fun `the list of 1_7_0 comes back as discovery finds each device`() {
        // Apple TV, HomePod, Fire TV and Google TV have keys. Roku and Cast only have the mark of a connection.
        listOf("companion:MR-1", "airplay:MR-1", "airplay:AA:BB", "firetv:firetv:cert:ab").forEach { phone.values[it] = "encrypted" }
        phone.values["googletv:googletv:00:11"] = true
        listOf("routed:roku:X1", "routed:cast:c1", "routed:HP-1").forEach { phone.values[it] = false }
        val keys = phone.values.toMap()

        saved().startWith(appleTv)
        assertEquals(listOf("Living Room"), names(), "the last device was saved by name")
        assertTrue(saved().anyKnown())
        assertTrue(saved().anyKnown("roku:"))
        assertTrue(saved().anyKnown("firetv:"))

        all.reversed().forEach { saved().found(it) }
        saved().found(AppleTvDevice("Neighbour", "192.168.1.77", 8060, "Roku", "roku:other"))
        assertEquals(all.map { it.name }.toSet(), names().toSet())
        assertEquals(all.size, names().size)
        assertEquals(keys, phone.values.filterKeys { it != "saved_devices" }, "no key was touched")
    }

    @Test fun `the old record is only used once`() {
        saved().startWith(appleTv)
        saved().forget(appleTv.credentialKey)
        saved().startWith(appleTv)
        assertEquals(emptyList<String>(), names())
    }

    @Test fun `an Apple TV paired only for sound is not a remote`() {
        phone.values["airplay:MR-1"] = "encrypted"
        saved().found(appleTv)
        assertEquals(emptyList<String>(), names())
    }

    @Test fun `forgetting removes the device and all of its keys for good`() {
        all.forEach { saved().remember(it) }
        listOf("companion:", "airplay:", "routed:").forEach { phone.values[it + "MR-1"] = "x" }
        phone.values["firetv:firetv:cert:ab"] = "x"
        phone.values["googletv:googletv:00:11"] = true
        all.forEach { saved().forget(it.credentialKey) }
        assertEquals(setOf("saved_devices"), phone.values.keys)
        all.forEach { saved().found(it) }
        assertEquals(emptyList<String>(), names())
    }

    @Test fun `losing its key keeps the device`() {
        phone.values["companion:MR-1"] = "x"
        saved().remember(appleTv)
        phone.values.remove("companion:MR-1")
        assertEquals(listOf("Living Room"), names())
        assertEquals(false, saved().found(appleTv).second)
    }

    @Test fun `a HomePod seen under its other ID stays one device`() {
        phone.values["routed:HP-1"] = false
        phone.values["routed:HP-airplay"] = false
        phone.values["airplay:HP-airplay"] = "key"
        saved().remember(homePod)
        // Its Companion record was missed, so the AirPlay one stands in for it.
        val (found, _) = saved().found(homePod.copy(address = "192.168.1.88", identifier = "HP-airplay"))
        assertEquals("HP-1", found.credentialKey)
        assertEquals(listOf("192.168.1.88"), saved().list().map { it.address })
        assertEquals("key", phone.values["airplay:HP-1"], "its key moves along")

        saved().forget("HP-1")
        saved().found(homePod.copy(identifier = "HP-airplay"))
        assertEquals(emptyList<String>(), names())
    }

    @Test fun `an Apple TV seen only over AirPlay is neither added nor replaced`() {
        phone.values["routed:TV-airplay"] = false
        saved().remember(appleTv)
        val receiver = AppleTvDevice("Living Room", "192.168.1.10", 7000, "AppleTV14,1", "TV-airplay", DeviceKind.AIRPLAY, "UID-1")
        assertEquals(receiver to false, saved().found(receiver))
        assertEquals(listOf(appleTv), saved().list())
    }

    @Test fun `a device without an ID keeps its first address as one`() {
        val plain = AppleTvDevice("Old speaker", "192.168.1.20", 7000, "Speaker", null, DeviceKind.AIRPLAY, "UID-9")
        phone.values["airplay:192.168.1.20"] = "key"
        saved().remember(plain)
        saved().found(plain.copy(address = "192.168.1.21"))
        val device = saved().list().single()
        assertEquals("192.168.1.21", device.address)
        assertEquals("192.168.1.20", device.credentialKey, "its key is stored under this")
    }

    @Test fun `a damaged entry does not lose the others`() {
        saved().remember(roku)
        phone.values["saved_devices"] = (phone.values["saved_devices"] as String).replaceFirst("[", "[{\"id\":\"broken\"},")
        assertEquals(listOf(roku), saved().list())
        assertNull(saved().find("broken"))
    }
}
