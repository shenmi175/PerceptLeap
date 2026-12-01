package com.perceptleap.android.composeprobe

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedContentTransitionScope.SlideDirection
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.structuralEqualityPolicy
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.perceptleap.android.composeprobe.data.Account
import com.perceptleap.android.composeprobe.data.ApiException
import com.perceptleap.android.composeprobe.data.Note
import com.perceptleap.android.composeprobe.data.Notebook
import com.perceptleap.android.composeprobe.data.SaveResult
import com.perceptleap.android.composeprobe.data.SessionState
import com.perceptleap.android.composeprobe.data.ThemeMode
import com.perceptleap.android.composeprobe.data.Workspace
import com.perceptleap.android.composeprobe.editor.EditorDocument
import com.perceptleap.android.composeprobe.editor.EditorSaveUi
import com.perceptleap.android.composeprobe.ui.AppTopBar
import com.perceptleap.android.composeprobe.ui.EntryKind
import com.perceptleap.android.composeprobe.ui.HomeScreen
import com.perceptleap.android.composeprobe.ui.HomeUiState
import com.perceptleap.android.composeprobe.ui.LibraryScreen
import com.perceptleap.android.composeprobe.ui.LibrarySort
import com.perceptleap.android.composeprobe.ui.LibraryUiState
import com.perceptleap.android.composeprobe.ui.LoginScreen
import com.perceptleap.android.composeprobe.ui.LoginUiState
import com.perceptleap.android.composeprobe.ui.PerceptLeapTheme
import com.perceptleap.android.composeprobe.ui.ProfileScreen
import com.perceptleap.android.composeprobe.ui.ProfileUiState
import com.perceptleap.android.composeprobe.ui.SearchScreen
import com.perceptleap.android.composeprobe.ui.SearchUiState
import com.perceptleap.android.composeprobe.ui.ThemeMode as UiTheme
import com.perceptleap.android.composeprobe.ui.WorkspaceAction
import com.perceptleap.android.composeprobe.ui.WorkspaceEntry
import com.perceptleap.android.composeprobe.ui.WorkspaceReminder
import com.perceptleap.android.composeprobe.ui.WorkspaceScaffold
import com.perceptleap.android.composeprobe.ui.WorkspaceSheet
import com.perceptleap.android.composeprobe.ui.WorkspaceSheets
import com.perceptleap.android.composeprobe.ui.WorkspaceTab
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.text.Collator
import java.util.Locale

private const val homeRoute = "home"
private const val libraryRoute = "library"
private const val folderRoute = "library/{folderId}"
private const val searchRoute = "search"
private const val profileRoute = "profile"
private const val noteRoute = "note/{noteId}?edit={edit}"

internal interface HomePresentation {
    val themeOverride: UiTheme?

    @Composable
    fun Content(
        state: HomeUiState,
        updatedAt: Map<String, String?>,
        onTabSelected: (WorkspaceTab) -> Unit,
        onAction: (WorkspaceAction) -> Unit,
    )
}

open class MainActivity : ComponentActivity() {
    internal open val homePresentation: HomePresentation? get() = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (BuildConfig.DEBUG && BuildConfig.FLAVOR == "staging") {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        val presentation = homePresentation
        setContent {
            var origin by remember { mutableStateOf(ServiceAddress.read(this)) }
            if (origin == null) {
                PerceptLeapTheme(UiTheme.System) {
                    ServiceAddressScreen { value ->
                        if (kotlinx.coroutines.withContext(Dispatchers.IO) { ServiceAddress.write(this@MainActivity, value) }) {
                            origin = value
                            true
                        } else false
                    }
                }
                return@setContent
            }
            val model: WorkspaceViewModel = viewModel()
            val session by model.session.collectAsStateWithLifecycle()
            val theme by model.theme.collectAsStateWithLifecycle()
            val systemDark = isSystemInDarkTheme()
            val effectiveTheme = presentation?.themeOverride ?: UiTheme.valueOf(theme.name)
            val dark = effectiveTheme == UiTheme.Dark || (effectiveTheme == UiTheme.System && systemDark)
            SideEffect {
                WindowCompat.getInsetsController(window, window.decorView).apply {
                    isAppearanceLightStatusBars = !dark
                    isAppearanceLightNavigationBars = !dark
                }
            }

            PerceptLeapTheme(effectiveTheme) {
                Box(Modifier.fillMaxSize().testSemantics()) {
                when (val current = session) {
                    is SessionState.SignedIn -> key(current.account.id) {
                        WorkspaceNavigation(current.account, model, effectiveTheme, dark, presentation)
                    }
                    else -> {
                        val state by model.workspace.collectAsStateWithLifecycle()
                        LoginScreen(
                            state = LoginUiState(
                                busy = state.loginBusy,
                                error = state.loginError ?: (current as? SessionState.Locked)?.message,
                                restoring = current == SessionState.Restoring,
                                environmentLabel = if (BuildConfig.FLAVOR == "staging") "本机测试环境" else null,
                            ),
                            onLogin = model::signIn,
                            onSignOutLocked = if (current is SessionState.Locked) model::leaveLockedSession else null,
                            onRetrySession = if (current is SessionState.Locked) model::retrySession else null,
                        )
                    }
                }
                }
            }
        }
    }
}

