package com.privateremote.appletv.appletv

import dev.atvremote.protocol.mrp.NowPlaying
import dev.atvremote.protocol.mrp.PlaybackState
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class PlaybackCardTest {
    private var clock = 0L
    private val card = PlaybackCard { clock }
    private fun report(state: PlaybackState, title: String = "Film") = card.update(NowPlaying(title = title, playbackState = state))

    @Test fun `stays while paused, for half an hour`() {
        report(PlaybackState.PLAYING)
        report(PlaybackState.PAUSED)
        assertTrue(card.visible)
        clock = PlaybackCard.PAUSED_MILLIS - 1
        // Repeated reports don't start the wait again.
        report(PlaybackState.PAUSED)
        assertEquals(1L, card.remaining)
        clock++
        assertFalse(card.visible)
        report(PlaybackState.PLAYING)
        assertTrue(card.visible)
    }

    @Test fun `isn't there for what was already paused, or once it stopped`() {
        report(PlaybackState.PAUSED)
        assertFalse(card.visible)
        report(PlaybackState.PLAYING)
        report(PlaybackState.STOPPED)
        assertFalse(card.visible)
        report(PlaybackState.PAUSED)
        assertFalse(card.visible)
        report(PlaybackState.PLAYING)
        card.update(null)
        assertFalse(card.visible)
    }

    @Test fun `dismissed stays dismissed until something else plays`() {
        report(PlaybackState.PLAYING)
        report(PlaybackState.PAUSED)
        card.dismiss()
        report(PlaybackState.PAUSED)
        assertFalse(card.visible)
        report(PlaybackState.PLAYING)
        assertTrue(card.visible)
        card.dismiss()
        report(PlaybackState.PLAYING)
        assertFalse(card.visible)
        report(PlaybackState.PLAYING, "Another")
        assertTrue(card.visible)
    }
}
