package com.privateremote.appletv.appletv

import dev.atvremote.protocol.mrp.NowPlaying
import dev.atvremote.protocol.mrp.PlaybackState

/**
 * Whether there is a card for what plays. It comes when something starts, and stays while that is paused,
 * so it can be resumed from there. Something that was already paused when the phone connected gets none.
 */
class PlaybackCard(private val now: () -> Long) {
    private var playback: NowPlaying? = null
    private var pausedAt: Long? = null
    private var dismissed = false
    private var started = false

    fun update(value: NowPlaying?) {
        val before = playback
        playback = value
        when (value?.playbackState) {
            PlaybackState.PLAYING -> {
                if (before?.playbackState != PlaybackState.PLAYING || value.title != before.title || value.appName != before.appName) dismissed = false
                started = true
                pausedAt = null
            }
            PlaybackState.PAUSED, PlaybackState.INTERRUPTED, PlaybackState.SEEKING -> if (pausedAt == null) pausedAt = now()
            else -> {
                started = false
                pausedAt = null
                dismissed = false
            }
        }
    }

    fun dismiss() { dismissed = true }

    val visible get() = started && !dismissed && (pausedAt?.let { now() - it < PAUSED_MILLIS } ?: true)

    /** Until a paused card goes by itself, or null when it doesn't. */
    val remaining: Long? get() = if (visible) pausedAt?.let { PAUSED_MILLIS - (now() - it) } else null

    companion object {
        const val PAUSED_MILLIS = 30 * 60_000L
    }
}
