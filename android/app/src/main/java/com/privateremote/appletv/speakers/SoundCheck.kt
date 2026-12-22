package com.privateremote.appletv.speakers

/** What is coming out of the phone's apps. */
enum class Sound(val wireValue: String) {
    /** Nothing is playing. */
    QUIET("quiet"),
    PLAYING("playing"),

    /** Something is playing, but its app doesn't let other apps have the sound. */
    BLOCKED("blocked"),
}

/**
 * Tells a blocked app from a quiet phone.
 *
 * Android doesn't say that an app is blocked. It hands over perfect silence
 * instead, so the sign is silence that lasts while something is playing.
 */
class SoundCheck(private val sampleRate: Int) {
    private var silentFrames = 0
    private var blockedFrames = 0
    var sound = Sound.QUIET
        private set

    /** [playing] is only asked during silence. */
    fun hear(pcm: ByteArray, length: Int, playing: () -> Boolean): Sound {
        val frames = length / 4
        if ((0 until length).any { pcm[it] != 0.toByte() }) {
            silentFrames = 0
            blockedFrames = 0
            sound = Sound.PLAYING
            return sound
        }
        silentFrames += frames
        blockedFrames = if (playing()) blockedFrames + frames else 0
        // Short gaps between songs are not worth reporting.
        if (blockedFrames >= sampleRate * BLOCKED_SECONDS) sound = Sound.BLOCKED
        else if (blockedFrames == 0 && silentFrames >= sampleRate * QUIET_SECONDS) sound = Sound.QUIET
        return sound
    }

    companion object {
        const val BLOCKED_SECONDS = 4
        const val QUIET_SECONDS = 2
    }
}