@OptIn(ExperimentalComposeUiApi::class)
private fun Modifier.testSemantics(): Modifier =
    if (BuildConfig.FLAVOR == "staging") semantics { testTagsAsResourceId = true } else this

@Composable
private fun WorkspaceNavigation(
    account: Account,
    model: WorkspaceViewModel,
    theme: UiTheme,
    dark: Boolean,
    presentation: HomePresentation?,
) {
    val nav = rememberNavController()
    val context = LocalContext.current
    val workspaceState = model.workspace.collectAsStateWithLifecycle()
    val notebookPins = remember(model, account.id) { model.repository.notebookPins(account.id) }
        .collectAsStateWithLifecycle(emptySet())
    val locale = Locale.getDefault()
    val previewHome = presentation != null
    val indexFlow = remember(model, locale, previewHome) {
        model.workspace.map { it.workspace }.distinctUntilChanged()
            .map { WorkspaceIndex(it, locale, previewHome) }.flowOn(Dispatchers.Default)
    }
    val emptyIndex = remember(locale) { WorkspaceIndex(null, locale, previewHome = false) }
    val workspaceIndex = indexFlow.collectAsStateWithLifecycle(emptyIndex)
    val searchResultsFlow = remember(model) {
        model.workspace.map { SearchResultSource(it) }.distinctUntilChanged()
            .map { SearchResultProjection(it, it.toEntries()) }.flowOn(Dispatchers.Default)
    }
    val projectedSearchResults = searchResultsFlow.collectAsStateWithLifecycle<SearchResultProjection?>(null)
    val searchUi = remember(workspaceState, projectedSearchResults, workspaceIndex) {
        derivedStateOf(structuralEqualityPolicy()) {
            val state = workspaceState.value
            val source = SearchResultSource(state)
            val projection = projectedSearchResults.value?.takeIf { it.source == source }
            // Text input follows the main state immediately. Only the result rows are projected off-thread.
            SearchUiState(
                query = state.query,
                items = projection?.entries.orEmpty(),
                history = state.searchHistory,
                recent = workspaceIndex.value.recent.take(5),
                scopes = workspaceIndex.value.searchScopes,
                loading = state.searchLoading || (source.results.isNotEmpty() && projection == null),
                error = state.searchError,
                submitted = state.searchSubmitted,
            )
        }
    }
    val workspaceLoad = remember(workspaceState, workspaceIndex) {
        derivedStateOf(structuralEqualityPolicy()) {
            val state = workspaceState.value
            WorkspaceLoad(state.loading || (!workspaceIndex.value.loaded && state.error == null), state.error)
        }
    }
    val homeUi = remember(account.displayName, workspaceState, workspaceIndex, workspaceLoad, presentation) {
        derivedStateOf(structuralEqualityPolicy()) {
            val index = workspaceIndex.value
            val load = workspaceLoad.value
            HomeUiState(
                name = account.displayName,
                continueNote = index.preview,
                recent = index.homeRecent,
                notebooks = index.homeNotebooks.sortedByDescending { it.id in notebookPins.value }.take(8),
                favorites = index.favorites.take(8),
                reminders = workspaceState.value.dashboard?.reminders.orEmpty().filterNot { it.completed }.map {
                    WorkspaceReminder(it.id, it.noteId, it.title, it.dueAt, it.completed)
                },
                loading = load.loading,
                error = load.error,
            )
        }
    }
    val usage = remember(workspaceState) {
        derivedStateOf(structuralEqualityPolicy()) { workspaceState.value.usage }
    }
    val currentTheme = rememberUpdatedState(theme)
    val isDark = rememberUpdatedState(dark)
    val actions = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    var sheet by remember { mutableStateOf<WorkspaceSheet?>(null) }
    var trashVisible by rememberSaveable { mutableStateOf(false) }
    var sort by rememberSaveable { mutableStateOf(LibrarySort.Recent) }

    LaunchedEffect(account.id) {
        if (presentation == null) {
            val resume = model.takeResumeNote(account)
            if (resume != null && nav.currentDestination?.route == homeRoute) nav.openNote(resume)
        }
    }
    LaunchedEffect(nav) {
        var inDocument = false
        nav.currentBackStackEntryFlow.collect { entry ->
            val nextInDocument = entry.destination.route == noteRoute
            if (inDocument && !nextInDocument) {
                model.closeDocument()
            }
            inDocument = nextInDocument
        }
    }
    LaunchedEffect(model) { model.messages.collect { snackbar.showSnackbar(it) } }

    fun share(noteId: String) {
        val intent = Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, model.repository.shareUrl(noteId))
        context.startActivity(Intent.createChooser(intent, "分享笔记链接"))
    }

    fun open(entry: WorkspaceEntry) {
        if (entry.kind == EntryKind.Note) nav.openNote(entry.id)
        else nav.openFolder(entry.id)
    }

    fun operate(updateSheet: Boolean = false, body: suspend () -> Unit) {
        if (updateSheet && sheet?.busy() == true) return
        if (updateSheet) sheet = sheet?.withProgress(true)
        actions.launch {
            try {
                body()
                if (updateSheet) sheet = null
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                val message = failure.userMessage("操作失败，请重试")
                if (updateSheet && sheet?.busy() == true) sheet = sheet?.withProgress(false, message)
                else model.showMessage(message)
            }
        }
    }

    val dispatch: (WorkspaceAction) -> Unit = { action ->
        when (action) {
            is WorkspaceAction.OpenEntry -> open(action.entry)
            is WorkspaceAction.ShowActions -> sheet = WorkspaceSheet.EntryMenu(action.entry)
            is WorkspaceAction.ToggleFavorite -> {
                sheet = null
                operate { model.changeFavorite(action.entry.id, !action.entry.favorite) }
            }
            is WorkspaceAction.QuickCreate -> sheet = WorkspaceSheet.Create(action.parent, workspaceIndex.value.destinations)
            WorkspaceAction.GoBack -> nav.popBackStack()
            WorkspaceAction.Refresh -> { model.refresh(); model.refreshLocal() }
            is WorkspaceAction.SubmitSearch -> model.search(action.query)
            WorkspaceAction.ClearSearchHistory -> operate {
                model.repository.clearSearchHistory()
                model.refreshLocal()
            }
            is WorkspaceAction.SetNotebookPinned -> operate(updateSheet = true) {
                model.repository.setNotebookPinned(action.entry.id, !action.entry.favorite)
            }
            is WorkspaceAction.SetTheme -> operate {
                model.repository.setTheme(ThemeMode.valueOf(action.theme.name))
            }
            WorkspaceAction.RequestClearCache -> sheet = WorkspaceSheet.ClearCache
            WorkspaceAction.RequestSignOut -> sheet = WorkspaceSheet.SignOut(model.workspace.value.usage.drafts)
            WorkspaceAction.RequestTrashList -> trashVisible = true
            is WorkspaceAction.SetSort -> sort = action.sort
            is WorkspaceAction.OpenReminder -> action.reminder.noteId?.let { nav.openNote(it) }
            is WorkspaceAction.CompleteReminder -> operate {
                model.repository.completeReminder(action.reminder.id, !action.reminder.completed)
                model.refresh()
            }
            is WorkspaceAction.Share -> { sheet = null; share(action.entry.id) }
            is WorkspaceAction.RequestRename -> sheet = WorkspaceSheet.Rename(action.entry)
            is WorkspaceAction.RequestMove -> {
                val index = workspaceIndex.value
                val allowed = index.destinations.filter { destination ->
                    if (action.entry.kind != EntryKind.Notebook) destination.id != action.entry.id
                    else action.entry.id !in index.ancestors[destination.id].orEmpty().map(Notebook::id)
                }
                sheet = WorkspaceSheet.Move(action.entry, allowed)
            }
            is WorkspaceAction.RequestTrash -> sheet = WorkspaceSheet.Trash(action.entry)
            is WorkspaceAction.Create -> operate(updateSheet = true) {
                if (action.kind == EntryKind.Notebook) {
                    val created = model.repository.createNotebook(action.title, action.parent?.id)
                    model.refresh()
                    nav.openFolder(created.id)
                } else {
                    val created = model.repository.createNote(action.title, action.parent?.id)
                    model.upsertNote(created)
                    model.refresh()
                    nav.openNote(created.id, edit = true)
                }
            }
            is WorkspaceAction.Rename -> operate(updateSheet = true) {
                if (action.entry.kind == EntryKind.Note) model.renameNote(action.entry.id, action.title)
                else model.repository.renameNotebook(action.entry.id, action.title)
                model.refresh()
            }
            is WorkspaceAction.Move -> operate(updateSheet = true) {
                if (action.entry.kind == EntryKind.Note) {
                    val destination = action.destination?.id ?: workspaceIndex.value.defaultDestination
                        ?: throw ApiException(400, "请选择目标笔记本")
                    model.upsertNote(model.repository.moveNote(action.entry.id, destination))
                } else model.repository.moveNotebook(action.entry.id, action.destination?.id)
                model.refresh()
            }
            is WorkspaceAction.Trash -> operate(updateSheet = true) {
                if (action.entry.kind == EntryKind.Note) model.repository.trashNote(action.entry.id)
                else {
                    model.repository.trashNotebook(action.entry.id)
                    if (nav.currentBackStackEntry?.arguments?.getString("folderId") == action.entry.id) nav.popBackStack()
                }
                model.showMessage("已移入回收站")
                model.refresh()
                model.refreshLocal()
            }
            WorkspaceAction.ClearCache -> operate(updateSheet = true) {
                model.repository.clearCache()
                model.refreshLocal()
                model.showMessage("已清理近期缓存")
            }
            WorkspaceAction.SignOut -> operate(updateSheet = true) { model.signOut() }
        }
    }

    fun selectTab(tab: WorkspaceTab) {
        val route = when (tab) {
            WorkspaceTab.Home -> homeRoute
            WorkspaceTab.Library -> libraryRoute
            WorkspaceTab.Search -> searchRoute
            WorkspaceTab.Profile -> profileRoute
        }
        if (nav.currentDestination?.route == route) return
        nav.navigate(route) {
            popUpTo(nav.graph.findStartDestination().id) { saveState = true }
            launchSingleTop = true
            restoreState = true
        }
    }

    Box(Modifier.fillMaxSize()) {
        NavHost(
            navController = nav,
            startDestination = homeRoute,
            modifier = Modifier.fillMaxSize(),
            enterTransition = {
                if (targetState.destination.route == noteRoute || targetState.destination.route == folderRoute) {
                    slideIntoContainer(SlideDirection.Left, tween(220), initialOffset = { it / 5 })
                } else fadeIn(tween(160))
            },
            exitTransition = {
                if (targetState.destination.route == noteRoute || targetState.destination.route == folderRoute) {
                    slideOutOfContainer(SlideDirection.Left, tween(220), targetOffset = { it / 12 })
                } else fadeOut(tween(160))
            },
            popEnterTransition = {
                slideIntoContainer(SlideDirection.Right, tween(220), initialOffset = { it / 8 })
            },
            popExitTransition = {
                if (initialState.destination.route == noteRoute) {
                    // The opaque editor must move fully offscreen before its destination is removed.
                    slideOutOfContainer(SlideDirection.Right, tween(220))
                } else {
                    slideOutOfContainer(SlideDirection.Right, tween(220), targetOffset = { it / 5 }) +
                        fadeOut(tween(160))
                }
            },
        ) {
            composable(homeRoute) {
                if (presentation != null) {
                    presentation.Content(homeUi.value, workspaceIndex.value.updatedAt, ::selectTab, dispatch)
                } else {
                    WorkspaceScaffold(
                        WorkspaceTab.Home, ::selectTab,
                        topBar = {
                            AppTopBar(
                                onAccount = { selectTab(WorkspaceTab.Profile) },
                            )
                        },
                    ) { padding ->
                        Box(Modifier.padding(padding).consumeWindowInsets(padding)) {
                            HomeScreen(
                                state = homeUi.value,
                                updatedAt = workspaceIndex.value.updatedAt,
                                onOpenLibrary = { selectTab(WorkspaceTab.Library) },
                                onAction = dispatch,
                            )
                        }
                    }
                }
            }
            composable(libraryRoute) {
                LibraryDestination(null, workspaceIndex, workspaceLoad, sort, notebookPins, ::selectTab, dispatch)
            }
            composable(
                folderRoute,
                arguments = listOf(navArgument("folderId") { type = NavType.StringType }),
            ) { entry ->
                val id = entry.arguments?.getString("folderId")
                LibraryDestination(id, workspaceIndex, workspaceLoad, sort, notebookPins, ::selectTab, dispatch)
            }
            composable(searchRoute) {
                WorkspaceScaffold(WorkspaceTab.Search, ::selectTab) { padding ->
                    Box(Modifier.padding(padding).consumeWindowInsets(padding)) {
                        SearchScreen(searchUi.value, model::changeQuery, dispatch)
                    }
                }
            }
            composable(profileRoute) {
                WorkspaceScaffold(WorkspaceTab.Profile, ::selectTab) { padding ->
                    Box(Modifier.padding(padding).consumeWindowInsets(padding)) {
                        val load = workspaceLoad.value
                        val local = usage.value
                        val index = workspaceIndex.value
                        ProfileScreen(
                            ProfileUiState(
                                name = account.displayName,
                                account = account.username ?: account.email,
                                role = account.roles.joinToString(" · ").takeIf { it.isNotBlank() },
                                theme = currentTheme.value,
                                syncStatus = when {
                                    load.error != null -> "连接异常"
                                    local.drafts > 0 -> "有待同步草稿"
                                    load.loading -> "刷新中"
                                    else -> "已连接"
                                },
                                cachedCount = local.cachedNotes,
                                draftCount = local.drafts,
                                version = BuildConfig.VERSION_NAME,
                                favorites = index.favorites,
                                recent = index.recent,
                            ),
                            dispatch,
                        )
                    }
                }
            }
            composable(
                noteRoute,
                arguments = listOf(
                    navArgument("noteId") { type = NavType.StringType },
                    navArgument("edit") { type = NavType.BoolType; defaultValue = false },
                ),
            ) { entry ->
                val id = entry.arguments?.getString("noteId") ?: return@composable
                val index = workspaceIndex.value
                NoteDestination(
                    noteId = id,
                    initiallyEditing = entry.arguments?.getBoolean("edit") == true,
                    dark = isDark.value,
                    model = model,
                    notebookPaths = index.notebookPaths,
                    children = index.children[id].orEmpty(),
                    onBack = { nav.popBackStack() },
                    onOpen = { nav.openNote(it) },
                    onShare = { share(id) },
                )
            }
        }
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).padding(bottom = 96.dp))
        WorkspaceSheets(
            sheet = sheet,
            onDismiss = { if (sheet?.busy() != true) sheet = null },
            onAction = dispatch,
        )
        if (trashVisible) {
            TrashDialog(model, onDismiss = { trashVisible = false })
        }
    }
}

