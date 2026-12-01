package com.perceptleap.android.composeprobe.data

import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.concurrent.TimeUnit

class NotesApiTest {
    private val actor = ApiActor("user-1", "unit-test-token")

    @Test
    fun deployedSearchUsesPostAndReturnsOnlyServerResults() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(json("""{"data":[{"id":42,"title":"匹配标题","access":"Viewer","snippet":"授权摘要"}]}"""))
            val data = api(server).action(actor, "search", jsonOf("q" to "匹配")) as JSONArray
            val note = WireModel.note(data.getJSONObject(0))
            val request = server.takeRequest(2, TimeUnit.SECONDS)!!
            assertEquals("/api/notesWorkspace:search", request.path)
            assertEquals("POST", request.method)
            assertEquals("Bearer unit-test-token", request.getHeader("Authorization"))
            assertEquals("匹配", JSONObject(request.body.readUtf8()).getString("q"))
            assertEquals("42", note.id)
            assertEquals("授权摘要", note.snippet)
            assertFalse(note.access.canEdit)
        }
    }

    @Test
    fun conditionalSaveNeverRequestsOverwriteAndPreservesLegacyWireValue() = runBlocking {
        MockWebServer().use { server ->
            val blocks = """[{"id":"p-1","type":"paragraph","content":""}]"""
            val conflict = jsonOf(
                "code" to "NOTE_CONFLICT", "latestRevision" to 9,
                "latestNote" to jsonOf("id" to "42", "title" to "remote", "revision" to 9, "contentBlocks" to blocks),
            )
            server.enqueue(json(jsonOf("data" to conflict).toString()).setResponseCode(409))
            try {
                api(server).action(actor, "save", jsonOf(
                    "id" to "42", "expectedRevision" to 8,
                    "patch" to jsonOf("contentBlocks" to JSONArray(blocks), "content" to "local"),
                ))
                fail("Expected a revision conflict")
            } catch (failure: ConflictResponse) {
                assertEquals(409, failure.status)
                assertEquals(9L, failure.latestRevision)
                assertEquals(blocks, WireModel.note(failure.latest!!).contentBlocks)
            }
            val request = server.takeRequest(2, TimeUnit.SECONDS)!!
            val sent = JSONObject(request.body.readUtf8())
            assertEquals("/api/notesWorkspace:save", request.path)
            assertFalse(sent.has("force"))
            assertEquals(8L, sent.getLong("expectedRevision"))
            assertEquals("p-1", sent.getJSONObject("patch").getJSONArray("contentBlocks").getJSONObject(0).getString("id"))
        }
    }

    @Test
    fun credentialedRedirectStopsAtConfiguredOrigin() = runBlocking {
        MockWebServer().use { server ->
            MockWebServer().use { other ->
                server.enqueue(MockResponse().setResponseCode(307).setHeader("Location", other.url("/collect")))
                try {
                    api(server).action(actor, "visit", jsonOf("noteId" to "42"))
                    fail("Expected redirect rejection")
                } catch (failure: ApiException) {
                    assertEquals(307, failure.status)
                }
                assertEquals(0, other.requestCount)
                assertEquals(1, server.requestCount)
            }
        }
    }

    @Test
    fun reconciliationComparesBlockStructureInsteadOfEncodedKeyOrder() {
        val local = JSONArray("""[{"type":"table","props":{"a":1,"b":2},"rows":["first","second"]}]""")
        val equivalent = JSONArray("""[{"props":{"b":2,"a":1},"rows":["first","second"],"type":"table"}]""")
        val reorderedRows = JSONArray("""[{"type":"table","props":{"a":1,"b":2},"rows":["second","first"]}]""")
        assertTrue(sameJson(local, equivalent))
        assertFalse(sameJson(local, reorderedRows))
    }

    @Test
    fun lateUiRevisionsOnlyAdvanceAcrossVerifiedLocalSaves() {
        val first = null.extendOwnSave(base = 0, confirmed = 1)!!
        val second = first.extendOwnSave(base = 1, confirmed = 2)!!
        assertEquals(2L, second.promote(0))
        assertEquals(2L, second.promote(1))
        assertEquals(5L, second.promote(5))
        assertEquals(second, second.extendOwnSave(base = 1, confirmed = 4))
        val afterRemoteChange = second.extendOwnSave(base = 5, confirmed = 6)!!
        assertEquals(0L, afterRemoteChange.promote(0))
        assertEquals(6L, afterRemoteChange.promote(5))
    }

    private fun api(server: MockWebServer) =
        NotesApi(server.url("/").toString(), { it === actor }, allowInsecureLoopback = true)

    private fun json(body: String) = MockResponse().setHeader("Content-Type", "application/json").setBody(body)
}
