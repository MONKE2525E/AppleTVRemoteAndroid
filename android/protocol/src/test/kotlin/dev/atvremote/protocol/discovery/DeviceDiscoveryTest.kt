package dev.atvremote.protocol.discovery

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class DeviceDiscoveryTest {
    @Test fun parsesCompanionAndHomePod() {
        val tv = deviceFromService("TV", "1.2.3.4", 1234, COMPANION_SERVICE_TYPE, mapOf("rpMd" to "AppleTV14,1", "rpMRtID" to "stable"))
        assertEquals(DeviceKind.APPLE_TV, tv.kind)
        assertEquals("stable", tv.credentialKey)
        val speaker = deviceFromService("Speaker", "1.2.3.5", 7000, "_airplay._tcp.", mapOf("model" to "AudioAccessory5,1", "deviceid" to "aa:bb"))
        assertEquals(DeviceKind.HOMEPOD, speaker.kind)
        assertEquals("aa:bb", speaker.credentialKey)
    }

    @Test fun classifiesOtherReceiversAndRoku() {
        val receiver = deviceFromService("Receiver", "1", 7000, "_airplay._tcp", mapOf("pi" to "receiver"))
        assertEquals(DeviceKind.AIRPLAY, receiver.kind)
        val cast = deviceFromService("Cast", "2", 8009, "_googlecast._tcp", mapOf("id" to "abc", "md" to "Chromecast"))
        assertEquals("cast:abc", cast.credentialKey)
        assertEquals(DeviceKind.CAST, cast.kind)
        assertEquals(DeviceKind.CAST, classifyDevice("Chromecast", "cast:abc"))
        assertEquals(DeviceKind.ROKU, classifyDevice(null, "roku:123"))
    }

    @Test fun tellsAirPlayTvsFromSpeakers() {
        fun receiver(features: String) = deviceFromService("X", "1", 7000, "_airplay._tcp", mapOf("deviceid" to "a", "features" to features))
        assertTrue(receiver("0x7F8AD0,0x38BCB46").hasScreen)
        assertFalse(receiver("0x445F8A00,0x1C340").hasScreen)
        assertFalse(receiver("garbage").hasScreen)
        val homePod = deviceFromService("X", "1", 7000, "_airplay._tcp", mapOf("model" to "AudioAccessory5,1", "features" to "0x4A7FCA00,0x3C356BD0"))
        assertFalse(homePod.hasScreen)
        assertTrue(homePod.airPlay2)
        assertTrue(receiver("0x445F8A00,0x1C340").airPlay2)
        assertFalse(receiver("0x5A7FFFF7,0xE").airPlay2)
        assertFalse(receiver("garbage").airPlay2)
    }

    @Test fun marksTheSpeakersOfAHomeTheater() {
        fun found(name: String, model: String, group: String?, set: String? = null) =
            deviceFromService(name, name, 7000, "_airplay._tcp", listOfNotNull("model" to model, "deviceid" to name, group?.let { "gid" to it }, set?.let { "tsid" to it }).toMap())
        val tv = found("TV", "AppleTV14,1", "g1")
        val left = found("Left", "AudioAccessory5,1", "g1", "s1")
        val stereo = found("Stereo", "AudioAccessory5,1", "g2", "s2")
        // Playing along with the TV for now, which leaves it reachable on its own.
        val guest = found("Guest", "AudioAccessory5,1", "g1")
        val all = withHomeTheaters(listOf(left, tv, stereo, guest))
        assertEquals(listOf("TV", null, null, null), all.map { it.playsThrough })
        // The mark goes away with the TV.
        assertEquals(listOf(null), withHomeTheaters(all.take(1)).map { it.playsThrough })
    }

    @Test fun listsATvOnceWhenItAlsoHasAirPlay() {
        val roku = AppleTvDevice("Roku", "1.1.1.1", 8060, identifier = "roku:1")
        val sameTv = AppleTvDevice("Roku", "1.1.1.1", 7000, identifier = "a", kind = DeviceKind.AIRPLAY, hasScreen = true)
        val speaker = AppleTvDevice("Speaker", "1.1.1.2", 7000, identifier = "b", kind = DeviceKind.AIRPLAY)
        assertEquals(listOf(speaker, roku), withoutReceiverDuplicates(listOf(sameTv, speaker, roku)))
    }

    @Test fun aGoogleTvIsListedOnceAndCanBeControlled() {
        val tv = deviceFromService("Den", "1.1.1.1", 6466, "_androidtvremote2._tcp.", mapOf("bt" to "AA:BB"))
        assertEquals(DeviceKind.ANDROID_TV, tv.kind)
        assertEquals("googletv:AA:BB", tv.credentialKey)
        assertEquals("googletv:Den", deviceFromService("Den", "1", 6466, "_androidtvremote2._tcp", emptyMap()).credentialKey)
        assertEquals(DeviceKind.ANDROID_TV, classifyDevice(null, "googletv:AA:BB"))
        val cast = AppleTvDevice("Den", "1.1.1.1", 8009, identifier = "cast:1", hasScreen = true)
        val otherCast = AppleTvDevice("Kitchen", "1.1.1.2", 8009, identifier = "cast:2", hasScreen = true)
        val airplay = AppleTvDevice("Den", "1.1.1.1", 7000, identifier = "a", kind = DeviceKind.AIRPLAY, hasScreen = true)
        assertEquals(listOf(tv, otherCast), withoutReceiverDuplicates(listOf(cast, airplay, tv, otherCast)))
    }

    @Test fun tellsCastTvsFromSpeakersAndUsesTheFriendlyName() {
        fun cast(vararg txt: Pair<String, String>) = deviceFromService("Chromecast-0123abcd", "1", 8009, "_googlecast._tcp.", mapOf("id" to "a", *txt))
        assertFalse(cast("ca" to "199172").hasScreen)
        assertTrue(cast("ca" to "465413").hasScreen)
        assertTrue(cast().hasScreen)
        assertEquals("Den TV", cast("fn" to "Den TV").name)
    }

    @Test fun aCastGroupLedByATvIsStillListed() {
        val tv = deviceFromService("Den", "1.1.1.1", 6466, "_androidtvremote2._tcp.", mapOf("bt" to "AA:BB"))
        val group = deviceFromService("x", "1.1.1.1", 32187, "_googlecast._tcp.", mapOf("id" to "g", "fn" to "Downstairs", "md" to "Google Cast Group", "ca" to "199204"))
        assertEquals(listOf(tv, group), withoutReceiverDuplicates(listOf(tv, group)))
        assertEquals(32187, group.port)
    }
}