@Composable
private fun LibraryDestination(
    folderId: String?,
    workspaceIndex: State<WorkspaceIndex>,
    workspaceLoad: State<WorkspaceLoad>,
    sort: LibrarySort,
    notebookPins: State<Set<String>>,
    selectTab: (WorkspaceTab) -> Unit,
    dispatch: (WorkspaceAction) -> Unit,
) {
    val listState = rememberLazyListState()
    val state by remember(folderId, sort, workspaceIndex, workspaceLoad, notebookPins) {
        derivedStateOf(structuralEqualityPolicy()) {
            val index = workspaceIndex.value
            val load = workspaceLoad.value
            val folder = index.notebookById[folderId]
            LibraryUiState(
                title = folder?.title ?: "知识库",
                path = index.breadcrumbs[folderId].orEmpty(),
                items = (if (sort == LibrarySort.Title) index.foldersByTitle else index.foldersByDate)[folderId].orEmpty()
                    .map { if (it.kind == EntryKind.Notebook) it.copy(favorite = it.id in notebookPins.value) else it }
                    .sortedByDescending { it.kind == EntryKind.Notebook && it.favorite },
                sort = sort,
                canCreate = folderId == null || folder?.access?.canEdit == true,
                loading = load.loading,
                error = load.error,
            )
        }
    }
    WorkspaceScaffold(WorkspaceTab.Library, selectTab) { padding ->
        Box(Modifier.padding(padding).consumeWindowInsets(padding)) {
            LibraryScreen(state, listState, dispatch)
        }
    }
}

