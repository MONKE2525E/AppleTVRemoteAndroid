package com.privateremote.appletv.appletv

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import org.junit.jupiter.api.Assertions.*
import org.junit.jupiter.api.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ConnectAttemptsTest {
    @Test fun `cancel stops an attempt at once and nothing is published afterwards`() = runTest {
        val attempts = ConnectAttempts()
        val published = mutableListOf<String>()
        val connecting = async {
            runCatching {
                attempts.run("a", preempt = true) {
                    // Stands in for blocked socket I/O that ignores cancellation and then succeeds.
                    withContext(NonCancellable) { delay(5_000) }
                    attempts.commit { published.add("connected") }
                }
            }
        }
        runCurrent()
        attempts.cancelAll { published.add("disconnected") }
        advanceUntilIdle()
        assertTrue(connecting.await().exceptionOrNull() is ConnectCancelled)
        assertEquals(listOf("disconnected"), published)
    }

    @Test fun `picking another device does not wait for the old attempt to unwind`() = runTest {
        val attempts = ConnectAttempts()
        val old = launch {
            attempts.run("a", preempt = true) { withContext(NonCancellable) { delay(20_000) } }
        }
        runCurrent()
        val started = testScheduler.currentTime
        assertEquals("b", attempts.run("b", preempt = true) { "b" })
        assertEquals(started, testScheduler.currentTime)
        old.cancel()
    }

    @Test fun `a background reconnect never interrupts another device`() = runTest {
        val attempts = ConnectAttempts()
        val chosen = launch { attempts.run("a", preempt = true) { awaitCancellation() } }
        runCurrent()
        val background = runCatching { attempts.run("b", preempt = false) { "b" } }
        assertTrue(background.exceptionOrNull() is ConnectCancelled)
        assertTrue(chosen.isActive)
        chosen.cancel()
    }
}
