package com.privateremote.appletv.appletv

import kotlinx.coroutines.runBlocking
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import java.io.IOException

class HoldOnceTest {
    /** One try, a lost connection, and the try after reconnecting. */
    private fun retried(pressSent: Boolean) = runBlocking {
        val sent = mutableListOf<String>()
        val once = HoldOnce()
        var connected = false
        suspend fun attempt() = once.send(hold = { onDown ->
            if (connected || pressSent) { sent.add("hold"); onDown() }
            if (!connected) throw IOException("lost")
        }, release = { sent.add("release") })
        runCatching { attempt() }
        connected = true
        attempt()
        sent
    }

    @Test fun `a press whose answer was lost is only let go of`() = assertEquals(listOf("hold", "release"), retried(pressSent = true))

    @Test fun `a press that was never sent is sent after reconnecting`() = assertEquals(listOf("hold"), retried(pressSent = false))
}