private data class WorkspaceLoad(val loading: Boolean, val error: String?)

private class WorkspaceIndex(workspace: Workspace?, locale: Locale, previewHome: Boolean) {
    val loaded = workspace != null
    private val notebooks = workspace?.notebooks.orEmpty().filter { it.deletedAt == null }
    private val notes = workspace?.notes.orEmpty().filter { it.deletedAt == null }
    val notebookById = notebooks.associateBy(Notebook::id)
    val ancestors = notebooks.associate { it.id to notebookAncestors(it.id, notebookById) }
    val breadcrumbs = ancestors.mapValues { (_, path) -> path.map { it.toEntry() } }
    val notebookPaths = ancestors.mapValues { (_, path) -> path.joinToString(" / ", transform = Notebook::title).ifBlank { null } }
    val children = notes.filter { it.parentId != null }.groupBy(Note::parentId)
    val searchScopes = notebooks.map { it.toEntry(notebookPaths[it.id]) }
    val destinations = notebooks.filter { it.access.canEdit }.map { it.toEntry(notebookPaths[it.parentId]) }
    val defaultDestination = notebooks.firstOrNull { it.isDefault && it.access.canEdit }?.id
    val updatedAt = notes.associate { it.id to it.updatedAt }

    private val noteEntries = notes.associate { it.id to it.toEntry(notebookPaths[it.notebookId]) }
    private val recentNotes = notes.sortedByDescending { it.lastVisitedAt ?: it.updatedAt }
    val recent = recentNotes.take(15).map { noteEntries.getValue(it.id) }
    val preview = recentNotes.firstOrNull()?.let { it.toEntry(notebookPaths[it.notebookId], showSnippet = true) }
    val favorites = recentNotes.filter(Note::favorite).map { noteEntries.getValue(it.id) }
    val homeRecent = notes.sortedByDescending(Note::updatedAt).take(8).map { it.toEntry(notebookPaths[it.notebookId], showSnippet = true) }
    private val noteCounts = notes.groupingBy(Note::notebookId).eachCount()
    val homeNotebooks = notebooks.filter { it.parentId == null }.map { it.toEntry() }

