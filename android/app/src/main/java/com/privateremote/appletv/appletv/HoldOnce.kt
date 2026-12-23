package com.privateremote.appletv.appletv

/** Keeps a hold that is sent again after a reconnect from happening twice: once its press is out, only the release is. */
internal class HoldOnce {
    @Volatile private var down = false

    suspend fun send(hold: suspend (onDown: () -> Unit) -> Unit, release: suspend () -> Unit) =
        if (down) release() else hold { down = true }
}
