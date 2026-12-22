package com.privateremote.appletv.speakers

import dev.atvremote.protocol.audio.Speaker
import dev.atvremote.protocol.audio.SpeakerGroup
import dev.atvremote.protocol.audio.SpeakerState
import dev.atvremote.protocol.discovery.AppleTvDevice
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.plus
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** The part of a [SpeakerGroup] that [MixPlayer] needs, whichever system it is. */
interface SpeakerOutput {
    val states: StateFlow<Map<String, SpeakerState>>
    fun add(speaker: MixSpeaker, level: Double)
    suspend fun remove(id: String)
    suspend fun setVolume(id: String, level: Double)
    suspend fun stop()
}

class GroupOutput<T : Speaker>(private val group: SpeakerGroup<T, *>, private val convert: (MixSpeaker) -> T) : SpeakerOutput {
    override val states get() = group.states
    override fun add(speaker: MixSpeaker, level: Double) = group.add(convert(speaker), level)
    override suspend fun remove(id: String) = group.remove(id)
    override suspend fun setVolume(id: String, level: Double) = group.setVolume(id, level)
    override suspend fun stop() = group.stop()
}

enum class MixEnd {
    /** Every speaker was stopped or started playing something else. */
    TAKEN,

    /** No speaker plays, and one is still waiting for its code. */
    LOCKED,

    /** No speaker could be reached for a while. */
    LOST,
}

/** Keeps a running group matching what was asked for: who is in it, how loud each one is and where to find it. */
class MixPlayer(
    parent: CoroutineScope,
    mix: Mix,
    private val output: SpeakerOutput,
    /** Looks for speakers on the network. */
    private val find: suspend () -> List<AppleTvDevice>,
    private val onEnd: (MixEnd) -> Unit,
) {
    private val scope = parent + Job(parent.coroutineContext.job)
    private val changes = Mutex()
    private val volumes = HashMap<String, Job>()
    private val _mix = MutableStateFlow(mix.copy(speakers = emptyList()))
    val mix: StateFlow<Mix> = _mix.asStateFlow()
    val states: StateFlow<Map<String, SpeakerState>> get() = output.states

    init {
        update(mix)
        scope.launch { watchForEnd() }
        scope.launch { findMissing() }
    }

    fun setVolume(level: Double) = _mix.update { it.withVolume(level) }

    fun setVolume(id: String, level: Double) = _mix.update { it.withVolume(id, level) }

    /** Speakers in both the old and the new mix play on without a gap. */
    fun update(next: Mix) {
        require(next.system == _mix.value.system)
        scope.launch {
            changes.withLock {
                val before = _mix.value.speakers.map { it.id }.toSet()
                val after = next.speakers.map { it.id }.toSet()
                _mix.value = next
                (before - after).forEach { leave(it) }
                next.speakers.filter { it.id !in before }.forEach(::join)
            }
        }
    }

    /** Plays to a speaker again after something else was started on it. */
    fun retry(id: String) {
        scope.launch { changes.withLock { _mix.value.speakers.firstOrNull { it.id == id }?.let { rejoin(it) } } }
    }

    suspend fun stop() {
        scope.coroutineContext.job.cancelChildren()
        output.stop()
    }

    private fun join(speaker: MixSpeaker) {
        output.add(speaker, _mix.value.level(speaker.id))
        // One queue per speaker, so a slow one doesn't hold up the others. Only the latest level is sent.
        volumes[speaker.id] = scope.launch {
            var sent = _mix.value.level(speaker.id)
            _mix.map { it.level(speaker.id) }.distinctUntilChanged().collect {
                if (it != sent) output.setVolume(speaker.id, it)
                sent = it
            }
        }
    }

    private suspend fun leave(id: String) {
        volumes.remove(id)?.cancel()
        output.remove(id)
    }

    private suspend fun rejoin(speaker: MixSpeaker) {
        leave(speaker.id)
        join(speaker)
    }

    private suspend fun watchForEnd() {
        states.map { all ->
            when {
                all.isNotEmpty() && all.values.all { it == SpeakerState.Taken } -> MixEnd.TAKEN
                all.values.any { it == SpeakerState.Playing } -> null
                all.values.any { it == SpeakerState.Locked } -> MixEnd.LOCKED
                else -> MixEnd.LOST
            }
        }.distinctUntilChanged().collectLatest { end ->
            if (end == MixEnd.LOST || end == MixEnd.LOCKED) delay(GIVE_UP_MILLIS)
            if (end != null) onEnd(end)
        }
    }

    private suspend fun findMissing() {
        delay(FIRST_SEARCH_MILLIS)
        while (true) {
            if (missing().isNotEmpty()) {
                val found = find().associateBy { it.credentialKey }
                changes.withLock {
                    missing().forEach { speaker ->
                        val moved = found[speaker.id]?.let(speaker::at) ?: return@forEach
                        if (moved == speaker) return@forEach
                        _mix.update { mix -> mix.copy(speakers = mix.speakers.map { if (it.id == moved.id) it.copy(address = moved.address, port = moved.port) else it }) }
                        rejoin(moved)
                    }
                }
            }
            delay(SEARCH_EVERY_MILLIS)
        }
    }

    private fun missing() = _mix.value.speakers.filter { states.value[it.id].let { state -> state == SpeakerState.Connecting || state is SpeakerState.Lost } }

    companion object {
        const val GIVE_UP_MILLIS = 60_000L
        const val FIRST_SEARCH_MILLIS = 4_000L
        const val SEARCH_EVERY_MILLIS = 10_000L
    }
}
