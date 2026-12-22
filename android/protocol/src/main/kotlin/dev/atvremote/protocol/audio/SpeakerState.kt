package dev.atvremote.protocol.audio

/** How one speaker in the group is doing. */
sealed interface SpeakerState {
    data object Connecting : SpeakerState
    data object Playing : SpeakerState

    /** It dropped off, or never answered. The group keeps trying while the others play on. */
    data class Lost(val reason: String) : SpeakerState

    /** Someone stopped it or started something else on it. The group leaves it alone rather than fight over it. */
    data object Taken : SpeakerState
}
