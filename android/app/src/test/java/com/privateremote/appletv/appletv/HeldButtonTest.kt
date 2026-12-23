package com.privateremote.appletv.appletv

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class HeldButtonTest {
    @Test fun `a new hold ends the one before it, and ending twice does nothing`() {
        val held = HeldButton()
        val first = held.start("RIGHT")
        val second = held.start("DOWN")
        assertTrue(first.isCompleted)
        assertFalse(held.end("RIGHT"))
        assertFalse(second.isCompleted)
        assertTrue(held.end())
        assertTrue(second.isCompleted)
        assertFalse(held.end())
    }

    @Test fun `repeats start after a pause and stop when the finger lifts`() = runTest {
        val lifted = CompletableDeferred<Unit>()
        val times = mutableListOf<Long>()
        launch { repeatUntil(lifted) { times.add(testScheduler.currentTime) } }
        advanceTimeBy(800)
        lifted.complete(Unit)
        advanceUntilIdle()
        assertEquals(listOf(0L, 450L, 600L, 750L), times)
    }

    @Test fun `a slow TV is not sent another press after the finger lifts`() = runTest {
        val lifted = CompletableDeferred<Unit>()
        var sent = 0
        val job = launch { repeatUntil(lifted) { sent++; delay(900) } }
        advanceTimeBy(1_500)
        assertEquals(2, sent)
        lifted.complete(Unit)
        advanceUntilIdle()
        assertEquals(2, sent)
        assertTrue(job.isCompleted)
    }

    @Test fun `a hold whose end is never reported still ends`() = runTest {
        waitFor(CompletableDeferred())
        assertEquals(60_000, testScheduler.currentTime)
        repeatUntil(CompletableDeferred()) {}
        assertTrue(testScheduler.currentTime < 121_000)
    }

    private fun TestScope.hold(log: MutableList<String>, holdMs: Long, answerMs: Long, failure: Throwable? = null, landed: Boolean = true, follow: Boolean = true) = launch {
        val error = runCatching {
            holdKey(follow, { delay(holdMs) }, { log.add("down ${testScheduler.currentTime}"); delay(answerMs); failure?.let { throw it } },
                { log.add("up ${testScheduler.currentTime}") }) { landed }
        }.exceptionOrNull()
        if (error !is CancellationException) assertSame(failure, error)
    }

    @Test fun `the key comes up once, when the finger does`() = runTest {
        val log = mutableListOf<String>()
        hold(log, 2_000, 5)
        advanceUntilIdle()
        assertEquals(listOf("down 0", "up 2000"), log)
    }

    @Test fun `a TV that is slow to answer is told at once, and again in case that came too early`() = runTest {
        val log = mutableListOf<String>()
        hold(log, 200, 900)
        advanceUntilIdle()
        assertEquals(listOf("down 0", "up 200", "up 900"), log)
    }

    @Test fun `the time a new connection takes does not come off a long press`() = runTest {
        val log = mutableListOf<String>()
        hold(log, 1_000, 800, follow = false)
        advanceUntilIdle()
        assertEquals(listOf("down 0", "up 1800"), log)
    }

    @Test fun `a press that may have landed is let go of, and one that did not is left alone`() = runTest {
        val log = mutableListOf<String>()
        hold(log, 2_000, 5, IOException("lost"))
        advanceUntilIdle()
        assertEquals(listOf("down 0", "up 5"), log)
        log.clear()
        hold(log, 2_000, 5, IOException("refused"), landed = false)
        advanceUntilIdle()
        assertEquals(1, log.size)
    }

    @Test fun `closing the app lets go`() = runTest {
        val log = mutableListOf<String>()
        val job = hold(log, 60_000, 5)
        advanceTimeBy(1_000)
        job.cancel()
        runCurrent()
        assertEquals(listOf("down 0", "up 1000"), log)
    }

    @Test fun `a request that blocks its thread does not hold up the release`() = kotlinx.coroutines.runBlocking(kotlinx.coroutines.Dispatchers.IO) {
        val answered = java.util.concurrent.atomic.AtomicBoolean()
        val early = java.util.concurrent.atomic.AtomicBoolean()
        holdKey(true, { delay(100) }, { Thread.sleep(1_000); answered.set(true) }, { if (!answered.get()) early.set(true) }) { true }
        assertTrue(early.get())
    }
}
