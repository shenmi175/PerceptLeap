package com.perceptleap.android.composeprobe.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.Spacer
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
fun LibraryScreen(
    state: LibraryUiState,
    listState: LazyListState,
    onAction: (WorkspaceAction) -> Unit,
) {
    var sortMenu by remember { mutableStateOf(false) }
    var grid by rememberSaveable { mutableStateOf(state.path.isEmpty()) }
    val haptic = LocalHapticFeedback.current
    val parent = state.path.lastOrNull()
    val entries = state.items

    BoxWithConstraints(Modifier.fillMaxSize()) {
        val columns = if (maxWidth >= 350.dp && LocalDensity.current.fontScale <= 1.3f) 3 else 2
        val pinned = entries.filter { it.kind == EntryKind.Notebook && it.favorite }
        val folders = entries.filter { it.kind == EntryKind.Notebook && !it.favorite }
        val documents = entries.filter { it.kind == EntryKind.Note }
        Column(Modifier.fillMaxSize().testTag("library-screen")) {
            PageHeading(
                title = state.title,
                modifier = Modifier.padding(
                    start = if (parent == null) workspacePadding else WorkspaceDesign.Small,
                    end = WorkspaceDesign.Small,
                ),
                leading = if (parent != null) {
                    { IconButton(onClick = { onAction(WorkspaceAction.GoBack) }) { WorkspaceGlyph(Glyph.Back, label = "返回上一级") } }
                } else null,
                action = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box {
                            IconButton(onClick = { sortMenu = true }, modifier = Modifier.testTag("library-sort")) {
                                WorkspaceGlyph(Glyph.More, label = "视图与排序，当前${state.sort.label}")
                            }
                            DropdownMenu(expanded = sortMenu, onDismissRequest = { sortMenu = false }) {
                                DropdownMenuItem(
                                    text = { Text(if (grid) "切换为列表" else "切换为网格") },
                                    onClick = { grid = !grid; sortMenu = false },
                                )
                                LibrarySort.entries.forEach { sort ->
                                    DropdownMenuItem(
                                        text = { Text(sort.label) },
                                        onClick = {
                                            sortMenu = false
                                            onAction(WorkspaceAction.SetSort(sort))
                                        },
                                        trailingIcon = if (sort == state.sort) {
                                            { WorkspaceGlyph(Glyph.Check, label = "当前排序", tint = MaterialTheme.colorScheme.primary) }
                                        } else null,
                                    )
                                }
                                DropdownMenuItem(text = { Text("刷新") }, onClick = {
                                    sortMenu = false
                                    onAction(WorkspaceAction.Refresh)
                                })
                            }
                        }
                    }
                },
            )

            if (state.path.size > 1) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = workspacePadding),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    state.path.dropLast(1).forEachIndexed { index, ancestor ->
                        if (index > 0) {
                            WorkspaceGlyph(
                                Glyph.Next,
                                modifier = Modifier.size(WorkspaceDesign.CompactIcon),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        TextButton(
                            onClick = { onAction(WorkspaceAction.OpenEntry(ancestor)) },
                            modifier = Modifier.widthIn(max = 156.dp),
                        ) {
                            Text(ancestor.displayTitle, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
            if (state.loading && entries.isNotEmpty()) {
                LinearProgressIndicator(Modifier.fillMaxWidth())
            } else {
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }

            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxWidth().weight(1f).testTag("library-list"),
                contentPadding = PaddingValues(start = workspacePadding, end = workspacePadding, bottom = if (state.canCreate) 96.dp else WorkspaceDesign.Large),
            ) {
                state.error?.let { message ->
                    item("library-error") { InlineError(message) { onAction(WorkspaceAction.Refresh) } }
                }
                if (entries.isEmpty()) {
                    when {
                        state.loading -> item("library-loading") { WorkspaceNotice("正在加载", loading = true) }
                        state.error == null -> item("library-empty") {
                            WorkspaceNotice(
                                title = if (parent == null) "知识库为空" else "此目录为空",
                                icon = Glyph.Folder,
                                actionLabel = if (state.canCreate) "新建" else null,
                                action = if (state.canCreate) ({ onAction(WorkspaceAction.QuickCreate(parent)) }) else null,
                            )
                        }
                    }
                }
                if (!grid) {
                    items(entries, key = { it.kind.name + "-" + it.id }) { entry -> EntryRow(entry, onAction) }
                } else {
                    libraryGrid("固定", pinned, columns, onAction)
                    libraryGrid(if (pinned.isEmpty()) "文件夹" else "其他文件夹", folders, columns, onAction)
                    libraryGrid("笔记", documents, columns, onAction)
                }
            }
        }
        if (state.canCreate) {
            ExtendedFloatingActionButton(
                onClick = {
                    haptic.performHapticFeedback(HapticFeedbackType.ContextClick)
                    onAction(WorkspaceAction.QuickCreate(parent))
                },
                modifier = Modifier.align(Alignment.BottomEnd).padding(workspacePadding),
                icon = { WorkspaceGlyph(Glyph.Add) },
                text = { Text("新建笔记") },
            )
        }
    }
}


private fun LazyListScope.libraryGrid(
    title: String,
    entries: List<WorkspaceEntry>,
    columns: Int,
    onAction: (WorkspaceAction) -> Unit,
) {
    if (entries.isEmpty()) return
    item("grid-section-" + title) {
        Column(Modifier.padding(top = WorkspaceDesign.Large, bottom = WorkspaceDesign.Small)) {
            SectionTitle(title)
        }
    }
    items(entries.chunked(columns), key = { "grid-${it.first().kind}-${it.first().id}" }) { group ->
        Row(
            Modifier.fillMaxWidth().padding(vertical = WorkspaceDesign.Small),
            horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Medium),
        ) {
            group.forEach { entry ->
                Column(
                    Modifier.weight(1f)
                        .clip(MaterialTheme.shapes.medium)
                        .combinedClickable(
                            onClick = { onAction(WorkspaceAction.OpenEntry(entry)) },
                            onLongClick = { onAction(WorkspaceAction.ShowActions(entry)) },
                        )
                        .testTag("entry-" + entry.kind.name.lowercase() + "-" + entry.id)
                        .padding(horizontal = 4.dp, vertical = WorkspaceDesign.Small),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    if (entry.kind == EntryKind.Notebook) LibraryFolderIcon()
                    else WorkspaceGlyph(Glyph.Note, Modifier.size(51.dp), MaterialTheme.colorScheme.primary)
                    Text(entry.displayTitle, style = MaterialTheme.typography.titleSmall,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    entry.detail?.let {
                        Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            textAlign = androidx.compose.ui.text.style.TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            repeat(columns - group.size) { Spacer(Modifier.weight(1f)) }
        }
    }
}

@Composable
private fun LibraryFolderIcon() {
    val colors = MaterialTheme.colorScheme
    Canvas(Modifier.size(width = 62.dp, height = 51.dp)) {
        scale(size.width / 62f, size.height / 51f, pivot = Offset.Zero) {
            val back = Path().apply {
                moveTo(6f, 9f)
                quadraticTo(6f, 4f, 11f, 4f)
                lineTo(24f, 4f)
                quadraticTo(27f, 4f, 30f, 8f)
                lineTo(52f, 8f)
                quadraticTo(57f, 8f, 57f, 14f)
                lineTo(57f, 42f)
                quadraticTo(57f, 47f, 52f, 47f)
                lineTo(11f, 47f)
                quadraticTo(6f, 47f, 6f, 42f)
                close()
            }
            drawPath(back, colors.primary.copy(alpha = 0.54f))
            val front = Path().apply {
                moveTo(4f, 22f)
                quadraticTo(4f, 16f, 10f, 16f)
                lineTo(53f, 16f)
                quadraticTo(59f, 16f, 59f, 22f)
                lineTo(57f, 42f)
                quadraticTo(56f, 47f, 51f, 47f)
                lineTo(11f, 47f)
                quadraticTo(6f, 47f, 5f, 42f)
                close()
            }
            drawPath(front, colors.primaryContainer)
        }
    }
}
