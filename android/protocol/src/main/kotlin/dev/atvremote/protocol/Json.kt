package dev.atvremote.protocol

import java.io.IOException

/** The little JSON that Cast speakers use, without a library. Objects are maps, and whole numbers are longs. */
object Json {
    private const val MAX_DEPTH = 32

    /** Throws [IOException] for anything that is not JSON. */
    fun parse(text: String): Any? = try {
        val p = Parser(text)
        val v = p.value()
        p.skipWhitespace()
        require(p.pos >= text.length) { "trailing JSON at ${p.pos}" }
        v
    } catch (e: RuntimeException) {
        throw IOException("Not JSON", e)
    }

    fun write(value: Any?): String = StringBuilder().also { it.add(value) }.toString()

    private fun StringBuilder.add(value: Any?) {
        when (value) {
            is Map<*, *> -> {
                append('{')
                value.entries.forEachIndexed { i, (key, item) ->
                    if (i > 0) append(',')
                    add(key.toString())
                    append(':')
                    add(item)
                }
                append('}')
            }
            is Iterable<*> -> {
                append('[')
                value.forEachIndexed { i, item ->
                    if (i > 0) append(',')
                    add(item)
                }
                append(']')
            }
            null, is Boolean, is Number -> append(value)
            else -> {
                append('"')
                for (c in value.toString()) when {
                    c == '"' || c == '\\' -> append('\\').append(c)
                    c < ' ' -> append("\\u%04x".format(c.code))
                    else -> append(c)
                }
                append('"')
            }
        }
    }

    private class Parser(val s: String) {
        var pos = 0
        private var depth = 0

        fun skipWhitespace() {
            while (pos < s.length && s[pos].isWhitespace()) pos++
        }

        fun value(): Any? {
            skipWhitespace()
            return when (val c = s[pos]) {
                '{' -> nested(::obj)
                '[' -> nested(::arr)
                '"' -> str()
                't' -> literal("true", true)
                'f' -> literal("false", false)
                'n' -> literal("null", null)
                else -> if (c == '-' || c.isDigit()) num()
                else throw IllegalArgumentException("Unexpected '$c' at $pos")
            }
        }

        private fun <T> nested(read: () -> T): T {
            require(++depth <= MAX_DEPTH) { "nested too deeply" }
            return read().also { depth-- }
        }

        fun <T> literal(text: String, value: T): T {
            require(s.startsWith(text, pos)) { "bad literal at $pos" }
            pos += text.length
            return value
        }

        fun obj(): Map<String, Any?> {
            val out = LinkedHashMap<String, Any?>()
            pos++ // consume {
            skipWhitespace()
            if (s[pos] == '}') {
                pos++
                return out
            }
            while (true) {
                skipWhitespace()
                val key = str()
                skipWhitespace()
                require(s[pos] == ':') { "expected ':' at $pos" }
                pos++
                out[key] = value()
                skipWhitespace()
                when (s[pos]) {
                    ',' -> pos++
                    '}' -> {
                        pos++
                        return out
                    }
                    else -> throw IllegalArgumentException("expected ',' or '}' at $pos")
                }
            }
        }

        fun arr(): List<Any?> {
            val out = mutableListOf<Any?>()
            pos++ // consume [
            skipWhitespace()
            if (s[pos] == ']') {
                pos++
                return out
            }
            while (true) {
                out.add(value())
                skipWhitespace()
                when (s[pos]) {
                    ',' -> pos++
                    ']' -> {
                        pos++
                        return out
                    }
                    else -> throw IllegalArgumentException("expected ',' or ']' at $pos")
                }
            }
        }

        fun str(): String {
            require(s[pos] == '"') { "expected string at $pos" }
            pos++
            val sb = StringBuilder()
            while (s[pos] != '"') {
                if (s[pos] == '\\') {
                    pos++
                    when (val e = s[pos]) {
                        'n' -> sb.append('\n')
                        't' -> sb.append('\t')
                        'r' -> sb.append('\r')
                        'b' -> sb.append('\b')
                        'f' -> sb.append('\u000C')
                        'u' -> {
                            sb.append(s.substring(pos + 1, pos + 5).toInt(16).toChar())
                            pos += 4
                        }
                        else -> sb.append(e)
                    }
                } else {
                    sb.append(s[pos])
                }
                pos++
            }
            pos++
            return sb.toString()
        }

        fun num(): Any {
            val start = pos
            if (s[pos] == '-') pos++
            while (pos < s.length && (s[pos].isDigit() || s[pos] in ".eE+-")) pos++
            val text = s.substring(start, pos)
            return if (text.any { it in ".eE" }) text.toDouble() else text.toLong()
        }
    }
}
