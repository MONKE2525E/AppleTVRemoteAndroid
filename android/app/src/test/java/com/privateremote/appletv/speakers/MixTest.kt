package com.privateremote.appletv.speakers

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MixTest {
    private fun mix(system: SpeakerSystem, vararg appleTv: Boolean) = Mix("m", "M", system, 1.0,
        appleTv.mapIndexed { i, tv -> MixSpeaker("$i", "192.0.2.$i", 7000, 1.0, appleTv = tv) })

    @Test fun onlyAnAppleTvAloneUsesItsOwnPlayer() {
        assertTrue(mix(SpeakerSystem.AIRPLAY, true).onTvPlayer)
        assertFalse(mix(SpeakerSystem.AIRPLAY, false).onTvPlayer)
        assertFalse(mix(SpeakerSystem.AIRPLAY, true, false).onTvPlayer)
        assertFalse(mix(SpeakerSystem.AIRPLAY).onTvPlayer)
        assertFalse(mix(SpeakerSystem.CAST, true).onTvPlayer)
    }
}
