package com.perceptleap.android.composeprobe.editor

import org.json.JSONObject

internal data class EditorMessage(val id: String, val type: String, val payload: JSONObject)

internal class EditorWire(private val session: String) {
    private val validId = Regex("[a-zA-Z0-9-]{1,72}")
    private var transfer: Transfer? = null

    private data class Transfer(val id: String, val count: Int, val content: StringBuilder, var next: Int = 0)

    fun frame(id: String, type: String, payload: JSONObject): List<String>? {
        val raw = envelope(id, type, payload).toString()
        if (raw.length <= FRAME_SIZE) return listOf(raw)
        if (raw.length > MAX_TRANSFER) return null
        val pieces = mutableListOf<String>()
        var start = 0
        while (start < raw.length) {
            var end = (start + FRAME_SIZE).coerceAtMost(raw.length)
            if (end < raw.length && raw[end - 1].isHighSurrogate()) end -= 1
            pieces += raw.substring(start, end)
            start = end
        }
        return pieces.mapIndexed { index, piece ->
            envelope(id, "chunk", JSONObject().put("index", index).put("count", pieces.size).put("data", piece)).toString()
        }
    }

    private fun envelope(id: String, type: String, payload: JSONObject): JSONObject = JSONObject()
        .put("v", 1).put("session", session).put("id", id).put("type", type).put("payload", payload)

    private fun parse(raw: String): EditorMessage? {
        val value = runCatching { JSONObject(raw) }.getOrNull() ?: return null
        if (value.opt("v") != 1 || value.opt("session") != session) return null
        val id = value.opt("id") as? String ?: return null
        if (!validId.matches(id)) return null
        val type = value.opt("type") as? String ?: return null
        val payload = value.optJSONObject("payload") ?: return null
        return EditorMessage(id, type, payload)
    }

    /** Returns a full immutable frame. Large snapshot JSON is parsed by the caller off the main thread. */
    fun accept(raw: String): Frame? {
        if (raw.length > FRAME_SIZE * 6 + 512) return null
        val message = parse(raw) ?: return null
        if (message.type != "chunk") return Frame.Direct(message)

        val index = message.payload.opt("index") as? Int ?: return null
        val count = message.payload.opt("count") as? Int ?: return null
        val data = message.payload.opt("data") as? String ?: return null
        if (count !in 2..MAX_FRAMES || index !in 0 until count || data.length !in 1..FRAME_SIZE) return null
        if (index == 0) transfer = Transfer(message.id, count, StringBuilder())
        val pending = transfer ?: return null
        if (pending.id != message.id || pending.count != count || pending.next != index ||
            pending.content.length + data.length > MAX_TRANSFER) {
            transfer = null
            return null
        }
        pending.content.append(data)
        pending.next += 1
        if (pending.next != count) return null
        transfer = null
        return Frame.Chunked(message.id, pending.content)
    }

    fun decode(frame: Frame.Chunked): EditorMessage? = parse(frame.content.toString())
        ?.takeIf { it.id == frame.id && it.type == "checkpoint" }

    sealed interface Frame {
        data class Direct(val message: EditorMessage) : Frame
        data class Chunked(val id: String, val content: StringBuilder) : Frame
    }

    private companion object {
        const val FRAME_SIZE = 32_768
        const val MAX_TRANSFER = 32 * 1024 * 1024
        const val MAX_FRAMES = MAX_TRANSFER / (FRAME_SIZE - 1) + 1
    }
}
