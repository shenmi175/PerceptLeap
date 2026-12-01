package com.perceptleap.android.composeprobe

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.perceptleap.android.composeprobe.data.Account
import com.perceptleap.android.composeprobe.data.ApiException
import com.perceptleap.android.composeprobe.data.Attachment
import com.perceptleap.android.composeprobe.data.AttachmentLinkException
import com.perceptleap.android.composeprobe.data.Dashboard
import com.perceptleap.android.composeprobe.data.Draft
import com.perceptleap.android.composeprobe.data.LocalUsage
import com.perceptleap.android.composeprobe.data.Note
import com.perceptleap.android.composeprobe.data.SaveResult
import com.perceptleap.android.composeprobe.data.SessionState
import com.perceptleap.android.composeprobe.data.ThemeMode
import com.perceptleap.android.composeprobe.data.V1Repository
import com.perceptleap.android.composeprobe.data.Workspace
import com.perceptleap.android.composeprobe.editor.EditorAsset
import com.perceptleap.android.composeprobe.editor.EditorAttachment
import com.perceptleap.android.composeprobe.editor.EditorCheckpoint
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

internal data class WorkspaceState(
    val workspace: Workspace? = null,
    val dashboard: Dashboard? = null,
    val loading: Boolean = false,
    val error: String? = null,
    val loginBusy: Boolean = false,
    val loginError: String? = null,
    val query: String = "",
    val searchResults: List<Note> = emptyList(),
    val searchHistory: List<String> = emptyList(),
    val searchLoading: Boolean = false,
    val searchError: String? = null,
    val searchSubmitted: Boolean = false,
    val usage: LocalUsage = LocalUsage(0, 0, 0),
)

internal data class DocumentState(
    val id: String,
    val epoch: Long,
    val note: Note? = null,
    val title: String = "",
    val initialContent: String? = null,
    val initialBlocks: String? = null,
    val loading: Boolean = true,
    val error: String? = null,
    val saveLabel: String = "已同步",
    val canRetry: Boolean = false,
    val conflict: SaveResult.Conflict? = null,
)

internal class WorkspaceViewModel(application: Application) : AndroidViewModel(application) {
    private data class EditLease(val account: String, val noteId: String, var revision: Long, val canEdit: Boolean)
    val serviceOrigin = requireNotNull(ServiceAddress.read(application))
    val repository = V1Repository.get(application, serviceOrigin)
    val session = repository.session
    val theme = repository.theme.stateIn(
        viewModelScope, SharingStarted.Eagerly, ThemeMode.System,
    )

