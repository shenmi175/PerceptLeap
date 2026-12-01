package com.perceptleap.android.composeprobe.data

import org.json.JSONArray
import org.json.JSONObject
import java.io.Closeable
import java.io.InputStream

enum class ThemeMode { System, Light, Dark }

enum class AccessLevel {
    Viewer, Commenter, Editor, Owner;

    val canEdit: Boolean get() = this == Editor || this == Owner
    val canManage: Boolean get() = this == Owner
}

data class Account(
    val id: String,
    val displayName: String,
    val roles: List<String> = emptyList(),
    val username: String? = null,
    val email: String? = null,
)

sealed interface SessionState {
    data object Restoring : SessionState
    data object SignedOut : SessionState
    data class SignedIn(val account: Account) : SessionState
    data class Locked(val accountId: String, val message: String) : SessionState
}

data class Attachment(
    val id: String,
    val title: String? = null,
    val filename: String? = null,
    val mimetype: String? = null,
    val url: String? = null,
    val size: Long? = null,
) {
    val displayName: String get() = title ?: filename ?: "附件"
}

/** The caller owns this stream. Closing it also releases the HTTP response. */
class AttachmentStream internal constructor(
    val stream: InputStream,
    val mimeType: String,
    val length: Long?,
    private val closeResponse: () -> Unit,
) : Closeable {
    override fun close() = closeResponse()
}

data class Notebook(
    val id: String,
    val title: String,
    val parentId: String? = null,
    val access: AccessLevel = AccessLevel.Viewer,
    val icon: String? = null,
    val sort: Int = 0,
    val isDefault: Boolean = false,
    val deletedAt: String? = null,
)

data class Note(
    val id: String,
    val title: String,
    val notebookId: String? = null,
    val parentId: String? = null,
    val revision: Long = 0,
    val content: String? = null,
    val contentBlocks: Any? = null,
    val status: String? = null,
    val tags: List<String> = emptyList(),
    val access: AccessLevel = AccessLevel.Viewer,
    val favorite: Boolean = false,
    val attachments: List<Attachment> = emptyList(),
    val snippet: String? = null,
    val icon: String? = null,
    val sort: Int = 0,
    val lastVisitedAt: String? = null,
    val updatedAt: String? = null,
    val createdAt: String? = null,
    val deletedAt: String? = null,
    val type: String? = null,
    val startDate: String? = null,
    val endDate: String? = null,
)

data class Workspace(val notes: List<Note>, val notebooks: List<Notebook>)

data class Reminder(
    val id: String,
    val noteId: String,
    val title: String,
    val dueAt: String,
    val completed: Boolean,
)

data class Dashboard(val reminders: List<Reminder>)

data class Draft(
    val noteId: String,
    val baseRevision: Long,
    val generation: Long,
    val patch: JSONObject,
)

sealed interface SaveResult {
    data class Saved(val note: Note) : SaveResult
    data object Pending : SaveResult
    data class Conflict(val latestNote: Note, val draft: Draft) : SaveResult
    data object Locked : SaveResult
    data class Failed(val message: String, val retryable: Boolean = false) : SaveResult
}

data class LocalUsage(val cachedNotes: Int, val drafts: Int, val cacheBytes: Long)

open class ApiException(
    val status: Int,
    message: String,
    val code: String? = null,
    cause: Throwable? = null,
) : Exception(message, cause)

class AttachmentLinkException(val attachment: Attachment, failure: ApiException) :
    ApiException(failure.status, "附件已上传，关联笔记失败。可重试关联。", failure.code, failure)

internal fun JSONObject.string(key: String): String? =
    opt(key)?.takeUnless { it === JSONObject.NULL }?.let { value ->
        when (value) {
            is String -> value.takeIf { it.isNotEmpty() }
            is Number -> value.toString()
            else -> null
        }
    }

internal fun JSONObject.requiredId(key: String = "id"): String =
    string(key) ?: throw ApiException(502, "服务器返回的记录缺少标识")

internal fun JSONObject.array(key: String): JSONArray = optJSONArray(key) ?: JSONArray()

internal inline fun <T> JSONArray.mapObjects(transform: (JSONObject) -> T): List<T> =
    (0 until length()).mapNotNull { optJSONObject(it)?.let(transform) }

internal fun jsonOf(vararg entries: Pair<String, Any?>): JSONObject =
    JSONObject().apply { entries.forEach { (key, value) -> put(key, value ?: JSONObject.NULL) } }

internal fun JSONObject.unwrap(): Any? = if (has("data")) opt("data") else this

internal object WireModel {
    fun account(raw: JSONObject): Account = Account(
        id = raw.requiredId(),
        displayName = raw.string("nickname") ?: raw.string("username") ?: raw.string("email") ?: "知识库账户",
        roles = raw.array("roles").mapObjects { it.string("name") }.filterNotNull(),
        username = raw.string("username"),
        email = raw.string("email"),
    )

    fun attachment(raw: JSONObject): Attachment = Attachment(
        id = raw.requiredId(),
        title = raw.string("title"),
        filename = raw.string("filename"),
        mimetype = raw.string("mimetype"),
        url = raw.string("url"),
        size = raw.optLong("size", -1).takeIf { it >= 0 },
    )

    fun notebook(raw: JSONObject): Notebook = Notebook(
        id = raw.requiredId(),
        title = raw.string("title") ?: "未命名笔记本",
        parentId = raw.string("parentId"),
        access = access(raw),
        icon = raw.string("icon"),
        sort = raw.optInt("sort"),
        isDefault = raw.optBoolean("isDefault"),
        deletedAt = raw.string("deletedAt"),
    )

    fun note(raw: JSONObject): Note {
        val state = raw.optJSONObject("userState")
        val tags = raw.array("tags")
        return Note(
            id = raw.requiredId(),
            title = raw.string("title") ?: "",
            notebookId = raw.string("notebookId"),
            parentId = raw.string("parentId"),
            revision = raw.optLong("revision"),
            content = raw.opt("content") as? String,
            contentBlocks = raw.opt("contentBlocks")?.takeUnless { it === JSONObject.NULL },
            status = raw.string("status"),
            tags = (0 until tags.length()).mapNotNull { tags.opt(it) as? String },
            access = access(raw),
            favorite = state?.optBoolean("favorite") ?: raw.optBoolean("favorite"),
            attachments = raw.array("attachments").mapObjects(::attachment),
            snippet = raw.string("snippet") ?: raw.string("excerpt"),
            icon = raw.string("icon"),
            sort = raw.optInt("sort"),
            lastVisitedAt = state?.string("lastVisitedAt") ?: raw.string("lastVisitedAt"),
            updatedAt = raw.string("updatedAt"),
            createdAt = raw.string("createdAt"),
            deletedAt = raw.string("deletedAt"),
            type = raw.string("type"),
            startDate = raw.string("startDate"),
            endDate = raw.string("endDate"),
        )
    }

    fun reminder(raw: JSONObject): Reminder = Reminder(
        id = raw.requiredId(),
        noteId = raw.requiredId("noteId"),
        title = raw.string("title") ?: "提醒",
        dueAt = raw.string("dueAt") ?: "",
        completed = raw.string("status") == "completed" || raw.optBoolean("completed"),
    )

    private fun access(raw: JSONObject): AccessLevel =
        AccessLevel.entries.firstOrNull { it.name.equals(raw.string("access"), ignoreCase = true) }
            ?: AccessLevel.Viewer
}
