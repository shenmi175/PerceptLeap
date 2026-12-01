package com.perceptleap.android.composeprobe.data

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

internal data class WorkerSave(val accountId: String, val noteId: String, val result: SaveResult)

class V1Repository(
    context: Context,
    baseUrl: String,
    private val allowInsecureLoopback: Boolean = false,
) {
    private val app = context.applicationContext
    private val sessionLock = Mutex()
    private val syncLocks = ConcurrentHashMap<String, Mutex>()
    @Volatile private var actor: ApiActor? = null
    private val api = NotesApi(baseUrl, ::isActive, allowInsecureLoopback)
    private val vault = SessionVault(app, api.origin)
    private val storage = LocalStore(app)
    private val settings = Settings(app)
    private val current = MutableStateFlow<SessionState>(SessionState.Restoring)
    private val completedWorkerSaves = MutableSharedFlow<WorkerSave>()
    val session: StateFlow<SessionState> = current.asStateFlow()
    val theme: Flow<ThemeMode> = settings.theme
    internal val workerSaves = completedWorkerSaves.asSharedFlow()

    suspend fun restoreSession(): SessionState = sessionLock.withLock {
        if (current.value is SessionState.SignedIn) return current.value
        val record = vault.read() ?: return SessionState.SignedOut.also { current.value = it }
        val token = record.token ?: return needsSignIn(record.accountId).also { current.value = it }
        try {
            val account = api.check(token)
            if (account.id != record.accountId) {
                vault.write(StoredSession(record.accountId, null))
                return needsSignIn(record.accountId).also { current.value = it }
            }
            activate(account, token)
            current.value
        } catch (failure: ApiException) {
            if (failure.status == 401 || failure.status == 403) vault.write(StoredSession(record.accountId, null))
            SessionState.Locked(record.accountId, failure.message.orEmpty()).also { current.value = it }
        }
    }

    suspend fun signIn(account: String, password: String): Account = sessionLock.withLock {
        if (actor != null) throw ApiException(409, "请先退出当前账户")
        val locked = current.value as? SessionState.Locked
        val token = api.signIn(account.trim(), password)
        val authenticated = api.check(token)
        if (locked != null && locked.accountId != authenticated.id) {
            bestEffortSignOut(token)
            throw ApiException(403, "请使用原账户重新登录，或先退出当前账户")
        }
        vault.write(StoredSession(authenticated.id, token))
        activate(authenticated, token)
        enqueue(scope(authenticated.id))
        authenticated
    }

    suspend fun signOut() {
        val previous = sessionLock.withLock {
            val prior = actor
            val retainedAccount = prior?.accountId ?: (current.value as? SessionState.Locked)?.accountId
            actor = null
            current.value = SessionState.SignedOut
            prior?.let(api::cancel)
            withContext(NonCancellable) {
                vault.write(null)
                if (retainedAccount != null) {
                    val scope = scope(retainedAccount)
                    WorkManager.getInstance(app).cancelUniqueWork(workerName(scope))
                    storage.clear(scope, noteKind)
                    storage.clear(scope, searchKind)
                }
            }
            prior
        }
        previous?.let { bestEffortSignOut(it.token) }
    }

    fun notebookPins(accountId: String) = settings.notebookPins(scope(accountId))
    suspend fun setNotebookPinned(id: String, pinned: Boolean) = withActor {
        settings.setNotebookPinned(scope(it.accountId), id, pinned)
    }

    suspend fun setTheme(theme: ThemeMode) = settings.setTheme(theme)

    suspend fun workspace(): Workspace = withActor(::loadWorkspace)

    private suspend fun loadWorkspace(active: ApiActor): Workspace {
        val data = api.action(active, "bootstrap").objectValue()
        return Workspace(data.array("notes").mapObjects(WireModel::note), data.array("notebooks").mapObjects(WireModel::notebook))
    }

    suspend fun dashboard(): Dashboard = withActor { active ->
        val data = api.action(active, "dashboard").objectValue()
        Dashboard(data.array("reminders").mapObjects(WireModel::reminder))
    }

    suspend fun search(query: String, remember: Boolean = true): List<Note> {
        val term = query.trim()
        if (term.isEmpty()) return emptyList()
        return withActor { active ->
            val matches = coroutineScope {
                val tagTerm = term.removePrefix("#").trim()
                // The deployed Postgres text search can miss tags stored in JSON arrays.
                val tags = async {
                    if (tagTerm.isEmpty()) return@async Result.success(emptyList<Note>())
                    try {
                        Result.success(loadWorkspace(active).notes.filter { note ->
                            note.tags.any { it.contains(tagTerm, ignoreCase = true) }
                        }.map { it.copy(snippet = null) })
                    } catch (failure: ApiException) {
                        Result.failure(failure)
                    }
                }
                val data = api.action(active, "search", jsonOf("q" to term)) as? JSONArray
                    ?: throw ApiException(502, "服务器未返回搜索结果")
                val textMatches = data.mapObjects(WireModel::note)
                val tagMatches = tags.await().getOrElse { failure ->
                    if (textMatches.isEmpty() || (failure as? ApiException)?.status in setOf(401, 403)) throw failure
                    emptyList()
                }
                (textMatches + tagMatches).distinctBy(Note::id)
            }
            ensureActive(active)
            val scope = scope(active.accountId)
            if (remember) storage.transaction {
                ensureActive(active)
                storage.write(scope, searchKind, term, jsonOf("query" to term))
                storage.trim(scope, searchKind, maxSearchHistory)
            }
            matches
        }
    }

    suspend fun searchHistory(): List<String> = withActor { active ->
        storage.readAll(scope(active.accountId), searchKind).mapNotNull { it.string("query") }
    }

    suspend fun clearSearchHistory() = withActor { active -> storage.clear(scope(active.accountId), searchKind) }

    suspend fun note(id: String): Note = withActor { active ->
        val raw = fetchNote(active, id)
        val remote = WireModel.note(raw)
        val scope = scope(active.accountId)
        val attempt = loadDraft(scope, id)?.inFlight
        if (attempt != null && remote.revision > attempt.baseRevision && matchesPatch(attempt, raw)) {
            acknowledge(active, scope, attempt, raw)
        }
        remote
    }

    suspend fun cachedNote(id: String): Note? = withActor { active ->
        storage.read(scope(active.accountId), noteKind, id)?.let(WireModel::note)
    }

    suspend fun localUsage(): LocalUsage = withActor { active -> storage.usage(scope(active.accountId)) }

    suspend fun clearCache() = withActor { active -> storage.clear(scope(active.accountId), noteKind) }

    suspend fun visit(id: String) {
        withActor { active -> api.action(active, "visit", jsonOf("noteId" to id)) }
    }

    suspend fun setFavorite(id: String, favorite: Boolean) {
        withActor { active -> api.action(active, "setState", jsonOf("noteId" to id, "favorite" to favorite)) }
    }

    suspend fun createNote(title: String, notebookId: String? = null, parentId: String? = null): Note =
        withActor { active ->
            val values = jsonOf("title" to title)
            if (notebookId != null) values.put("notebookId", notebookId)
            if (parentId != null) values.put("parentId", parentId)
            WireModel.note(api.action(active, "create", values).objectValue())
        }

    suspend fun createNotebook(title: String, parentId: String? = null): Notebook = withActor { active ->
        WireModel.notebook(api.action(active, "createNotebook", jsonOf("title" to title, "parentId" to parentId)).objectValue())
    }

    suspend fun renameNotebook(id: String, title: String): Notebook = withActor { active ->
        WireModel.notebook(api.action(active, "updateNotebook", jsonOf("id" to id, "title" to title)).objectValue())
    }

    suspend fun moveNotebook(id: String, parentId: String?): Notebook = withActor { active ->
        val values = jsonOf("id" to id, "parentId" to parentId, "sort" to 0)
        WireModel.notebook(api.action(active, "moveNotebook", values).objectValue())
    }

    suspend fun trashNotebook(id: String) {
        withActor { active ->
            val result = api.action(active, "trashNotebook", jsonOf("id" to id)).objectValue()
            val scope = scope(active.accountId)
            val noteIds = result.array("noteIds")
            for (index in 0 until noteIds.length()) {
                val noteId = noteIds.optString(index)
                if (noteId.isNotBlank()) storage.delete(scope, noteKind, noteId)
            }
        }
    }

    suspend fun restoreNotebook(id: String) {
        withActor { active -> api.action(active, "restoreNotebook", jsonOf("id" to id)) }
    }

    suspend fun listNotebookTrash(): List<Notebook> = withActor { active ->
        actionArray(active, "listNotebookTrash").mapObjects(WireModel::notebook)
    }

    suspend fun moveNote(id: String, notebookId: String, parentId: String? = null): Note = withActor { active ->
        val values = jsonOf("id" to id, "parentId" to parentId, "notebookId" to notebookId, "sort" to 0)
        val moved = api.action(active, "move", values).objectValue()
        ensureActive(active)
        storage.delete(scope(active.accountId), noteKind, id)
        WireModel.note(moved)
    }

    suspend fun trashNote(id: String) {
        withActor { active ->
            api.action(active, "trash", jsonOf("id" to id))
            storage.delete(scope(active.accountId), noteKind, id)
        }
    }

    suspend fun restoreNote(id: String): Note = withActor { active ->
        WireModel.note(api.action(active, "restore", jsonOf("id" to id)).objectValue())
    }

    suspend fun listTrash(): List<Note> = withActor { active -> actionArray(active, "listTrash").mapObjects(WireModel::note) }

    suspend fun completeReminder(id: String, completed: Boolean = true) {
        withActor { active -> api.action(active, "updateReminder", jsonOf("id" to id, "completed" to completed)) }
    }

    suspend fun draft(noteId: String): Draft? = withActor { active -> loadDraft(scope(active.accountId), noteId)?.draft }

    suspend fun checkpoint(noteId: String, baseRevision: Long, patch: JSONObject): Draft = withActor { active ->
        require(baseRevision >= 0)
        require(patch.length() > 0 && patch.keys().asSequence().all { it in patchFields })
        val scope = scope(active.accountId)
        val durable = storage.transaction {
            ensureActive(active)
            val previous = loadDraft(scope, noteId)
            val combined = merge(previous?.draft?.patch, patch)
            val draftBase = previous?.draft?.baseRevision ?: verifiedBase(scope, noteId, baseRevision)
            val draft = Draft(noteId, draftBase, (previous?.draft?.generation ?: 0) + 1, combined)
            persistDraft(scope, (previous ?: DraftRecord(draft)).copy(draft = draft))
            draft
        }
        if (isActive(active)) enqueue(scope)
        durable
    }

    suspend fun sync(noteId: String): SaveResult = withContext(Dispatchers.IO) {
        val active = actor ?: return@withContext SaveResult.Locked
        val scope = scope(active.accountId)
        lockFor(scope, noteId).withLock {
            try {
                ensuringActor(active) {
                    val candidate = loadDraft(scope, noteId) ?: return@ensuringActor noDraft(scope, noteId)
                    if (candidate.conflict != null) {
                        return@ensuringActor SaveResult.Conflict(WireModel.note(candidate.conflict), candidate.draft)
                    }
                    if (candidate.inFlight != null) {
                        val attempt = candidate.inFlight
                        val latest = fetchNote(active, noteId)
                        val remote = WireModel.note(latest)
                        if (!remote.access.canEdit) return@ensuringActor SaveResult.Locked
                        if (remote.revision != attempt.baseRevision) {
                            return@ensuringActor reconcile(active, scope, attempt, latest)
                        }
                        return@ensuringActor send(active, scope, attempt)
                    }
                    val attempt = storage.transaction {
                        ensureActive(active)
                        val record = loadDraft(scope, noteId) ?: return@transaction null
                        persistDraft(scope, record.copy(inFlight = record.draft))
                        record.draft
                    } ?: return@ensuringActor noDraft(scope, noteId)
                    send(active, scope, attempt)
                }
            } catch (failure: ApiException) {
                if (failure.status == 401 || failure.status == 403 || failure.status == 404 || !isActive(active)) {
                    if (failure.status == 403 || failure.status == 404) storage.delete(scope, noteKind, noteId)
                    SaveResult.Locked
                } else if (failure.code != "LOCAL_STORAGE" &&
                    (failure.status == 0 || failure.status == 429 || failure.status >= 500)) {
                    enqueue(scope)
                    SaveResult.Failed(failure.message.orEmpty(), retryable = true)
                } else if (failure.code == "LOCAL_STORAGE") {
                    SaveResult.Failed(failure.message.orEmpty())
                } else {
                    storage.transaction {
                        loadDraft(scope, noteId)?.let { persistDraft(scope, it.copy(inFlight = null)) }
                    }
                    SaveResult.Failed(failure.message.orEmpty())
                }
            }
        }
    }

    suspend fun discardDraft(noteId: String) = withActor { active ->
        val scope = scope(active.accountId)
        lockFor(scope, noteId).withLock { storage.delete(scope, draftKind, noteId) }
    }

    suspend fun saveDraftAsCopy(note: Note): Note = withActor { active ->
        val scope = scope(active.accountId)
        lockFor(scope, note.id).withLock {
            val draft = loadDraft(scope, note.id)?.draft ?: throw ApiException(404, "没有可另存的本地草稿")
            val values = jsonOf("title" to note.title, "content" to note.content,
                "contentBlocks" to note.contentBlocks, "status" to note.status, "tags" to JSONArray(note.tags),
                "icon" to note.icon, "type" to note.type, "startDate" to note.startDate, "endDate" to note.endDate)
            val clone = merge(values, draft.patch)
            clone.put("title", (clone.string("title") ?: note.title.ifBlank { "无标题" }) + "（冲突副本）")
            clone.put("notebookId", note.notebookId ?: JSONObject.NULL)
            clone.put("parentId", note.parentId ?: JSONObject.NULL)
            val copied = WireModel.note(api.action(active, "create", clone).objectValue())
            storage.transaction {
                ensureActive(active)
                if (loadDraft(scope, note.id)?.draft?.generation == draft.generation) {
                    storage.delete(scope, draftKind, note.id)
                }
            }
            copied
        }
    }

    suspend fun upload(noteId: String, uri: Uri): Attachment = withActor { active ->
        require(uri.scheme == "content") { "请选择 Android 文件选择器提供的文件" }
        val resolver = app.contentResolver
        val (name, size) = withContext(Dispatchers.IO) {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { rows ->
                if (!rows.moveToFirst()) return@use null
                val nameColumn = rows.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeColumn = rows.getColumnIndex(OpenableColumns.SIZE)
                val fileName = if (nameColumn >= 0) rows.getString(nameColumn) else null
                val fileSize = if (sizeColumn >= 0 && !rows.isNull(sizeColumn)) rows.getLong(sizeColumn).takeIf { it >= 0 } else null
                fileName to fileSize
            } ?: (null to null)
        }
        val fileName = name.orEmpty().filter { it >= ' ' && it != '/' && it != '\\' }.take(200).ifBlank { "attachment" }
        val attachment = api.upload(active, fileName, resolver.getType(uri), size) {
            resolver.openInputStream(uri) ?: throw IOException("Could not open attachment")
        }
        val scope = scope(active.accountId)
        withContext(NonCancellable) {
            storage.write(scope, uploadKind, attachmentKey(noteId, attachment.id), jsonOf(
                "noteId" to noteId, "id" to attachment.id, "filename" to attachment.filename, "title" to attachment.title,
                "size" to attachment.size, "mimetype" to attachment.mimetype,
            ))
        }
        try {
            link(active, noteId, attachment.id)
        } catch (failure: ApiException) {
            throw AttachmentLinkException(attachment, failure)
        }
    }

    suspend fun pendingAttachments(noteId: String): List<Attachment> = withActor { active ->
        storage.readAll(scope(active.accountId), uploadKind)
            .filter { it.string("noteId") == noteId }.map(WireModel::attachment)
    }

    suspend fun linkAttachment(noteId: String, attachmentId: String): Attachment =
        withActor { active -> link(active, noteId, attachmentId) }

    suspend fun download(noteId: String, attachmentId: String): AttachmentStream =
        withActor { active ->
            val stream = api.download(active, noteId, attachmentId)
            if (!isActive(active)) {
                stream.close()
                ensureActive(active)
            }
            stream
        }

    fun shareUrl(noteId: String): String = api.shareUrl(noteId)

    internal suspend fun resumeWork(scope: String): Boolean {
        if (restoreSession() !is SessionState.SignedIn) {
            val prior = vault.read()
            return prior?.token != null && scope == scope(prior.accountId)
        }
        val active = actor ?: return false
        if (scope != scope(active.accountId)) return false
        var retryNeeded = false
        for (key in storage.keys(scope, draftKind)) {
            if (!isActive(active)) return false
            val record = storage.readKey(scope, draftKind, key)?.let(::decodeDraft) ?: continue
            if (record.conflict != null) continue
            val noteId = record.draft.noteId
            val result = sync(noteId)
            if (!isActive(active)) return false
            when (result) {
                is SaveResult.Failed -> if (result.retryable) retryNeeded = true
                is SaveResult.Saved -> if (loadDraft(scope, noteId) != null) {
                    retryNeeded = true
                } else {
                    completedWorkerSaves.emit(WorkerSave(active.accountId, noteId, result))
                }
                is SaveResult.Conflict, SaveResult.Locked -> completedWorkerSaves.emit(WorkerSave(active.accountId, noteId, result))
                SaveResult.Pending -> Unit
            }
        }
        return retryNeeded
    }

    private suspend fun link(active: ApiActor, noteId: String, attachmentId: String): Attachment {
        val scope = scope(active.accountId)
        val prior = WireModel.note(fetchNote(active, noteId)).attachments.firstOrNull { it.id == attachmentId }
        val linked = prior ?: WireModel.attachment(
            api.action(active, "attach", jsonOf("noteId" to noteId, "attachmentId" to attachmentId)).objectValue(),
        )
        ensureActive(active)
        storage.delete(scope, uploadKind, attachmentKey(noteId, attachmentId))
        return linked
    }

    private suspend fun send(active: ApiActor, scope: String, attempt: Draft): SaveResult {
        ensureActive(active)
        val result = try {
            api.action(active, "save", jsonOf(
                "id" to attempt.noteId, "expectedRevision" to attempt.baseRevision, "patch" to attempt.patch,
            )).objectValue()
        } catch (conflict: ConflictResponse) {
            val latest = fetchNote(active, attempt.noteId)
            val remote = WireModel.note(latest)
            if (!remote.access.canEdit) return SaveResult.Locked
            return reconcile(active, scope, attempt, latest)
        }
        ensureActive(active)
        val note = result.optJSONObject("note") ?: throw ApiException(502, "服务器未返回保存后的笔记")
        val revision = result.optLong("revision", note.optLong("revision", -1))
        if (revision <= attempt.baseRevision || note.requiredId() != attempt.noteId) {
            throw ApiException(502, "服务器未返回有效的笔记修订版本")
        }
        note.put("revision", revision)
        acknowledge(active, scope, attempt, note, directSave = revision == attempt.baseRevision + 1)
        return SaveResult.Saved(WireModel.note(note))
    }

    private suspend fun reconcile(active: ApiActor, scope: String, attempt: Draft, latest: JSONObject): SaveResult {
        if (matchesPatch(attempt, latest)) {
            acknowledge(active, scope, attempt, latest)
            return SaveResult.Saved(WireModel.note(latest))
        }
        return storage.transaction {
            ensureActive(active)
            val record = loadDraft(scope, attempt.noteId) ?: return@transaction SaveResult.Pending
            persistDraft(scope, record.copy(inFlight = null, conflict = latest))
            SaveResult.Conflict(WireModel.note(latest), record.draft)
        }
    }

    private fun matchesPatch(attempt: Draft, note: JSONObject): Boolean =
        attempt.patch.keys().asSequence().all { key -> sameJson(attempt.patch.opt(key), note.opt(key)) }

    private suspend fun acknowledge(
        active: ApiActor,
        scope: String,
        attempt: Draft,
        note: JSONObject,
        directSave: Boolean = false,
    ) {
        storage.transaction {
            ensureActive(active)
            if (directSave) {
                val receipt = loadReceipt(scope, attempt.noteId).extendOwnSave(
                    attempt.baseRevision, note.getLong("revision"),
                )
                if (receipt != null) {
                    storage.write(scope, receiptKind, attempt.noteId, receipt.encode())
                    storage.trim(scope, receiptKind, maxCachedNotes)
                }
            }
            val record = loadDraft(scope, attempt.noteId) ?: return@transaction
            if (record.inFlight?.generation != attempt.generation) return@transaction
            if (record.draft.generation == attempt.generation) {
                storage.delete(scope, draftKind, attempt.noteId)
            } else {
                persistDraft(scope, record.copy(
                    draft = if (directSave) record.draft.copy(baseRevision = note.getLong("revision")) else record.draft,
                    inFlight = null,
                    conflict = null,
                ))
            }
            cache(scope, note)
        }
    }

    private suspend fun verifiedBase(scope: String, noteId: String, base: Long): Long =
        loadReceipt(scope, noteId)?.promote(base) ?: base

    private suspend fun loadReceipt(scope: String, noteId: String): OwnSaveReceipt? =
        storage.read(scope, receiptKind, noteId)?.let { raw ->
            OwnSaveReceipt(raw.getLong("baseRevision"), raw.getLong("confirmedRevision"))
        }

    private suspend fun fetchNote(active: ApiActor, id: String): JSONObject {
        val scope = scope(active.accountId)
        try {
            val raw = api.action(active, "get", query = mapOf("id" to id)).objectValue()
            if (raw.requiredId() != id) throw ApiException(502, "服务器返回了不同的笔记")
            storage.transaction {
                ensureActive(active)
                cache(scope, raw)
            }
            return raw
        } catch (failure: ApiException) {
            if (failure.status == 403 || failure.status == 404) storage.delete(scope, noteKind, id)
            throw failure
        }
    }

    private suspend fun cache(scope: String, raw: JSONObject) {
        storage.write(scope, noteKind, raw.requiredId(), raw)
        storage.trim(scope, noteKind, maxCachedNotes)
    }

    private suspend fun noDraft(scope: String, noteId: String): SaveResult =
        storage.read(scope, noteKind, noteId)?.let { SaveResult.Saved(WireModel.note(it)) } ?: SaveResult.Pending

    private suspend fun actionArray(active: ApiActor, action: String): JSONArray =
        api.action(active, action) as? JSONArray ?: throw ApiException(502, "服务器返回了不支持的列表")

    private fun activate(account: Account, token: String) {
        actor = ApiActor(account.id, token)
        current.value = SessionState.SignedIn(account)
    }

    private fun isActive(value: ApiActor): Boolean = actor === value

    private fun ensureActive(value: ApiActor) {
        if (!isActive(value)) throw ApiException(401, "账户已变更，请重新打开笔记")
    }

    private suspend fun <T> withActor(request: suspend (ApiActor) -> T): T = withContext(Dispatchers.IO) {
        val active = actor ?: throw ApiException(401, "请登录或重新验证账户")
        ensuringActor(active) { request(active) }
    }

    private suspend fun <T> ensuringActor(active: ApiActor, request: suspend () -> T): T {
        ensureActive(active)
        try {
            val result = request()
            ensureActive(active)
            return result
        } catch (failure: ApiException) {
            if (failure.status == 401) {
                withContext(NonCancellable) {
                    sessionLock.withLock {
                        if (isActive(active)) {
                            actor = null
                            current.value = needsSignIn(active.accountId)
                            api.cancel(active)
                            vault.write(StoredSession(active.accountId, null))
                        }
                    }
                }
            }
            throw failure
        }
    }

    private suspend fun bestEffortSignOut(token: String) {
        try {
            api.signOut(token)
        } catch (_: ApiException) {
            // The local encrypted session has already been revoked.
        }
    }

    private fun scope(accountId: String): String = hashKey(api.origin + "\n" + accountId)

    private fun lockFor(scope: String, noteId: String): Mutex = syncLocks.computeIfAbsent("$scope:$noteId") { Mutex() }

    private fun enqueue(scope: String) {
        WorkManager.getInstance(app).enqueueUniqueWork(
            workerName(scope), ExistingWorkPolicy.KEEP,
            OneTimeWorkRequestBuilder<DraftSyncWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setInputData(workDataOf("origin" to api.origin, "scope" to scope, "loopback" to allowInsecureLoopback))
                .setInitialDelay(5, TimeUnit.SECONDS)
                .build(),
        )
    }

    private suspend fun loadDraft(scope: String, noteId: String): DraftRecord? =
        storage.read(scope, draftKind, noteId)?.let(::decodeDraft)

    private suspend fun persistDraft(scope: String, record: DraftRecord) {
        storage.write(scope, draftKind, record.draft.noteId, jsonOf(
            "draft" to record.draft.encode(), "inFlight" to record.inFlight?.encode(), "conflict" to record.conflict,
        ))
    }

    private fun decodeDraft(raw: JSONObject): DraftRecord = DraftRecord(
        raw.optJSONObject("draft").objectValue().toDraft(),
        raw.optJSONObject("inFlight")?.toDraft(),
        raw.optJSONObject("conflict"),
    )

    private fun JSONObject.toDraft(): Draft = Draft(
        requiredId("noteId"), getLong("baseRevision"), getLong("generation"), getJSONObject("patch"),
    )

    private fun Draft.encode(): JSONObject =
        jsonOf("noteId" to noteId, "baseRevision" to baseRevision, "generation" to generation, "patch" to patch)

    private data class DraftRecord(val draft: Draft, val inFlight: Draft? = null, val conflict: JSONObject? = null)

    companion object {
        private const val noteKind = "note"
        private const val draftKind = "draft"
        private const val receiptKind = "own_save"
        private const val searchKind = "search"
        private const val uploadKind = "attachment"
        private const val maxCachedNotes = 30
        private const val maxSearchHistory = 20
        private val patchFields = setOf(
            "title", "content", "contentBlocks", "status", "tags", "icon", "cover",
            "layout", "type", "priority", "score", "startDate", "endDate",
        )
        private val instances = ConcurrentHashMap<String, V1Repository>()

        fun get(context: Context, baseUrl: String, allowInsecureLoopback: Boolean = false): V1Repository =
            instances.computeIfAbsent(baseUrl.trimEnd('/') + "|" + allowInsecureLoopback) {
                V1Repository(context.applicationContext, baseUrl, allowInsecureLoopback)
            }

        private fun needsSignIn(accountId: String) = SessionState.Locked(accountId, "请使用原账户重新登录以继续编辑")

        private fun workerName(scope: String): String = "perceptleap.sync.$scope"

        private fun attachmentKey(noteId: String, attachmentId: String): String = "$noteId\n$attachmentId"
    }
}