    private val _workspace = MutableStateFlow(WorkspaceState())
    val workspace = _workspace.asStateFlow()
    private val _document = MutableStateFlow<DocumentState?>(null)
    val document = _document.asStateFlow()
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 3)
    val messages = _messages.asSharedFlow()

    private val navigation = application.getSharedPreferences("account_navigation_" + com.perceptleap.android.composeprobe.data.hashKey(serviceOrigin), 0)
    private var searchJob: Job? = null
    private var workspaceJob: Job? = null
    private var documentJob: Job? = null
    private val saveJobs = mutableMapOf<String, Job>()
    private var epoch = 0L
    private var accountId: String? = null
    private var resumeConsumed = false
    private val stagedAttachments = mutableMapOf<Pair<String, Uri>, Attachment>()
    private val editorLeases = mutableMapOf<Long, EditLease>()

    init {
        viewModelScope.launch {
            session.collect { state ->
                when (state) {
                    is SessionState.SignedIn -> {
                        if (accountId != state.account.id) {
                            clearVisibleState()
                            accountId = state.account.id
                        }
                        refresh()
                        refreshLocal()
                    }
                    SessionState.SignedOut, is SessionState.Locked -> {
                        clearVisibleState()
                        accountId = null
                    }
                    SessionState.Restoring -> Unit
                }
            }
        }
        viewModelScope.launch {
            repository.workerSaves.collect { update ->
                val opened = _document.value ?: return@collect
                if (update.accountId != accountId || opened.id != update.noteId) return@collect
                val currentNote = opened.note ?: return@collect
                if (update.result is SaveResult.Saved &&
                    (opened.saveLabel == "编辑中" || currentNote.revision > update.result.note.revision)
                ) return@collect
                if (saveJobs[update.noteId]?.isActive == true && update.result != SaveResult.Locked) return@collect
                applySaveResult(update.noteId, update.result)
                refreshLocal()
            }
        }
        viewModelScope.launch { repository.restoreSession() }
    }

    fun signIn(account: String, password: String) {
        if (_workspace.value.loginBusy) return
        _workspace.update { it.copy(loginBusy = true, loginError = null) }
        viewModelScope.launch {
            try {
                repository.signIn(account, password)
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                _workspace.update { it.copy(loginError = failure.userMessage("登录失败")) }
            } finally {
                _workspace.update { it.copy(loginBusy = false) }
            }
        }
    }

    suspend fun signOut() {
        withContext(NonCancellable) {
            val nextAccount = accountId ?: (session.value as? SessionState.Locked)?.accountId
            repository.signOut()
            if (nextAccount != null) navigation.edit().remove(resumeKey(nextAccount)).apply()
            withContext(Dispatchers.IO) {
                val cache = getApplication<Application>().cacheDir
                File(cache, "shared-attachments").deleteRecursively()
                File(cache, "editor-media").deleteRecursively()
            }
        }
    }

    fun retrySession() {
        if (_workspace.value.loginBusy) return
        _workspace.update { it.copy(loginBusy = true, loginError = null) }
        viewModelScope.launch {
            try {
                repository.restoreSession()
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                _workspace.update { it.copy(loginError = failure.userMessage("无法恢复会话")) }
            } finally {
                _workspace.update { it.copy(loginBusy = false) }
            }
        }
    }

    fun leaveLockedSession() {
        viewModelScope.launch { signOut() }
    }

    fun takeResumeNote(account: Account): String? {
        if (resumeConsumed) return null
        resumeConsumed = true
        return navigation.getString(resumeKey(account.id), null)
    }

    fun clearResumeNote() {
        accountId?.let { navigation.edit().remove(resumeKey(it)).apply() }
    }

    private fun resumeKey(id: String) = "active:" + id

    fun editorScroll(id: String): Double = accountId?.let { account ->
        navigation.getFloat("scroll:" + account + ":" + id, 0f).toDouble()
    } ?: 0.0

    fun rememberEditorScroll(id: String, expectedEpoch: Long, offset: Double) {
        val account = accountId ?: return
        if (_document.value?.epoch != expectedEpoch || !offset.isFinite() || offset < 0.0) return
        navigation.edit().putFloat("scroll:" + account + ":" + id, offset.toFloat()).apply()
    }

    fun refresh() {
        val account = accountId ?: return
        if (workspaceJob?.isActive == true) return
        workspaceJob = viewModelScope.launch {
            _workspace.update { it.copy(loading = true, error = null) }
            try {
                val workspace = repository.workspace()
                if (accountId == account) _workspace.update { it.copy(workspace = workspace) }
                val dashboard = runCatching { repository.dashboard() }.getOrNull()
                if (accountId == account && dashboard != null) {
                    _workspace.update { it.copy(dashboard = dashboard) }
                }
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                if (accountId == account) _workspace.update { it.copy(error = failure.userMessage("无法加载知识库")) }
            } finally {
                if (accountId == account) _workspace.update { it.copy(loading = false) }
            }
        }
    }

    fun refreshLocal() {
        val account = accountId ?: return
        viewModelScope.launch {
            val usage = runCatching { repository.localUsage() }.getOrNull()
            val history = runCatching { repository.searchHistory() }.getOrNull()
            if (accountId == account) _workspace.update {
                it.copy(usage = usage ?: it.usage, searchHistory = history ?: it.searchHistory)
            }
        }
    }

    fun changeQuery(query: String) {
        searchJob?.cancel()
        _workspace.update {
            it.copy(query = query, searchLoading = false, searchSubmitted = false, searchError = null, searchResults = emptyList())
        }
        if (query.isNotBlank()) {
            searchJob = viewModelScope.launch {
                delay(350)
                runSearch(query, remember = false)
            }
        }
    }

    fun search(query: String) {
        searchJob?.cancel()
        searchJob = viewModelScope.launch { runSearch(query, remember = true) }
    }

    private suspend fun runSearch(query: String, remember: Boolean) {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) { changeQuery(""); return }
        val account = accountId ?: return
        _workspace.update {
            it.copy(query = query, searchLoading = true, searchSubmitted = true, searchError = null, searchResults = emptyList())
        }
        try {
            val results = repository.search(trimmed, remember)
            if (accountId == account && _workspace.value.query == query) {
                _workspace.update { it.copy(searchResults = results, searchLoading = false) }
                if (remember) refreshLocal()
            }
        } catch (failure: Exception) {
            if (failure is CancellationException) throw failure
            if (accountId == account && _workspace.value.query == query) {
                _workspace.update { it.copy(searchError = failure.userMessage("搜索失败"), searchLoading = false) }
            }
        }
    }

    fun openDocument(id: String, force: Boolean = false) {
        val account = accountId ?: return
        if (!force && _document.value?.id == id && _document.value?.note != null) return
        _document.value?.epoch?.let(::expireLease)
        documentJob?.cancel()
        val request = ++epoch
        _document.value = DocumentState(id, request)
        documentJob = viewModelScope.launch {
            try {
                val note = try {
                    repository.note(id)
                } catch (failure: ApiException) {
                    if (failure.status !in setOf(0, 408, 502, 503, 504)) throw failure
                    repository.cachedNote(id) ?: throw failure
                }
                val draft = repository.draft(id)
                if (_document.value?.epoch != request || accountId != account) return@launch
                setDocument(note, draft, request)
                navigation.edit().putString(resumeKey(account), id).apply()
                repository.visit(id)
                if (accountId == account) {
                    val timestamp = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply {
                        timeZone = TimeZone.getTimeZone("UTC")
                    }.format(Date())
                    upsertNote(note.copy(lastVisitedAt = timestamp))
                }
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                _document.update {
                    if (it?.epoch == request && it.note == null) {
                        it.copy(loading = false, error = failure.userMessage("无法打开笔记"))
                    } else it
                }
            }
        }
    }

    private fun setDocument(note: Note, draft: Draft?, request: Long) {
        val editableDraft = draft?.takeIf { note.access.canEdit }
        val patch = editableDraft?.patch
        val conflict = editableDraft?.takeIf { it.baseRevision != note.revision }?.let { SaveResult.Conflict(note, it) }
        accountId?.let { editorLeases[request] = EditLease(it, note.id, note.revision, note.access.canEdit) }
        _document.value = DocumentState(
            id = note.id,
            epoch = request,
            note = note,
            title = patch?.opt("title") as? String ?: note.title,
            initialContent = patch?.opt("content") as? String ?: note.content,
            initialBlocks = (patch?.opt("contentBlocks") ?: note.contentBlocks)?.toString(),
            loading = false,
            saveLabel = when {
                conflict != null -> "有版本冲突"
                editableDraft != null -> "已恢复本机草稿"
                !note.access.canEdit -> "只读"
                else -> "已同步"
            },
            canRetry = editableDraft != null && conflict == null,
            conflict = conflict,
        )
    }

    fun closeDocument() {
        clearResumeNote()
        _document.value?.epoch?.let(::expireLease)
    }

    private fun expireLease(epoch: Long) {
        // The detached editor may finish its final checkpoint during the exit transition.
        viewModelScope.launch { delay(5_000); editorLeases.remove(epoch) }
    }

    fun titleChanged(title: String) {
        val displayed = _document.value ?: return
        if (displayed.note?.access?.canEdit != true) return
        _document.update { it?.takeIf { doc -> doc.epoch == displayed.epoch }?.copy(title = title) ?: it }
        viewModelScope.launch {
            try {
                persist(displayed, JSONObject().put("title", title))
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                checkpointFailed(displayed, failure)
            }
        }
    }

    suspend fun checkpoint(expectedEpoch: Long, checkpoint: EditorCheckpoint) {
        val lease = editorLeases[expectedEpoch]?.takeIf {
            it.noteId == checkpoint.noteId && it.account == accountId && it.canEdit
        }
            ?: throw IllegalStateException("本编辑会话已结束")
        try {
            val patch = withContext(Dispatchers.Default) {
                JSONObject()
                    .put("contentBlocks", JSONArray(checkpoint.contentBlocksJson))
                    .put("content", checkpoint.content)
            }
            viewModelScope.async { persistAt(checkpoint.noteId, expectedEpoch, lease.revision, patch) }.await()
        } catch (failure: Exception) {
            if (failure is CancellationException) throw failure
            _document.value?.takeIf { it.epoch == expectedEpoch }?.let { checkpointFailed(it, failure) }
            throw failure
        }
    }

    fun markDirty(expectedEpoch: Long) {
        _document.update { doc ->
            if (doc?.epoch == expectedEpoch && doc.conflict == null) doc.copy(saveLabel = "编辑中", canRetry = false) else doc
        }
    }

    private suspend fun persist(displayed: DocumentState, patch: JSONObject) {
        val live = _document.value?.takeIf { it.epoch == displayed.epoch }
        val note = live?.note ?: displayed.note ?: return
        if (!note.access.canEdit) return
        persistAt(note.id, displayed.epoch, note.revision, patch)
    }

    private suspend fun persistAt(noteId: String, expectedEpoch: Long, revision: Long, patch: JSONObject) {
        val lease = editorLeases[expectedEpoch] ?: error("本编辑会话已结束")
        check(lease.account == accountId && lease.noteId == noteId && lease.canEdit) { "本编辑会话已失效" }
        repository.checkpoint(noteId, maxOf(revision, lease.revision), patch)
        _document.update {
            if (it?.epoch == expectedEpoch && it.conflict == null) it.copy(saveLabel = "草稿已保留", canRetry = false) else it
        }
        if (_document.value?.takeIf { it.epoch == expectedEpoch }?.conflict == null) scheduleSync(noteId)
        refreshLocal()
    }

    fun saveProperties(status: String?, tags: List<String>) {
        val displayed = _document.value ?: return
        viewModelScope.launch {
            try {
                val patch = JSONObject().put("tags", JSONArray(tags))
                if (status != null) patch.put("status", status)
                persist(displayed, patch)
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                checkpointFailed(displayed, failure)
            }
        }
    }

    fun retrySave() {
        _document.value?.id?.let { scheduleSync(it, immediate = true) }
    }

    private fun scheduleSync(noteId: String, immediate: Boolean = false) {
        if (saveJobs[noteId]?.isActive == true) return
        val account = accountId ?: return
        saveJobs[noteId] = viewModelScope.launch {
            if (!immediate) delay(700)
            while (accountId == account) {
                _document.update { if (it?.id == noteId) it.copy(saveLabel = "同步中", canRetry = false) else it }
                val result = try {
                    repository.sync(noteId)
                } catch (failure: Exception) {
                    if (failure is CancellationException) throw failure
                    SaveResult.Failed(failure.userMessage("同步失败"))
                }
                if (accountId != account) break
                val hasNewerDraft = result is SaveResult.Saved && repository.draft(noteId) != null
                applySaveResult(noteId, result, hasNewerDraft)
                if (!hasNewerDraft) break
                delay(650)
            }
            refreshLocal()
        }
    }

    private fun applySaveResult(noteId: String, result: SaveResult, hasNewerDraft: Boolean = false) {
        if (result is SaveResult.Saved) {
            editorLeases.values.filter { it.noteId == noteId && it.account == accountId }.forEach { it.revision = result.note.revision }
            upsertNote(result.note)
        } else if (result is SaveResult.Locked) {
            editorLeases.entries.removeAll { it.value.noteId == noteId }
        }
        _document.update { state ->
            if (state?.id != noteId) return@update state
            when (result) {
                is SaveResult.Saved -> state.copy(
                    note = result.note, saveLabel = if (hasNewerDraft) "草稿已保留" else "已同步",
                    canRetry = false, conflict = null,
                )
                is SaveResult.Conflict -> state.copy(saveLabel = "有版本冲突", canRetry = false, conflict = result)
                SaveResult.Pending -> state.copy(saveLabel = "草稿已保留 · 等待同步", canRetry = true)
                SaveResult.Locked -> state.copy(note = null, loading = false, error = "访问已锁定，请重新验证权限", canRetry = false)
                is SaveResult.Failed -> state.copy(saveLabel = result.message, canRetry = true)
            }
        }
    }

    private fun checkpointFailed(displayed: DocumentState, failure: Exception) {
        _document.update {
            if (it?.epoch == displayed.epoch) {
                it.copy(saveLabel = failure.userMessage("草稿写入失败"), canRetry = true)
            } else it
        }
    }

    suspend fun loadServerVersion() {
        val displayed = _document.value ?: return
        val conflict = displayed.conflict ?: return
        editorLeases.remove(displayed.epoch)
        repository.discardDraft(displayed.id)
        setDocument(conflict.latestNote, null, ++epoch)
        refreshLocal()
    }

    suspend fun saveConflictAsCopy(): Note? {
        val displayed = _document.value ?: return null
        val original = displayed.note ?: return null
        val copy = repository.saveDraftAsCopy(original)
        upsertNote(copy)
        refreshLocal()
        return copy
    }

    suspend fun renameNote(id: String, title: String) {
        val original = repository.note(id)
        repository.checkpoint(id, original.revision, JSONObject().put("title", title))
        val result = repository.sync(id)
        applySaveResult(id, result)
        if (result !is SaveResult.Saved) {
            throw ApiException(409, "改名草稿已保留，请打开笔记继续处理")
        }
    }

    suspend fun changeFavorite(id: String, value: Boolean) {
        repository.setFavorite(id, value)
        _document.update { doc ->
            if (doc?.id == id) doc.copy(note = doc.note?.copy(favorite = value)) else doc
        }
        _workspace.update { current ->
            current.copy(workspace = current.workspace?.let { existing ->
                existing.copy(notes = existing.notes.map { if (it.id == id) it.copy(favorite = value) else it })
            })
        }
    }

    fun upsertNote(note: Note) {
        _workspace.update { state ->
            state.copy(workspace = state.workspace?.let { data ->
                data.copy(notes = data.notes.filterNot { it.id == note.id } + note)
            })
        }
    }

    suspend fun upload(id: String, uri: Uri): EditorAttachment {
        val key = id to uri
        val attachment = try {
            stagedAttachments[key]?.let { repository.linkAttachment(id, it.id) } ?: repository.upload(id, uri)
        } catch (failure: AttachmentLinkException) {
            stagedAttachments[key] = failure.attachment
            throw failure
        }
        stagedAttachments.remove(key)
        updateAttachment(id, attachment)
        return attachment.asEditorAttachment(id)
    }

    suspend fun linkPendingAttachment(id: String, attachmentId: String) {
        val attached = repository.linkAttachment(id, attachmentId)
        stagedAttachments.entries.removeAll { it.key.first == id && it.value.id == attachmentId }
        updateAttachment(id, attached)
    }

    private fun updateAttachment(id: String, attachment: Attachment) {
        _document.update { doc ->
            if (doc?.id == id) {
                doc.copy(note = doc.note?.let { note ->
                    note.copy(attachments = note.attachments.filterNot { it.id == attachment.id } + attachment)
                })
            } else doc
        }
    }

    suspend fun resolveAttachment(id: String, reference: String): EditorAsset? {
        val attachmentId = authorizedAttachmentId(id, reference) ?: return null
        val downloaded = repository.download(id, attachmentId)
        return withContext(Dispatchers.IO) {
            val directory = File(getApplication<Application>().cacheDir, "editor-media")
            directory.mkdirs()
            val file = File.createTempFile("attachment-", ".bin", directory)
            try {
                downloaded.use { response ->
                    file.outputStream().use { out ->
                        val buffer = ByteArray(32 * 1024)
                        var size = 0L
                        while (true) {
                            val count = response.stream.read(buffer)
                            if (count < 0) break
                            size += count
                            check(size <= 100L * 1024 * 1024) { "附件超过大小限制" }
                            out.write(buffer, 0, count)
                        }
                    }
                    EditorAsset(file = file, mimeType = response.mimeType)
                }
            } catch (failure: Exception) {
                file.delete()
                throw failure
            }
        }
    }

    suspend fun downloadForViewer(id: String, reference: String): Pair<File, String>? {
        val asset = resolveAttachment(id, reference) ?: return null
        return withContext(Dispatchers.IO) {
            try {
                val dir = File(getApplication<Application>().cacheDir, "shared-attachments")
                dir.mkdirs()
                val idOfAttachment = authorizedAttachmentId(id, reference)
                val name = _document.value?.note?.attachments?.find { it.id == idOfAttachment }?.displayName
                    ?.substringAfterLast('/')?.substringAfterLast('\\')?.filterNot { it.isISOControl() }?.take(110)
                    ?.takeIf { it.isNotBlank() && it != "." && it != ".." } ?: "attachment"
                val nameDir = File(dir, asset.file.nameWithoutExtension)
                nameDir.mkdirs()
                asset.file.copyTo(File(nameDir, name), overwrite = true) to asset.mimeType
            } finally {
                asset.file.delete()
            }
        }
    }

    private fun authorizedAttachmentId(noteId: String, reference: String): String? {
        val uri = Uri.parse(if (reference.startsWith("/api/notesWorkspace:download?")) serviceOrigin + reference else reference)
        val origin = Uri.parse(serviceOrigin)
        if (uri.isAbsolute && (uri.scheme != origin.scheme || uri.host != origin.host || uri.port != origin.port)) return null
        if (!uri.isHierarchical || uri.path != "/api/notesWorkspace:download") return null
        if (uri.getQueryParameter("noteId") != noteId) return null
        return uri.getQueryParameter("id")?.takeIf { it.isNotBlank() && it.length <= 180 }
    }

    fun showMessage(message: String) { _messages.tryEmit(message) }

    private fun clearVisibleState() {
        searchJob?.cancel()
        workspaceJob?.cancel()
        documentJob?.cancel()
        saveJobs.values.forEach { it.cancel() }
        saveJobs.clear()
        stagedAttachments.clear()
        editorLeases.clear()
        _workspace.value = WorkspaceState()
        _document.value = null
        resumeConsumed = false
    }
}

internal fun Attachment.asEditorAttachment(noteId: String): EditorAttachment {
    val url = "/api/notesWorkspace:download?noteId=" + Uri.encode(noteId) + "&id=" + Uri.encode(id) + "&download=0"
    return EditorAttachment(url, displayName, mimetype ?: "application/octet-stream")
}

internal fun Exception.userMessage(fallback: String): String =
    if (this is ApiException) message ?: fallback else fallback
