package dev.atvremote.protocol

import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class JsonTest {
    @Test fun survivesTheTrip() {
        val value = mapOf("a" to listOf(1L, -2.5, true, null), "quote\"\\" to "line\nbreak \u00e9 \u0001", "empty" to emptyMap<String, Any>())
        assertEquals(value, Json.parse(Json.write(value)))
    }

    @Test fun refusesRubbishWithoutCrashing() {
        for (text in listOf("", "{", "[1,", "{\"a\":}", "\"open", "nope", "{} x", "[".repeat(100_000))) {
            assertFailsWith<IOException>(text.take(10)) { Json.parse(text) }
        }
    }
}
