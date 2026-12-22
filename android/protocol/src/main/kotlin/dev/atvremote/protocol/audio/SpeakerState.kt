package dev.atvremote.protocol.audio

/** How one speaker in the group is doing. */
sealed interface SpeakerState {
    data object Connecting : SpeakerState
    data object Playing : SpeakerState

    /** It dropped off, or never answered. The group keeps trying while the others play on. */
    data class Lost(val reason: String) : SpeakerState
}
