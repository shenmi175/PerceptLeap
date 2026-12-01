package com.perceptleap.android.composeprobe.ui

enum class WorkspaceTab(val label: String) {
    Home("首页"),
    Library("知识库"),
    Search("搜索"),
    Profile("我的"),
}

enum class ThemeMode(val label: String) {
    System("跟随系统"),
    Light("浅色"),
    Dark("深色"),
}

enum class EntryKind(val label: String) {
    Note("笔记"),
    Notebook("笔记本"),
}

enum class LibrarySort(val label: String) {
    Recent("最近编辑"),
    Title("名称"),
}

data class WorkspaceEntry(
    val id: String,
    val kind: EntryKind,
    val title: String,
    val path: String? = null,
    val detail: String? = null,
    val tags: List<String> = emptyList(),
    val favorite: Boolean = false,
    val editable: Boolean = false,
    val icon: String? = null,
    val deletable: Boolean = false,
    val notebookId: String? = null,
)

data class WorkspaceReminder(
    val id: String,
    val noteId: String?,
    val title: String,
    val due: String? = null,
    val completed: Boolean = false,
)

data class LoginUiState(
    val busy: Boolean = false,
    val error: String? = null,
    val restoring: Boolean = false,
    val environmentLabel: String? = null,
)

data class HomeUiState(
    val name: String = "",
    val continueNote: WorkspaceEntry? = null,
    val recent: List<WorkspaceEntry> = emptyList(),
    val notebooks: List<WorkspaceEntry> = emptyList(),
    val favorites: List<WorkspaceEntry> = emptyList(),
    val reminders: List<WorkspaceReminder> = emptyList(),
    val loading: Boolean = false,
    val error: String? = null,
)

data class LibraryUiState(
    val title: String = "知识库",
    val path: List<WorkspaceEntry> = emptyList(),
    val items: List<WorkspaceEntry> = emptyList(),
    val sort: LibrarySort = LibrarySort.Recent,
    val canCreate: Boolean = true,
    val loading: Boolean = false,
    val error: String? = null,
)

data class SearchUiState(
    val query: String = "",
    val items: List<WorkspaceEntry> = emptyList(),
    val history: List<String> = emptyList(),
    val loading: Boolean = false,
    val error: String? = null,
    val submitted: Boolean = false,
    val scopes: List<WorkspaceEntry> = emptyList(),
    val recent: List<WorkspaceEntry> = emptyList(),
)

data class ProfileUiState(
    val name: String,
    val account: String?,
    val role: String? = null,
    val theme: ThemeMode = ThemeMode.System,
    val syncStatus: String = "已连接",
    val cachedCount: Int = 0,
    val draftCount: Int = 0,
    val version: String = "1.0.0",
    val favorites: List<WorkspaceEntry> = emptyList(),
    val recent: List<WorkspaceEntry> = emptyList(),
)

sealed interface WorkspaceAction {
    data class OpenEntry(val entry: WorkspaceEntry) : WorkspaceAction
    data class ShowActions(val entry: WorkspaceEntry) : WorkspaceAction
    data class ToggleFavorite(val entry: WorkspaceEntry) : WorkspaceAction
    data class QuickCreate(val parent: WorkspaceEntry? = null) : WorkspaceAction
    data object GoBack : WorkspaceAction
    data object Refresh : WorkspaceAction
    data class SubmitSearch(val query: String) : WorkspaceAction
    data object ClearSearchHistory : WorkspaceAction
    data class SetNotebookPinned(val entry: WorkspaceEntry) : WorkspaceAction
    data class SetTheme(val theme: ThemeMode) : WorkspaceAction
    data object RequestTrashList : WorkspaceAction
    data object RequestClearCache : WorkspaceAction
    data object RequestSignOut : WorkspaceAction
    data class SetSort(val sort: LibrarySort) : WorkspaceAction
    data class OpenReminder(val reminder: WorkspaceReminder) : WorkspaceAction
    data class CompleteReminder(val reminder: WorkspaceReminder) : WorkspaceAction
    data class Share(val entry: WorkspaceEntry) : WorkspaceAction
    data class RequestRename(val entry: WorkspaceEntry) : WorkspaceAction
    data class RequestMove(val entry: WorkspaceEntry) : WorkspaceAction
    data class RequestTrash(val entry: WorkspaceEntry) : WorkspaceAction
    data class Create(
        val kind: EntryKind,
        val title: String,
        val parent: WorkspaceEntry?,
    ) : WorkspaceAction
    data class Rename(val entry: WorkspaceEntry, val title: String) : WorkspaceAction
    data class Move(val entry: WorkspaceEntry, val destination: WorkspaceEntry?) : WorkspaceAction
    data class Trash(val entry: WorkspaceEntry) : WorkspaceAction
    data object ClearCache : WorkspaceAction
    data object SignOut : WorkspaceAction
}

sealed interface WorkspaceSheet {
    data class Create(
        val parent: WorkspaceEntry? = null,
        val destinations: List<WorkspaceEntry> = emptyList(),
        val busy: Boolean = false,
        val error: String? = null,
    ) : WorkspaceSheet

    data class EntryMenu(val entry: WorkspaceEntry) : WorkspaceSheet

    data class Rename(
        val entry: WorkspaceEntry,
        val busy: Boolean = false,
        val error: String? = null,
    ) : WorkspaceSheet

    data class Move(
        val entry: WorkspaceEntry,
        val destinations: List<WorkspaceEntry>,
        val busy: Boolean = false,
        val error: String? = null,
    ) : WorkspaceSheet

    data class Trash(
        val entry: WorkspaceEntry,
        val busy: Boolean = false,
        val error: String? = null,
    ) : WorkspaceSheet

    data object ClearCache : WorkspaceSheet
    data class SignOut(val draftCount: Int) : WorkspaceSheet
}
