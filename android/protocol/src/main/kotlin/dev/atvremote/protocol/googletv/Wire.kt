package dev.atvremote.protocol.googletv

import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream

/** The little of protobuf that the Android TV remote protocol uses. */
internal class ProtoWriter {
    private val out = ByteArrayOutputStream()

    fun varint(field: Int, value: Long) = apply { raw(field.toLong() shl 3); raw(value) }
    fun varint(field: Int, value: Int) = varint(field, value.toLong())
    fun bytes(field: Int, value: ByteArray) = apply {
        raw((field.toLong() shl 3) or 2)
        raw(value.size.toLong())
        out.write(value)
    }
    fun string(field: Int, value: String) = bytes(field, value.toByteArray(Charsets.UTF_8))
    fun message(field: Int, block: ProtoWriter.() -> Unit = {}) = bytes(field, ProtoWriter().apply(block).toByteArray())
    fun toByteArray(): ByteArray = out.toByteArray()

    private fun raw(value: Long) {
        var rest = value
        while (rest and 0x7FL.inv() != 0L) {
            out.write((rest and 0x7F or 0x80).toInt())
            rest = rest ushr 7
        }
        out.write(rest.toInt())
    }
}

/** One decoded message. As in protobuf, the last value of a repeated field wins and unknown fields are kept unread. */
internal class ProtoMessage(data: ByteArray) {
    private val numbers = HashMap<Int, Long>()
    private val blobs = HashMap<Int, ByteArray>()

    init {
        var at = 0
        fun varint(): Long {
            var result = 0L
            for (shift in 0..63 step 7) {
                if (at >= data.size) throw IOException("Truncated message")
                val byte = data[at++].toInt()
                result = result or ((byte and 0x7F).toLong() shl shift)
                if (byte and 0x80 == 0) return result
            }
            throw IOException("Malformed number")
        }
        fun take(count: Long): ByteArray {
            if (count < 0 || count > data.size - at) throw IOException("Truncated message")
            return data.copyOfRange(at, at + count.toInt()).also { at += count.toInt() }
        }
        while (at < data.size) {
            val tag = varint()
            val field = (tag ushr 3).toInt()
            when ((tag and 7).toInt()) {
                0 -> numbers[field] = varint()
                1 -> take(8)
                2 -> blobs[field] = take(varint())
                5 -> take(4)
                else -> throw IOException("Unknown wire type")
            }
        }
    }

    fun has(field: Int) = field in blobs || field in numbers
    fun int(field: Int): Int = (numbers[field] ?: 0L).toInt()
    fun bytes(field: Int): ByteArray? = blobs[field]
    fun string(field: Int): String = blobs[field]?.toString(Charsets.UTF_8).orEmpty()
    fun message(field: Int): ProtoMessage? = blobs[field]?.let(::ProtoMessage)
}

private const val MAX_MESSAGE = 1 shl 20

/** Messages are sent with their length in front. */
internal fun framed(message: ByteArray): ByteArray {
    val out = ByteArrayOutputStream()
    var rest = message.size
    while (rest > 0x7F) {
        out.write(rest and 0x7F or 0x80)
        rest = rest ushr 7
    }
    out.write(rest)
    out.write(message)
    return out.toByteArray()
}

internal fun InputStream.readFramed(): ByteArray {
    var length = 0
    var shift = 0
    while (true) {
        val byte = read()
        if (byte < 0) throw EOFException("The TV closed the connection")
        if (shift > 21) throw IOException("Malformed message length")
        length = length or ((byte and 0x7F) shl shift)
        shift += 7
        if (byte and 0x80 == 0) break
    }
    if (length > MAX_MESSAGE) throw IOException("Message too large")
    val data = ByteArray(length)
    var done = 0
    while (done < length) {
        val count = read(data, done, length - done)
        if (count < 0) throw EOFException("The TV closed the connection")
        done += count
    }
    return data
}
