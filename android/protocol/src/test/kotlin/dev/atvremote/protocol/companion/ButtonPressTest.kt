package dev.atvremote.protocol.companion

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertSame

@OptIn(ExperimentalCoroutinesApi::class)
class ButtonPressTest {
    @Test fun `cancelling a held key still releases it`() = runTest {
        val events = mutableListOf<Boolean>()
        val job = launch { pressAndRelease(1000) { events.add(it) } }
        runCurrent()
        assertEquals(listOf(true), events)
        job.cancel()
        job.join()
        assertEquals(listOf(true, false), events)
    }

    @Test fun `a tap releases without waiting for a slow TV to answer the press`() = runTest {
        val events = mutableListOf<Pair<Boolean, Long>>()
        pressAndRelease(0) { down ->
            events.add(down to currentTime)
            delay(800)
        }
        assertEquals(listOf(true to 0L, false to 0L), events)
    }

    @Test fun `a hold lasts its own length however slow the TV is`() = runTest {
        val events = mutableListOf<Pair<Boolean, Long>>()
        pressAndRelease(1000) { down ->
            events.add(down to currentTime)
            delay(3000.takeIf { down }?.toLong() ?: 100L)
        }
        assertEquals(listOf(true to 0L, false to 1000L), events)
    }

    @Test fun `a hold ends when it is told to, even before the TV answers the press`() = runTest {
        val events = mutableListOf<Pair<Boolean, Long>>()
        pressAndRelease(until = { delay(5000) }) { down ->
            events.add(down to currentTime)
            if (down) delay(9000)
        }
        assertEquals(listOf(true to 0L, false to 5000L), events)
    }

    @Test fun `a press that never reached the TV does not wait out the hold`() = runTest {
        val events = mutableListOf<Pair<Boolean, Long>>()
        val caught = runCatching {
            pressAndRelease(until = { delay(5000) }) { down ->
                events.add(down to currentTime)
                if (down) { delay(10); throw java.io.IOException("gone") }
            }
        }.exceptionOrNull()
        assertEquals("gone", caught?.message)
        assertEquals(listOf(true to 0L, false to 10L), events)
    }

    @Test fun `a failed down acknowledgement still attempts release and preserves the error`() = runTest {
        val failure = IllegalStateException("missing acknowledgement")
        val events = mutableListOf<Boolean>()
        var caught: Throwable? = null
        try {
            pressAndRelease(0) { down ->
                events.add(down)
                if (down) throw failure
            }
        } catch (error: Throwable) { caught = error }
        assertSame(failure, caught)
        assertEquals(listOf(true, false), events)
    }
}