    private val directories = notebooks.groupBy(Notebook::parentId)
    private val documents = notes.filter { it.parentId == null }.groupBy(Note::notebookId)
    private val folderIds = directories.keys + documents.keys
    val foldersByDate = folderIds.associateWith { id ->
        directories[id].orEmpty().sortedBy(Notebook::sort).map { it.toEntry().copy(detail = "${noteCounts[it.id] ?: 0} 篇笔记") } +
            documents[id].orEmpty().sortedByDescending(Note::updatedAt).map { noteEntries.getValue(it.id) }
    }
    val foldersByTitle = if (folderIds.isEmpty()) emptyMap() else {
        val collator = Collator.getInstance(locale)
        folderIds.associateWith { id ->
            directories[id].orEmpty().sortedWith(compareBy(collator, Notebook::title)).map { it.toEntry().copy(detail = "${noteCounts[it.id] ?: 0} 篇笔记") } +
                documents[id].orEmpty().sortedWith(compareBy(collator, Note::title)).map { noteEntries.getValue(it.id) }
        }
    }
}

private data class SearchResultSource(
    val results: List<Note>,
    val notebooks: List<Notebook>,
) {
    constructor(state: WorkspaceState) : this(
        state.searchResults,
        state.workspace?.notebooks.orEmpty(),
    )

    fun toEntries(): List<WorkspaceEntry> {
        if (results.isEmpty()) return emptyList()
        val index = notebooks.asSequence().filter { it.deletedAt == null }.associateBy(Notebook::id)
        val paths = results.mapNotNull(Note::notebookId).distinct().associateWith { notebookPath(it, index) }
        return results.map { it.toEntry(paths[it.notebookId], showSnippet = true) }
    }
}

