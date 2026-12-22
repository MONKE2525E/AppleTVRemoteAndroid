package com.privateremote.appletv.speakers

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class SoundCheckTest {
    private val check = SoundCheck(48_000)
    private val silence = ByteArray(960 * 4)
    private val music = ByteArray(960 * 4).also { it[1000] = 1 }

    private fun hear(pcm: ByteArray, seconds: Double, playing: Boolean = false): Sound {
        repeat((seconds * 50).toInt()) { check.hear(pcm, pcm.size) { playing } }
        return check.sound
    }

    @Test fun aSilentPhoneIsQuiet() = assertEquals(Sound.QUIET, hear(silence, 60.0))

    @Test fun silenceWhileSomethingPlaysMeansItIsBlocked() {
        assertEquals(Sound.QUIET, hear(silence, 3.0, playing = true))
        assertEquals(Sound.BLOCKED, hear(silence, 2.0, playing = true))
        assertEquals(Sound.PLAYING, hear(music, 0.02, playing = true))
    }

    @Test fun shortGapsBetweenSongsChangeNothing() {
        hear(music, 1.0, playing = true)
        assertEquals(Sound.PLAYING, hear(silence, 3.0, playing = true))
        hear(music, 1.0, playing = true)
        assertEquals(Sound.PLAYING, hear(silence, 1.0, playing = false))
        assertEquals(Sound.QUIET, hear(silence, 1.5, playing = false))
    }

    @Test fun pausingABlockedAppClearsTheWarning() {
        hear(silence, 5.0, playing = true)
        assertEquals(Sound.QUIET, hear(silence, 0.02, playing = false))
    }
}
