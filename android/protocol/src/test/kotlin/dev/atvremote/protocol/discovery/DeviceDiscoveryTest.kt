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
        assertTrue(tv.controllable)
        val speaker = deviceFromService("Speaker", "1.2.3.5", 7000, "_airplay._tcp.", mapOf("model" to "AudioAccessory5,1", "deviceid" to "aa:bb"))
        assertEquals(DeviceKind.HOMEPOD, speaker.kind)
        assertEquals("aa:bb", speaker.credentialKey)
        assertTrue(speaker.controllable)
    }

    @Test fun classifiesOtherReceiversAndRoku() {
        val receiver = deviceFromService("Receiver", "1", 7000, "_airplay._tcp", mapOf("pi" to "receiver"))
        assertEquals(DeviceKind.AIRPLAY, receiver.kind)
        assertTrue(receiver.controllable)
        val cast = deviceFromService("Cast", "2", 8009, "_googlecast._tcp", mapOf("id" to "abc", "md" to "Chromecast"))
        assertEquals("cast:abc", cast.credentialKey)
        assertEquals(DeviceKind.ANDROID_TV, cast.kind)
        assertFalse(cast.controllable)
        assertTrue(AppleTvDevice("Roku", "3", 8060, identifier = "roku:123").controllable)
        assertEquals(DeviceKind.ROKU, classifyDevice(null, "roku:123"))
    }

    @Test fun tellsAirPlayTvsFromSpeakers() {
        fun receiver(features: String) = deviceFromService("X", "1", 7000, "_airplay._tcp", mapOf("deviceid" to "a", "features" to features))
        assertTrue(receiver("0x7F8AD0,0x38BCB46").hasScreen)
        assertFalse(receiver("0x445F8A00,0x1C340").hasScreen)
        assertFalse(receiver("garbage").hasScreen)
        val homePod = deviceFromService("X", "1", 7000, "_airplay._tcp", mapOf("model" to "AudioAccessory5,1", "features" to "0x4A7FCA00,0x3C356BD0"))
        assertFalse(homePod.hasScreen)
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
        assertTrue(tv.controllable)
        assertEquals("googletv:Den", deviceFromService("Den", "1", 6466, "_androidtvremote2._tcp", emptyMap()).credentialKey)
        assertEquals(DeviceKind.ANDROID_TV, classifyDevice(null, "googletv:AA:BB"))
        val cast = AppleTvDevice("Den", "1.1.1.1", 8009, identifier = "cast:1", kind = DeviceKind.ANDROID_TV)
        val otherCast = AppleTvDevice("Kitchen", "1.1.1.2", 8009, identifier = "cast:2", kind = DeviceKind.ANDROID_TV)
        val airplay = AppleTvDevice("Den", "1.1.1.1", 7000, identifier = "a", kind = DeviceKind.AIRPLAY, hasScreen = true)
        assertEquals(listOf(tv, otherCast), withoutReceiverDuplicates(listOf(cast, airplay, tv, otherCast)))
    }

    @Test fun skipsCastSpeakersAndUsesTheFriendlyName() {
        val cast = "_googlecast._tcp."
        assertTrue(isCastSpeaker(cast, mapOf("ca" to "199172")))
        assertFalse(isCastSpeaker(cast, mapOf("ca" to "465413")))
        assertFalse(isCastSpeaker(cast, emptyMap()))
        assertEquals("Den TV", deviceFromService("Chromecast-0123abcd", "1", 8009, cast, mapOf("id" to "a", "fn" to "Den TV")).name)
    }
}