private data class SearchResultProjection(val source: SearchResultSource, val entries: List<WorkspaceEntry>)

private fun NavHostController.openNote(id: String, edit: Boolean = false) {
    navigate("note/" + Uri.encode(id) + "?edit=" + edit) { launchSingleTop = true }
}

private fun NavHostController.openFolder(id: String) {
    val route = "library/" + Uri.encode(id)
    if (currentBackStackEntry?.arguments?.getString("folderId") == id) return
    if (!popBackStack(route, inclusive = false)) navigate(route) { launchSingleTop = true }
}

private fun notebookAncestors(id: String?, notebooks: Map<String, Notebook>): List<Notebook> {
    val seen = mutableSetOf<String>()
    val ancestors = mutableListOf<Notebook>()
    var cursor = id
    while (cursor != null && seen.add(cursor)) {
        val notebook = notebooks[cursor] ?: break
        ancestors.add(notebook)
        cursor = notebook.parentId
    }
    return ancestors.asReversed()
}

private fun notebookPath(id: String?, notebooks: Map<String, Notebook>) =
    notebookAncestors(id, notebooks).joinToString(" / ") { it.title }.ifBlank { null }

private fun Notebook.toEntry(path: String? = null): WorkspaceEntry =
    WorkspaceEntry(id, EntryKind.Notebook, title, path = path, editable = access.canEdit, icon = icon, deletable = access.canManage)

private fun Note.toEntry(path: String?, showSnippet: Boolean = false): WorkspaceEntry =
    WorkspaceEntry(
        id, EntryKind.Note, title.ifBlank { "未命名笔记" },
        path = path,
        detail = if (showSnippet) snippet?.let(::displayExcerpt) else null,
        tags = tags,
        favorite = favorite,
        editable = access.canEdit,
        icon = icon,
        deletable = access.canManage,
        notebookId = notebookId,
    )

// Search snippets can include arbitrary document text. Suppress credential-like excerpts as a whole.
private val sensitiveExcerpt = Regex(
    """(?i)password|passwd|token|secret|api[ _-]*key|authorization|bearer|密码|口令|密钥|凭证|私钥|[\w+/=-]{24,}""",
)
private val excerptUrl = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)

private fun displayExcerpt(text: String): String? {
    if (sensitiveExcerpt.containsMatchIn(text)) return null
    return text.replace(excerptUrl, "").filterNot { it.isISOControl() && !it.isWhitespace() }
        .replace(Regex("""\s+"""), " ").trim().take(240).ifBlank { null }
}

private fun WorkspaceSheet.busy() = when (this) {
    is WorkspaceSheet.Create -> busy
    is WorkspaceSheet.Move -> busy
    is WorkspaceSheet.Rename -> busy
    is WorkspaceSheet.Trash -> busy
    else -> false
}

private fun WorkspaceSheet.withProgress(busy: Boolean, error: String? = null) = when (this) {
    is WorkspaceSheet.Create -> copy(busy = busy, error = error)
    is WorkspaceSheet.Move -> copy(busy = busy, error = error)
    is WorkspaceSheet.Rename -> copy(busy = busy, error = error)
    is WorkspaceSheet.Trash -> copy(busy = busy, error = error)
    else -> this
}

