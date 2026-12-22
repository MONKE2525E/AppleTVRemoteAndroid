package dev.atvremote.protocol.audio

import dev.atvremote.protocol.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.locks.LockSupport
import kotlin.random.Random

interface Speaker {
    val id: String
}

/** Playing to one speaker, from joining to leaving. */
interface SpeakerSession {
    /** Connects and starts a stream. The speaker can be sent sound as soon as this returns. */
    suspend fun open(volume: Double)

    /** [level] is 0 to 1. */
    suspend fun setVolume(level: Double)

    /** Called every two seconds. Throws when the speaker has gone. */
    suspend fun keepAlive()

    /** Ends an [open] that is stuck waiting, for sessions whose waits can't be cancelled. */
    fun interrupt() = Unit

    /** Tells the speaker it is over, then closes. */
    suspend fun stop()
    fun close()
}

/** Playing was ended at the speaker, or something else was started on it. */
class SpeakerTakenException : IOException("The speaker was stopped or is playing something else")

/** The speaker has to be paired with a code before it plays. */
class SpeakerLockedException(cause: Throwable) : IOException("The speaker wants a code first", cause)

/** The speaker answered, then took too long to get ready. */
class SpeakerSlowException(cause: Throwable) : IOException("The speaker takes too long to answer", cause)

/**
 * Plays one stream of sound on several speakers in time with each other.
 *
 * Every packet says which frame it holds, and every speaker is told when that
 * frame is due on a clock they all share. Packets go out well before that, so
 * the network can be uneven without anyone hearing it. Speakers can join, leave
 * or fail at any point without touching the others.
 *
 * How that is said differs between systems, which is why a group holds only one kind.
 */
abstract class SpeakerGroup<T : Speaker, S : SpeakerSession>(
    private val scope: CoroutineScope,
    val feed: PcmFeed,
    protected val clock: AudioClock,
    /** How long before a frame's time on [timeline] it is sent. */
    private val leadNanos: Long,
    private val onSenderThread: () -> Unit,
) {
    protected val timeline = AudioTimeline(clock.now() + leadNanos, Random.nextInt(), feed.sampleRate)
    private val members = ConcurrentHashMap<String, Member>()
    @Volatile protected var running = false
        private set
    @Volatile protected var nextPacket = 0L
        private set

    private val _states = MutableStateFlow<Map<String, SpeakerState>>(emptyMap())
    val states: StateFlow<Map<String, SpeakerState>> = _states.asStateFlow()

    private inner class Member(val target: T, @Volatile var volume: Double) {
        lateinit var job: Job
        @Volatile var session: S? = null
        @Volatile var opening: S? = null
    }

    /** The speakers that are ready for sound. */
    protected val sessions: List<S> get() = members.values.mapNotNull { it.session }

    protected abstract fun session(target: T): S

    /** Sends [packet] to every one of [sessions]. Called in order, on time, on one thread. */
    protected abstract fun send(packet: Long, pcm: ByteArray)

    protected open fun onStart() = Unit

    /** Called after the last [send]. */
    protected open fun onStop() = Unit

    protected fun firstFrameOf(packet: Long): Long = packet * feed.packetFrames

    fun start() {
        check(!running) { "already started" }
        running = true
        onStart()
        thread("speaker-audio") {
            onSenderThread()
            while (running) {
                val wait = timeline.timeOf(firstFrameOf(nextPacket)) - leadNanos - clock.now()
                if (wait > 0) {
                    LockSupport.parkNanos(wait)
                    continue
                }
                send(nextPacket, feed.read())
                nextPacket++
            }
            onStop()
        }
    }

    /** Starts playing to a speaker, now or partway through. */
    fun add(target: T, volume: Double) {
        val member = Member(target, volume)
        if (members.putIfAbsent(target.id, member) != null) return
        setState(target.id, SpeakerState.Connecting)
        member.job = scope.launch(Dispatchers.IO) { keepPlaying(member) }
    }

    suspend fun remove(id: String) {
        val member = members.remove(id) ?: return
        member.job.cancel()
        // Ends a wait for an answer, which cancelling can't.
        member.opening?.interrupt()
        member.job.join()
        _states.update { it - id }
    }

    suspend fun setVolume(id: String, level: Double) {
        val member = members[id] ?: return
        member.volume = level
        withContext(Dispatchers.IO) { runCatching { member.session?.setVolume(level) } }
    }

    suspend fun stop() {
        members.keys.toList().forEach { remove(it) }
        if (running) running = false else onStop()
    }

    private suspend fun keepPlaying(member: Member) {
        val id = member.target.id
        var retry = RETRY_MILLIS
        while (true) {
            val session = session(member.target)
            try {
                member.opening = session
                session.open(member.volume)
                member.opening = null
                member.session = session
                setState(id, SpeakerState.Playing)
                retry = RETRY_MILLIS
                while (true) {
                    delay(KEEP_ALIVE_MILLIS)
                    session.keepAlive()
                }
            } catch (e: CancellationException) {
                member.session = null
                withContext(NonCancellable) { session.stop() }
                throw e
            } catch (e: Exception) {
                member.opening = null
                member.session = null
                session.close()
                if (e is SpeakerTakenException) return setState(id, SpeakerState.Taken)
                if (e is SpeakerLockedException) return setState(id, SpeakerState.Locked)
                Log.d { "speaker lost: $e" }
                setState(id, SpeakerState.Lost(e.message ?: e.javaClass.simpleName, slow = e is SpeakerSlowException))
            }
            delay(retry)
            retry = (retry * 2).coerceAtMost(MAX_RETRY_MILLIS)
            setState(id, SpeakerState.Connecting)
        }
    }

    private fun setState(id: String, state: SpeakerState) =
        _states.update { if (members.containsKey(id)) it + (id to state) else it }

    protected fun thread(name: String, body: () -> Unit) =
        Thread(body, name).apply { isDaemon = true; priority = Thread.MAX_PRIORITY }.start()

    private companion object {
        const val KEEP_ALIVE_MILLIS = 2_000L
        const val RETRY_MILLIS = 2_000L
        const val MAX_RETRY_MILLIS = 30_000L
    }
}
