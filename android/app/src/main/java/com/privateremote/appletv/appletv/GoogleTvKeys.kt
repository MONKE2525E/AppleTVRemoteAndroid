package com.privateremote.appletv.appletv

import dev.atvremote.protocol.googletv.GoogleTvRemote

/** Android key codes for the app's buttons. */
private val KEYS = mapOf(
    "UP" to 19, "DOWN" to 20, "LEFT" to 21, "RIGHT" to 22, "SELECT" to 23,
    "BACK" to 4, "MENU" to 4, "HOME" to 3, "TV" to 3,
    "POWER" to 26, "SLEEP" to 223, "WAKE" to 224,
    "VOLUME_UP" to 24, "VOLUME_DOWN" to 25, "MUTE" to 164,
    "PLAY_PAUSE" to 85, "PLAY" to 126, "PAUSE" to 127,
    "NEXT" to 87, "PREVIOUS" to 88, "REWIND" to 89, "FAST_FORWARD" to 90,
    "GUIDE" to 172, "CHANNEL_UP" to 166, "CHANNEL_DOWN" to 167, "PAGE_UP" to 92, "PAGE_DOWN" to 93,
)

internal fun googleTvKey(name: String): Int =
    KEYS[name.uppercase()] ?: throw UnsupportedOperationException("This control is not supported on Google TV")

/** Opens a drawer item: `key:243` for an input the TV has a button for, otherwise a link. */
internal suspend fun GoogleTvRemote.launch(id: String) {
    val key = id.removePrefix("key:")
    if (key == id) open(id) else press(key.toInt())
}
