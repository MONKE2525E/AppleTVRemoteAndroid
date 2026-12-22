package com.privateremote.appletv.speakers

import com.facebook.react.bridge.ReadableMap
import dev.atvremote.protocol.discovery.AppleTvDevice
import dev.atvremote.protocol.discovery.DeviceKind

enum class SpeakerSystem(val wireValue: String) { AIRPLAY("airplay"), CAST("cast") }

/** One speaker or TV, and how loud it is compared with the others. */
data class MixSpeaker(
    val id: String,
    val address: String,
    val port: Int,
    val volume: Double,
    val hasScreen: Boolean = false,
    val airPlay2: Boolean = true,
    val appleTv: Boolean = false,
) {
    /** The same speaker where discovery last saw it. Addresses change, and so do the ports of Google Home's groups. */
    fun at(device: AppleTvDevice) = copy(address = device.address, port = audioPort(device.kind, device.port, device.airplayPort))
}

/** Where the phone's sound goes. Every speaker in it uses the same system, because two systems can't be kept in time. */
data class Mix(val id: String, val name: String, val system: SpeakerSystem, val volume: Double, val speakers: List<MixSpeaker>) {
    fun level(speaker: String): Double = volume * (speakers.firstOrNull { it.id == speaker }?.volume ?: 0.0)

    /** Played by an Apple TV's own player. It reaches HomePods used as TV speakers, but can't be kept in time with others. */
    val onTvPlayer: Boolean get() = system == SpeakerSystem.AIRPLAY && speakers.singleOrNull()?.appleTv == true

    fun withVolume(level: Double) = copy(volume = level.coerceIn(0.0, 1.0))

    fun withVolume(speaker: String, level: Double) =
        copy(speakers = speakers.map { if (it.id == speaker) it.copy(volume = level.coerceIn(0.0, 1.0)) else it })
}

/** An Apple TV advertises its remote control port. Sound goes to its AirPlay port instead. */
internal fun audioPort(kind: DeviceKind, port: Int, airplayPort: Int) = if (kind == DeviceKind.CAST) port else airplayPort

/** Mirrors `Mix` in src/speakers/phoneAudio.ts. */
fun ReadableMap.toMix(): Mix {
    val system = SpeakerSystem.entries.first { it.wireValue == getString("system") }
    val speakers = requireNotNull(getArray("speakers"))
    return Mix(
        id = requireNotNull(getString("id")),
        name = requireNotNull(getString("name")),
        system = system,
        volume = getDouble("volume"),
        speakers = (0 until speakers.size()).map { index ->
            val speaker = requireNotNull(speakers.getMap(index))
            MixSpeaker(
                id = requireNotNull(speaker.getString("id")),
                address = requireNotNull(speaker.getString("address")),
                port = speaker.getInt("port"),
                volume = speaker.getDouble("volume"),
                hasScreen = speaker.getBoolean("hasScreen"),
                airPlay2 = speaker.getBoolean("airPlay2"),
                appleTv = speaker.getBoolean("appleTv"),
            )
        },
    )
}