private data class DocumentContent(
    val epoch: Long,
    val note: Note?,
    val title: String,
    val initialContent: String?,
    val initialBlocks: String?,
    val error: String?,
    val restoredDraft: Boolean,
    val conflict: SaveResult.Conflict?,
) {
    constructor(state: DocumentState) : this(
        state.epoch,
        state.note,
        state.title,
        state.initialContent,
        state.initialBlocks,
        state.error,
        state.saveLabel == "已恢复本机草稿",
        state.conflict,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NoteDestination(
    noteId: String,
    initiallyEditing: Boolean,
    dark: Boolean,
    model: WorkspaceViewModel,
    notebookPaths: Map<String, String?>,
    children: List<Note>,
    onBack: () -> Unit,
    onOpen: (String) -> Unit,
    onShare: () -> Unit,
) {
    val current = model.document.collectAsStateWithLifecycle()
    val document by remember(current, noteId) {
        derivedStateOf(structuralEqualityPolicy()) {
            current.value?.takeIf { it.id == noteId }?.let(::DocumentContent)
        }
    }
    val saveUi = remember(current, noteId) {
        derivedStateOf(structuralEqualityPolicy()) {
            val state = current.value?.takeIf { it.id == noteId }
            EditorSaveUi(state?.saveLabel.orEmpty(), state?.canRetry == true || state?.conflict != null)
        }
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    var properties by rememberSaveable(noteId) { mutableStateOf(false) }
    var showConflict by rememberSaveable(noteId) { mutableStateOf(false) }

    LaunchedEffect(noteId) { model.openDocument(noteId, force = true) }
    val content = document
    val note = content?.note
    val conflict = content?.conflict
    LaunchedEffect(conflict?.latestNote?.revision, conflict?.draft?.generation) {
        if (conflict != null) showConflict = true
    }

    if (content == null || note == null) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = { Text("笔记") },
                    navigationIcon = { TextButton(onClick = onBack) { Text("返回") } },
                )
            },
        ) { padding ->
            Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) {
                val error = content?.error
                if (error == null) CircularProgressIndicator()
                else Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(error)
                    TextButton(onClick = { model.openDocument(noteId, force = true) }) { Text("重试") }
                }
            }
        }
        return
    }

    fun openAttachment(reference: String) {
        scope.launch {
            try {
                val (file, mime) = model.downloadForViewer(noteId, reference) ?: return@launch
                val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
                val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                try {
                    context.startActivity(Intent.createChooser(intent, "打开附件"))
                } catch (_: ActivityNotFoundException) {
                    snackbar.showSnackbar("此设备没有支持该附件的应用")
                }
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                snackbar.showSnackbar(failure.userMessage("无法打开附件"))
            }
        }
    }

    val initialOffset = remember(content.epoch) { model.editorScroll(noteId) }
    val attachments = remember(note.attachments, noteId) { note.attachments.map { it.asEditorAttachment(noteId) } }
    Box(Modifier.fillMaxSize()) {
        DocumentEditorScreen(
            notebookPath = notebookPaths[note.notebookId],
            document = EditorDocument(
                id = noteId,
                title = content.title,
                content = content.initialContent,
                contentBlocksJson = content.initialBlocks,
                editable = note.access.canEdit,
                favorite = note.favorite,
                serviceOrigin = model.serviceOrigin,
                attachments = attachments,
                sessionKey = content.epoch.toString(),
                initiallyEditing = initiallyEditing || content.restoredDraft,
                scrollOffset = initialOffset,
            ),
            state = saveUi,
            dark = dark,
            onBack = onBack,
            onCheckpoint = { model.checkpoint(content.epoch, it) },
            onTitleChange = model::titleChanged,
            onRetry = { if (conflict != null) showConflict = true else model.retrySave() },
            onProperties = { properties = true },
            onShare = onShare,
            onFavorite = {
                scope.launch {
                    try {
                        model.changeFavorite(noteId, !note.favorite)
                    } catch (failure: Exception) {
                        if (failure is CancellationException) throw failure
                        snackbar.showSnackbar(failure.userMessage("无法更新收藏"))
                    }
                }
            },
            onUpload = { uri, _ -> model.upload(noteId, uri) },
            onOpenAttachment = ::openAttachment,
            onResolveAsset = { model.resolveAttachment(noteId, it) },
            onDirty = { model.markDirty(content.epoch) },
            onScroll = { model.rememberEditorScroll(noteId, content.epoch, it) },
            onReload = { model.openDocument(noteId, force = true) },
        )
        SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).padding(bottom = 88.dp))
    }

    if (properties) {
        NoteProperties(
            note = note,
            path = notebookPaths[note.notebookId],
            children = children,
            model = model,
            onDismiss = { properties = false },
            onOpen = { properties = false; onOpen(it) },
            onOpenAttachment = ::openAttachment,
        )
    }
    if (showConflict && conflict != null) {
        AlertDialog(
            onDismissRequest = { showConflict = false },
            title = { Text("服务器上有更新版本") },
            text = {
                Column {
                    Text("本机草稿已保留。可以保存一份副本，或明确改用服务器版本。")
                    TextButton(onClick = {
                        scope.launch {
                            try {
                                val copy = model.saveConflictAsCopy()
                                showConflict = false
                                copy?.let { onOpen(it.id) }
                            } catch (failure: Exception) {
                                if (failure is CancellationException) throw failure
                                snackbar.showSnackbar(failure.userMessage("无法保存副本"))
                            }
                        }
                    }) { Text("另存为副本") }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch {
                        try {
                            model.loadServerVersion()
                            showConflict = false
                        } catch (failure: Exception) {
                            if (failure is CancellationException) throw failure
                            snackbar.showSnackbar(failure.userMessage("无法加载服务器版本"))
                        }
                    }
                }) { Text("放弃草稿并使用服务器版本") }
            },
            dismissButton = { TextButton(onClick = { showConflict = false }) { Text("保留草稿") } },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun NoteProperties(
    note: Note,
    path: String?,
    children: List<Note>,
    model: WorkspaceViewModel,
    onDismiss: () -> Unit,
    onOpen: (String) -> Unit,
    onOpenAttachment: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var pending by remember(note.id) { mutableStateOf(emptyList<com.perceptleap.android.composeprobe.data.Attachment>()) }
    var error by remember(note.id) { mutableStateOf<String?>(null) }
    var selectedStatus by rememberSaveable(note.id) { mutableStateOf(note.status) }
    var tags by rememberSaveable(note.id) { mutableStateOf(note.tags.joinToString(", ")) }
    LaunchedEffect(note.id) {
        pending = runCatching { model.repository.pendingAttachments(note.id) }.getOrDefault(emptyList())
    }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        LazyColumn(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 22.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                Text("笔记属性", style = MaterialTheme.typography.titleLarge)
                path?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                note.type?.let { Text(it, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            if (note.access.canEdit) {
                item {
                    Text("状态", style = MaterialTheme.typography.labelLarge)
                    val statusLabels = mapOf("Inbox" to "收件箱", "Draft" to "草稿", "Writing" to "撰写中", "Done" to "完成", "Archived" to "归档")
                    var options by remember { mutableStateOf(false) }
                    Box {
                        TextButton(onClick = { options = true }) { Text(statusLabels[selectedStatus] ?: selectedStatus ?: "选择状态") }
                        androidx.compose.material3.DropdownMenu(expanded = options, onDismissRequest = { options = false }) {
                            statusLabels.forEach { (value, label) ->
                                androidx.compose.material3.DropdownMenuItem(
                                    text = { Text(label) },
                                    onClick = { selectedStatus = value; options = false },
                                )
                            }
                        }
                    }
                    OutlinedTextField(
                        value = tags,
                        onValueChange = { tags = it },
                        modifier = Modifier.fillMaxWidth(),
                        label = { Text("标签") },
                        supportingText = { Text("用逗号分隔多个标签") },
                        singleLine = true,
                    )
                    TextButton(onClick = {
                        model.saveProperties(selectedStatus, tags.split(',', '，').map(String::trim).filter(String::isNotBlank).distinct())
                        onDismiss()
                    }) { Text("保存属性") }
                }
            } else {
                item {
                    note.status?.let { Text(it) }
                    if (note.tags.isNotEmpty()) Text(note.tags.joinToString(" · "))
                }
            }
            if (children.isNotEmpty()) item { Text("子笔记", style = MaterialTheme.typography.titleMedium) }
            items(children, key = { "child:" + it.id }) { child ->
                TextButton(onClick = { onOpen(child.id) }) { Text(child.title.ifBlank { "未命名笔记" }) }
            }
            if (note.attachments.isNotEmpty()) item { Text("附件", style = MaterialTheme.typography.titleMedium) }
            items(note.attachments, key = { "attachment:" + it.id }) { attachment ->
                TextButton(onClick = { onOpenAttachment(attachment.asEditorAttachment(note.id).url) }) {
                    Text(attachment.displayName)
                }
            }
            items(pending, key = { "pending:" + it.id }) { attachment ->
                TextButton(onClick = {
                    scope.launch {
                        try {
                            model.linkPendingAttachment(note.id, attachment.id)
                            pending = pending.filterNot { it.id == attachment.id }
                            error = null
                        } catch (failure: Exception) {
                            if (failure is CancellationException) throw failure
                            error = failure.userMessage("无法关联附件")
                        }
                    }
                }) { Text("重试关联 " + attachment.displayName) }
            }
            error?.let { message -> item { Text(message, color = MaterialTheme.colorScheme.error) } }
            item { TextButton(onClick = onDismiss) { Text("关闭") } }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TrashDialog(model: WorkspaceViewModel, onDismiss: () -> Unit) {
    var notes by remember { mutableStateOf<List<Note>>(emptyList()) }
    var notebooks by remember { mutableStateOf<List<Notebook>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    suspend fun load() {
        loading = true
        try {
            notes = model.repository.listTrash()
            notebooks = model.repository.listNotebookTrash()
            error = null
        } catch (failure: Exception) {
            if (failure is CancellationException) throw failure
            error = failure.userMessage("无法加载回收站")
        } finally {
            loading = false
        }
    }
    LaunchedEffect(Unit) { load() }

    fun restore(body: suspend () -> Unit) {
        scope.launch {
            try {
                body()
                model.refresh()
                load()
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                error = failure.userMessage("无法恢复")
            }
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        LazyColumn(
            Modifier.fillMaxWidth().padding(horizontal = 22.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            item { Text("回收站", style = MaterialTheme.typography.titleLarge) }
            if (loading) item { CircularProgressIndicator() }
            else if (notes.isEmpty() && notebooks.isEmpty() && error == null) item { Text("回收站为空") }
            error?.let { message -> item { Text(message, color = MaterialTheme.colorScheme.error) } }
            items(notebooks, key = { "notebook:" + it.id }) { notebook ->
                TextButton(onClick = { restore { model.repository.restoreNotebook(notebook.id) } }) {
                    Text("恢复笔记本 · " + notebook.title)
                }
            }
            items(notes, key = { "note:" + it.id }) { note ->
                TextButton(onClick = { restore { model.repository.restoreNote(note.id) } }) {
                    Text("恢复笔记 · " + note.title.ifBlank { "未命名笔记" })
                }
            }
            item { TextButton(onClick = onDismiss) { Text("关闭") } }
        }
    }
}