/** One contiguous run of direct, revision-checked saves made by this local account. */
internal data class OwnSaveReceipt(val baseRevision: Long, val confirmedRevision: Long) {
    fun promote(requested: Long): Long =
        if (requested >= baseRevision && requested < confirmedRevision) confirmedRevision else requested

    fun encode(): JSONObject = jsonOf("baseRevision" to baseRevision, "confirmedRevision" to confirmedRevision)
}

internal fun OwnSaveReceipt?.extendOwnSave(base: Long, confirmed: Long): OwnSaveReceipt? {
    if (confirmed != base + 1 || (this != null && confirmed <= confirmedRevision)) return this
    val first = if (this != null && confirmedRevision == base) baseRevision else base
    return OwnSaveReceipt(first, confirmed)
}

internal fun merge(previous: JSONObject?, patch: JSONObject): JSONObject =
    JSONObject(previous?.toString() ?: "{}").apply {
        for (key in patch.keys()) put(key, patch.get(key))
    }

internal fun sameJson(a: Any?, b: Any?): Boolean {
    if (a === JSONObject.NULL || a == null) return b === JSONObject.NULL || b == null
    if (a is JSONObject && b is JSONObject) {
        return a.length() == b.length() &&
            a.keys().asSequence().all { key -> b.has(key) && sameJson(a.opt(key), b.opt(key)) }
    }
    if (a is JSONArray && b is JSONArray) {
        return a.length() == b.length() && (0 until a.length()).all { sameJson(a.opt(it), b.opt(it)) }
    }
    if (a is Number && b is Number) {
        return a.toString().toBigDecimal().compareTo(b.toString().toBigDecimal()) == 0
    }
    return a == b
}
