package com.perceptleap.android.composeprobe

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.perceptleap.android.composeprobe.editor.DocumentSession
import com.perceptleap.android.composeprobe.editor.EditorAsset
import com.perceptleap.android.composeprobe.editor.EditorAttachment
import com.perceptleap.android.composeprobe.editor.EditorCheckpoint
import com.perceptleap.android.composeprobe.editor.EditorDocument
import com.perceptleap.android.composeprobe.editor.EditorSaveUi
import com.perceptleap.android.composeprobe.ui.Glyph
import com.perceptleap.android.composeprobe.ui.WorkspaceDesign
import com.perceptleap.android.composeprobe.ui.WorkspaceGlyph
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DocumentEditorScreen(
    document: EditorDocument,
    notebookPath: String?,
    state: State<EditorSaveUi>,
    dark: Boolean,
    onBack: () -> Unit,
    onCheckpoint: suspend (EditorCheckpoint) -> Unit,
    onTitleChange: (String) -> Unit,
    onRetry: () -> Unit,
    onProperties: () -> Unit,
    onShare: () -> Unit,
    onFavorite: () -> Unit,
    onUpload: suspend (Uri, Boolean) -> EditorAttachment,
    modifier: Modifier = Modifier,
    onOpenAttachment: (String) -> Unit = {},
    onResolveAsset: suspend (String) -> EditorAsset? = { null },
    onDirty: () -> Unit = {},
    onScroll: (Double) -> Unit = {},
    onReload: () -> Unit = onBack,
) {
    val session = remember(document.sessionKey) { DocumentSession(document) }
    val context = LocalContext.current
    val keyboard = LocalSoftwareKeyboardController.current
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val snackbar = remember { SnackbarHostState() }
    val background = MaterialTheme.colorScheme.surface.toArgb()
    var editing by rememberSaveable(document.sessionKey) { mutableStateOf(document.initiallyEditing) }
    var mountEditor by remember(document.sessionKey) { mutableStateOf(false) }
    var formatSheet by remember(document.sessionKey) { mutableStateOf(false) }
    var textDialog by remember(document.sessionKey) { mutableStateOf<EditorTextDialog?>(null) }
    var draftText by remember(document.sessionKey) { mutableStateOf("") }
    var uploading by remember(document.sessionKey) { mutableStateOf(false) }
    val editable = document.editable && editing

    SideEffect {
        session.onCheckpoint = onCheckpoint
        session.onDirty = onDirty
        session.onScroll = onScroll
        session.onResolveAsset = onResolveAsset
        session.onOpenAttachment = onOpenAttachment
        session.onOpenExternalLink = { url ->
            if (runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }.isFailure) {
                scope.launch { snackbar.showSnackbar("此设备没有可打开链接的浏览器") }
            }
        }
        session.configure(editable, dark)
    }
    LaunchedEffect(lifecycle, session) {
        // Navigation keeps the incoming entry STARTED until its transition completes.
        lifecycle.currentStateFlow.first { it.isAtLeast(Lifecycle.State.RESUMED) }
        withFrameNanos { }
        mountEditor = true
    }
    LaunchedEffect(session.notice) {
        val notice = session.notice ?: return@LaunchedEffect
        snackbar.showSnackbar(notice)
        session.clearNotice()
    }
    DisposableEffect(lifecycle, session) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE || event == Lifecycle.Event.ON_STOP) session.requestCheckpoint()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }

    fun upload(uri: Uri?, image: Boolean) {
        if (uri == null || !editable || uploading) return
        uploading = true
        scope.launch {
            try {
                session.insertAttachment(onUpload(uri, image))
            } catch (failure: CancellationException) {
                throw failure
            } catch (_: Exception) {
                snackbar.showSnackbar("附件处理失败，请重试")
            } finally {
                uploading = false
            }
        }
    }
    val pickImage = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { upload(it, true) }
    val pickFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { upload(it, false) }

    Scaffold(
        modifier = modifier,
        contentWindowInsets = WindowInsets.systemBars,
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            EditorTopBar(
                document = document,
                notebookPath = notebookPath,
                session = session,
                saveState = state,
                editing = editing,
                onBack = {
                    session.requestCheckpoint()
                    onBack()
                },
                onRename = {
                    draftText = document.title
                    textDialog = EditorTextDialog.Title
                },
                onChangeEditing = { active ->
                    if (!active) {
                        session.requestCheckpoint()
                        keyboard?.hide()
                    }
                    editing = active
                },
                onRetry = {
                    session.requestCheckpoint()
                    onRetry()
                },
                onProperties = onProperties,
                onShare = onShare,
                onFavorite = onFavorite,
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding()) {
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            if (uploading) LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
            if (!session.supported) {
                Surface(color = MaterialTheme.colorScheme.surfaceContainer) {
                    Text(
                        "部分内容需要在桌面端编辑。原始文档会保留，可通过分享链接打开。",
                        modifier = Modifier.fillMaxWidth().padding(16.dp),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }
            Box(Modifier.fillMaxWidth().weight(1f)) {
                if (mountEditor && !session.rendererGone) {
                    key(session) {
                        AndroidView(
                            factory = { viewContext -> session.attach(viewContext, background) },
                            modifier = Modifier.fillMaxSize().testTag("document-webview"),
                            onRelease = session::release,
                            update = {},
                        )
                    }
                }
                if (!session.ready) {
                    Surface(color = MaterialTheme.colorScheme.surface, modifier = Modifier.fillMaxSize()) {
                        Box(contentAlignment = Alignment.Center) {
                            val issue = session.problem
                            if (issue == null) CircularProgressIndicator(
                                modifier = Modifier.size(WorkspaceDesign.Icon),
                                strokeWidth = 2.dp,
                            )
                            else Column(Modifier.padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                Text(issue, style = MaterialTheme.typography.bodyMedium)
                                if (session.rendererGone) TextButton(onClick = onReload) { Text("恢复草稿") }
                            }
                        }
                    }
                }
            }
            if (editable && session.supported) {
                EditorToolbar(session, onInsert = { formatSheet = true })
            }
        }
    }

    if (formatSheet) {
        EditorFormatSheet(
            session = session,
            uploading = uploading,
            onDismiss = { formatSheet = false },
            onInsertLink = {
                draftText = ""
                textDialog = EditorTextDialog.Link
            },
            onPickImage = { pickImage.launch(arrayOf("image/*")) },
            onPickFile = { pickFile.launch(arrayOf("*/*")) },
        )
    }

    textDialog?.let { dialog ->
        val cleaned = draftText.trim()
        val valid = when (dialog) {
            EditorTextDialog.Title -> cleaned.isNotBlank() && cleaned.length <= 240
            EditorTextDialog.Link -> cleaned.startsWith("https://", ignoreCase = true) && !Uri.parse(cleaned).host.isNullOrBlank() && cleaned.length <= 2_048
        }
        AlertDialog(
            onDismissRequest = { textDialog = null },
            containerColor = MaterialTheme.colorScheme.surface,
            shape = MaterialTheme.shapes.large,
            title = { Text(if (dialog == EditorTextDialog.Title) "重命名笔记" else "插入链接") },
            text = {
                OutlinedTextField(
                    value = draftText,
                    onValueChange = { draftText = it },
                    label = { Text(if (dialog == EditorTextDialog.Title) "标题" else "HTTPS 链接") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    shape = MaterialTheme.shapes.small,
                )
            },
            confirmButton = {
                TextButton(enabled = valid, onClick = {
                    textDialog = null
                    when (dialog) {
                        EditorTextDialog.Title -> onTitleChange(cleaned)
                        EditorTextDialog.Link -> session.command("link", cleaned)
                    }
                }) { Text("确定") }
            },
            dismissButton = { TextButton(onClick = { textDialog = null }) { Text("取消") } },
        )
    }
}

@Composable
private fun EditorTopBar(
    document: EditorDocument,
    notebookPath: String?,
    session: DocumentSession,
    saveState: State<EditorSaveUi>,
    editing: Boolean,
    onBack: () -> Unit,
    onRename: () -> Unit,
    onChangeEditing: (Boolean) -> Unit,
    onRetry: () -> Unit,
    onProperties: () -> Unit,
    onShare: () -> Unit,
    onFavorite: () -> Unit,
) {
    var menu by remember(document.sessionKey) { mutableStateOf(false) }
    val haptics = LocalHapticFeedback.current
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val colors = MaterialTheme.colorScheme
    val save = saveState.value
    val retry = save.canRetry || session.persistenceFailed
    val canRename = editing && document.editable && session.supported
    val canChangeEditing = document.editable && session.ready && session.supported
    val status = when {
        !session.supported -> "此文档在手机上仅供查看"
        session.persistenceFailed -> "草稿保存失败"
        !session.ready -> "正在载入正文"
        save.canRetry -> save.label
        !editing && document.editable -> "阅读模式"
        else -> save.label
    }

    Column(
        Modifier.fillMaxWidth().background(colors.surface)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth()
                .heightIn(min = WorkspaceDesign.TopBar)
                .padding(horizontal = WorkspaceDesign.Small / 2f),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack, modifier = Modifier.size(WorkspaceDesign.TouchTarget)) {
                WorkspaceGlyph(
                    Glyph.Back,
                    modifier = Modifier.size(WorkspaceDesign.Icon).graphicsLayer { scaleX = if (rtl) -1f else 1f },
                    tint = colors.onSurface,
                    label = "返回",
                )
            }
            val titleAction = if (canRename) Modifier.clickable(onClickLabel = "重命名笔记", onClick = onRename) else Modifier
            Column(
                modifier = Modifier.weight(1f)
                    .heightIn(min = WorkspaceDesign.TouchTarget)
                    .padding(vertical = WorkspaceDesign.Small / 2f),
                verticalArrangement = Arrangement.Center,
            ) {
                if (editing) Text(
                    document.title.ifBlank { "无标题" },
                    modifier = titleAction,
                    color = colors.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.titleMedium,
                )
                Text(
                    status,
                    modifier = Modifier.testTag("editor-save-status").semantics { liveRegion = LiveRegionMode.Polite },
                    style = MaterialTheme.typography.bodySmall,
                    color = if (retry) colors.error else colors.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (retry) {
                TextButton(onClick = onRetry, modifier = Modifier.heightIn(min = WorkspaceDesign.TouchTarget)) {
                    Text("重试")
                }
            } else if (canChangeEditing) {
                TextButton(
                    onClick = { onChangeEditing(!editing) },
                    modifier = Modifier.heightIn(min = WorkspaceDesign.TouchTarget),
                ) {
                    Text(if (editing) "完成" else "编辑")
                }
            }
            Box {
                IconButton(onClick = { menu = true }, modifier = Modifier.size(WorkspaceDesign.TouchTarget)) {
                    WorkspaceGlyph(
                        Glyph.More,
                        modifier = Modifier.size(WorkspaceDesign.Icon),
                        tint = colors.onSurfaceVariant,
                        label = "笔记操作",
                    )
                }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                    if (canRename) {
                        DropdownMenuItem(text = { Text("重命名") }, onClick = {
                            menu = false
                            onRename()
                        })
                        if (retry) {
                            DropdownMenuItem(text = { Text("阅读模式") }, onClick = {
                                menu = false
                                onChangeEditing(false)
                            })
                        }
                    }
                    DropdownMenuItem(text = { Text("页面属性") }, onClick = {
                        menu = false
                        onProperties()
                    })
                    DropdownMenuItem(text = { Text(if (document.favorite) "取消收藏" else "收藏") }, onClick = {
                        menu = false
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        onFavorite()
                    })
                    DropdownMenuItem(text = { Text("分享链接") }, onClick = {
                        menu = false
                        onShare()
                    })
                }
            }
        }
        if (!editing) {
            Column(
                Modifier.fillMaxWidth().padding(
                    start = WorkspaceDesign.Horizontal,
                    end = WorkspaceDesign.Horizontal,
                    top = WorkspaceDesign.Small,
                    bottom = WorkspaceDesign.Medium,
                ),
                verticalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small),
            ) {
                if (!notebookPath.isNullOrBlank()) Text(
                    notebookPath, color = colors.onSurfaceVariant,
                    style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                Text(
                    document.title.ifBlank { "无标题" }, color = colors.onSurface,
                    style = MaterialTheme.typography.headlineMedium, maxLines = 3, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun EditorToolbar(session: DocumentSession, onInsert: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    HorizontalDivider(color = colors.outlineVariant)
    Row(
        modifier = Modifier.fillMaxWidth()
            .background(colors.surface)
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = WorkspaceDesign.Small)
            .testTag("native-editor-toolbar"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TextButton(
            enabled = session.ready,
            onClick = onInsert,
            modifier = Modifier.heightIn(min = WorkspaceDesign.TouchTarget),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small / 2f),
            ) {
                WorkspaceGlyph(Glyph.Add, Modifier.size(WorkspaceDesign.CompactIcon))
                Text("插入")
            }
        }
        EditorInlineStyle.entries.forEach { style ->
            val active = style.command in session.activeStyles
            IconButton(
                onClick = { session.command(style.command) },
                enabled = session.ready,
                modifier = Modifier.size(WorkspaceDesign.TouchTarget).semantics {
                    contentDescription = style.label
                    selected = active
                },
            ) {
                Text(
                    style.symbol,
                    modifier = Modifier.clearAndSetSemantics { },
                    color = when {
                        !session.ready -> colors.onSurfaceVariant.copy(alpha = 0.38f)
                        active -> colors.primary
                        else -> colors.onSurfaceVariant
                    },
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = if (style == EditorInlineStyle.Bold || active) FontWeight.Bold else FontWeight.Medium,
                    fontStyle = if (style == EditorInlineStyle.Italic) FontStyle.Italic else FontStyle.Normal,
                    textDecoration = if (style == EditorInlineStyle.Underline) TextDecoration.Underline else TextDecoration.None,
                )
            }
        }
        TextButton(
            enabled = session.ready,
            onClick = { session.command("undo") },
            modifier = Modifier.heightIn(min = WorkspaceDesign.TouchTarget),
            colors = ButtonDefaults.textButtonColors(contentColor = colors.onSurfaceVariant),
        ) {
            Text("撤销")
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun EditorFormatSheet(
    session: DocumentSession,
    uploading: Boolean,
    onDismiss: () -> Unit,
    onInsertLink: () -> Unit,
    onPickImage: () -> Unit,
    onPickFile: () -> Unit,
) {
    fun command(name: String, value: Any? = null) {
        onDismiss()
        session.command(name, value)
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.surface,
        shape = MaterialTheme.shapes.large,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(
                    start = WorkspaceDesign.Horizontal,
                    end = WorkspaceDesign.Horizontal,
                    bottom = WorkspaceDesign.Medium,
                ),
            verticalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small),
        ) {
            Text("编辑工具", style = MaterialTheme.typography.titleLarge)
            if (session.blockType == "table") {
                EditorFormatGroup("表格") {
                    EditorFormatItem("增加行") { command("append-table-row") }
                    EditorFormatItem("增加列") { command("append-table-column") }
                }
            }
            if (session.blockType == "codeBlock") {
                EditorFormatGroup("代码语言") {
                    codeLanguages.forEach { (key, label) ->
                        EditorFormatItem(label) { command("code-block", key) }
                    }
                }
            }
            EditorFormatGroup("插入内容") {
                EditorFormatItem("插入表格") { command("insert-table") }
                EditorFormatItem("代码块") { command("code-block") }
                EditorFormatItem("链接") {
                    onDismiss()
                    onInsertLink()
                }
                EditorFormatItem("图片", enabled = !uploading) {
                    onDismiss()
                    onPickImage()
                }
                EditorFormatItem("附件", enabled = !uploading) {
                    onDismiss()
                    onPickFile()
                }
            }
            EditorFormatGroup("段落和列表") {
                EditorFormatItem("正文") { command("paragraph") }
                (1..3).forEach { level -> EditorFormatItem("标题 $level") { command("heading", level) } }
                paragraphTools.forEach { (key, label) -> EditorFormatItem(label) { command(key) } }
            }
            EditorFormatGroup("格式与历史") {
                EditorFormatItem("删除线", active = "strike" in session.activeStyles) { command("strike") }
                EditorFormatItem("行内代码", active = "code" in session.activeStyles) { command("code") }
                EditorFormatItem("重做") { command("redo") }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EditorFormatGroup(title: String, content: @Composable () -> Unit) {
    Column {
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Text(
            title,
            modifier = Modifier.padding(top = WorkspaceDesign.Small),
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small / 2f)) {
            content()
        }
    }
}

@Composable
private fun EditorFormatItem(
    label: String,
    enabled: Boolean = true,
    active: Boolean? = null,
    onClick: () -> Unit,
) {
    val selectionSemantics = if (active == null) Modifier else Modifier.semantics { selected = active }
    TextButton(
        onClick = onClick,
        enabled = enabled,
        modifier = selectionSemantics.sizeIn(
            minWidth = WorkspaceDesign.TouchTarget,
            minHeight = WorkspaceDesign.TouchTarget,
        ),
        colors = ButtonDefaults.textButtonColors(
            contentColor = if (active == true) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
        ),
    ) {
        Text(label)
    }
}

private enum class EditorTextDialog { Title, Link }

private enum class EditorInlineStyle(val command: String, val label: String, val symbol: String) {
    Bold("bold", "加粗", "B"),
    Italic("italic", "斜体", "I"),
    Underline("underline", "下划线", "U"),
}

private val paragraphTools = listOf(
    "bulletListItem" to "项目符号", "numberedListItem" to "编号", "checkListItem" to "待办", "quote" to "引用",
)

private val codeLanguages = listOf(
    "text" to "纯文本", "kotlin" to "Kotlin", "javascript" to "JavaScript", "python" to "Python", "bash" to "Shell", "sql" to "SQL",
)
