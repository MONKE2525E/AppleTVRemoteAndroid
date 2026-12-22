package com.privateremote.appletv.speakers

import dev.atvremote.protocol.audio.SpeakerState
import dev.atvremote.protocol.discovery.AppleTvDevice
import dev.atvremote.protocol.discovery.DeviceKind
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

@OptIn(ExperimentalCoroutinesApi::class)
class MixPlayerTest {
    private class FakeOutput : SpeakerOutput {
        override val states = MutableStateFlow<Map<String, SpeakerState>>(emptyMap())
        val log = mutableListOf<String>()
        var slow: String? = null

        override fun add(speaker: MixSpeaker, level: Double) {
            log += "add ${speaker.id} ${speaker.address}:${speaker.port} ${"%.2f".format(level)}"
            states.update { it + (speaker.id to SpeakerState.Playing) }
        }
        override suspend fun remove(id: String) {
            log += "remove $id"
            states.update { it - id }
        }
        override suspend fun setVolume(id: String, level: Double) {
            if (id == slow) delay(5_000)
            log += "volume $id ${"%.2f".format(level)}"
        }
        override suspend fun stop() { log += "stop" }
        fun set(id: String, state: SpeakerState) = states.update { it + (id to state) }
    }

    private val output = FakeOutput()
    private val ends = mutableListOf<MixEnd>()
    private var found = emptyList<AppleTvDevice>()
    private var searches = 0

    private fun speaker(id: String, volume: Double = 1.0) = MixSpeaker(id, "10.0.0.$id", 7000, volume)
    private fun mix(vararg speakers: MixSpeaker, volume: Double = 0.5) = Mix("g", "Group", SpeakerSystem.AIRPLAY, volume, speakers.toList())

    private fun TestScope.player(mix: Mix) =
        MixPlayer(backgroundScope, mix, output, find = { searches++; found }, onEnd = ends::add).also { runCurrent() }

    @Test fun eachSpeakerPlaysAtItsShareOfTheGroupVolume() = runTest {
        val player = player(mix(speaker("1"), speaker("2", volume = 0.5)))
        assertEquals(listOf("add 1 10.0.0.1:7000 0.50", "add 2 10.0.0.2:7000 0.25"), output.log)
        output.log.clear()

        player.setVolume(0.8)
        runCurrent()
        assertEquals(setOf("volume 1 0.80", "volume 2 0.40"), output.log.toSet())
        output.log.clear()

        player.setVolume("2", 1.0)
        runCurrent()
        assertEquals(listOf("volume 2 0.80"), output.log)
    }

    @Test fun aSlowSpeakerDoesNotHoldUpTheOthersAndGetsOnlyTheLatestVolume() = runTest {
        output.slow = "1"
        val player = player(mix(speaker("1"), speaker("2")))
        output.log.clear()
        for (level in listOf(0.6, 0.7, 0.8)) {
            player.setVolume(level)
            runCurrent()
        }
        assertEquals(listOf("volume 2 0.60", "volume 2 0.70", "volume 2 0.80"), output.log)
        advanceTimeBy(10_001)
        assertEquals(listOf("volume 1 0.60", "volume 1 0.80"), output.log.filter { "volume 1" in it })
    }

    @Test fun changingTheGroupLeavesSpeakersThatStayAlone() = runTest {
        val player = player(mix(speaker("1"), speaker("2")))
        output.log.clear()
        player.update(mix(speaker("2"), speaker("3")))
        runCurrent()
        assertEquals(listOf("remove 1", "add 3 10.0.0.3:7000 0.50"), output.log)
    }

    @Test fun oneSpeakerDroppingOffDoesNotEndTheGroup() = runTest {
        player(mix(speaker("1"), speaker("2")))
        output.set("1", SpeakerState.Lost("gone"))
        advanceTimeBy(600_000)
        assertEquals(emptyList<MixEnd>(), ends)
    }

    @Test fun endsWhenEverySpeakerHasBeenGoneForAMinute() = runTest {
        player(mix(speaker("1"), speaker("2")))
        output.set("1", SpeakerState.Lost("gone"))
        output.set("2", SpeakerState.Lost("gone"))
        // Trying again in between doesn't start the minute over.
        advanceTimeBy(30_000)
        output.set("1", SpeakerState.Connecting)
        advanceTimeBy(29_000)
        assertEquals(emptyList<MixEnd>(), ends)
        advanceTimeBy(2_000)
        assertEquals(listOf(MixEnd.LOST), ends)
    }

    @Test fun doesNotCallASpeakerThatWantsACodeLost() = runTest {
        player(mix(speaker("1")))
        output.set("1", SpeakerState.Locked)
        advanceTimeBy(59_000)
        assertEquals(emptyList<MixEnd>(), ends)
        advanceTimeBy(2_000)
        assertEquals(listOf(MixEnd.LOCKED), ends)
        assertEquals(0, searches)
    }

    @Test fun endsAtOnceWhenEverySpeakerWasTaken() = runTest {
        player(mix(speaker("1"), speaker("2")))
        output.set("1", SpeakerState.Taken)
        runCurrent()
        assertEquals(emptyList<MixEnd>(), ends)
        output.set("2", SpeakerState.Taken)
        runCurrent()
        assertEquals(listOf(MixEnd.TAKEN), ends)
    }

    @Test fun followsASpeakerToItsNewAddress() = runTest {
        val player = player(mix(speaker("1"), speaker("2", volume = 0.5)))
        output.log.clear()
        found = listOf(AppleTvDevice("Two", "10.0.0.99", 49152, identifier = "2", kind = DeviceKind.APPLE_TV, airplayPort = 7001))
        advanceTimeBy(60_000)
        assertEquals(0, searches)

        output.set("2", SpeakerState.Lost("gone"))
        advanceTimeBy(MixPlayer.SEARCH_EVERY_MILLIS + 1)
        assertEquals(listOf("remove 2", "add 2 10.0.0.99:7001 0.25"), output.log)
        assertEquals("10.0.0.99", player.mix.value.speakers.last().address)
    }

    @Test fun volumeStillWorksAfterPlayingToATakenSpeakerAgain() = runTest {
        val player = player(mix(speaker("1"), speaker("2")))
        output.set("1", SpeakerState.Taken)
        player.retry("1")
        runCurrent()
        output.log.clear()
        player.setVolume(1.0)
        runCurrent()
        assertEquals(setOf("volume 1 1.00", "volume 2 1.00"), output.log.toSet())
    }
}
