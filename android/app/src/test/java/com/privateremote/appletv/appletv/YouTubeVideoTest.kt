package com.privateremote.appletv.appletv

import org.json.JSONObject
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test

class YouTubeVideoTest {
    private fun video(id: String, title: String, channel: String) =
        """{"videoRenderer":{"videoId":"$id","title":{"runs":[{"text":"$title"}]},"ownerText":{"runs":[{"text":"$channel"}]}}}"""

    private val answer = JSONObject("""{"contents":{"list":[{"items":[
        ${video("bbbbbbbbbbb", "Big Buck Bunny Clips | Butterfly Scene", "Film Clips")},
        ${video("aaaaaaaaaaa", "Highlights | Big Buck Bunny vs. The Squirrels", "Someone Else")},
        ${video("ccccccccccc", "Highlights | Big Buck Bunny vs. The Squirrels", "Blender Studio")}
    ]}]}}""")

    @Test fun `finds the video with the same title and channel`() =
        assertEquals("ccccccccccc", youTubeVideo(answer, "Highlights | Big Buck Bunny vs.  The Squirrels ", "blender studio"))

    @Test fun `takes nothing that is only similar`() {
        assertNull(youTubeVideo(answer, "Highlights | Big Buck Bunny", "Blender Studio"))
        assertNull(youTubeVideo(answer, "Big Buck Bunny Clips | Butterfly Scene", "Film"))
        assertNull(youTubeVideo(JSONObject(), "a", "b"))
    }
}
