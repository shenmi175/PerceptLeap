package com.perceptleap.android.composeprobe.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WorkspaceSheets(
    sheet: WorkspaceSheet?,
    onDismiss: () -> Unit,
    onAction: (WorkspaceAction) -> Unit,
) {
    if (sheet == null) return

    when (sheet) {
        is WorkspaceSheet.Trash -> ConfirmAction(
            title = "移入回收站？",
            detail = "「" + sheet.entry.displayTitle + "」将移入回收站。",
            button = "移入回收站",
            busy = sheet.busy,
            error = sheet.error,
            onDismiss = onDismiss,
            onConfirm = { onAction(WorkspaceAction.Trash(sheet.entry)) },
        )
        WorkspaceSheet.ClearCache -> ConfirmAction(
            title = "清理本地缓存？",
            detail = "下次打开笔记时会重新下载。账户下的草稿会保留。",
            button = "清理缓存",
            onDismiss = onDismiss,
            onConfirm = { onAction(WorkspaceAction.ClearCache) },
        )
        is WorkspaceSheet.SignOut -> ConfirmAction(
            title = "退出登录？",
            detail = if (sheet.draftCount > 0) {
                "此账户的 " + sheet.draftCount + " 份草稿会保存在本机，重新登录后可恢复。"
            } else "重新登录后可继续访问知识库。",
            button = "退出登录",
            onDismiss = onDismiss,
            onConfirm = { onAction(WorkspaceAction.SignOut) },
        )
        else -> {
            val busy = when (sheet) {
                is WorkspaceSheet.Create -> sheet.busy
                is WorkspaceSheet.Rename -> sheet.busy
                is WorkspaceSheet.Move -> sheet.busy
                else -> false
            }
            ModalBottomSheet(
                sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
                onDismissRequest = { if (!busy) onDismiss() },
                containerColor = MaterialTheme.colorScheme.surface,
            ) {
                Column(
                    Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                        .padding(start = workspacePadding, end = workspacePadding, bottom = WorkspaceDesign.Large),
                    verticalArrangement = Arrangement.spacedBy(WorkspaceDesign.Medium),
                ) {
                    when (sheet) {
                        is WorkspaceSheet.Create -> CreateSheet(sheet, onAction)
                        is WorkspaceSheet.EntryMenu -> EntryMenu(sheet.entry, onAction)
                        is WorkspaceSheet.Rename -> RenameSheet(sheet, onAction)
                        is WorkspaceSheet.Move -> MoveSheet(sheet, onAction)
                        else -> Unit
                    }
                }
            }
        }
    }
}

@Composable
private fun CreateSheet(sheet: WorkspaceSheet.Create, onAction: (WorkspaceAction) -> Unit) {
    val focus = LocalFocusManager.current
    var kindName by rememberSaveable { mutableStateOf(EntryKind.Note.name) }
    val kind = EntryKind.valueOf(kindName)
    var title by rememberSaveable { mutableStateOf("") }
    var selected by rememberSaveable(sheet.parent?.key) { mutableStateOf(sheet.parent?.key) }
    var showPlaces by rememberSaveable { mutableStateOf(false) }
    val places = (listOfNotNull(sheet.parent) + sheet.destinations).distinctBy { it.key }
    val destination = places.find { it.key == selected }
    val submit = {
        if (title.isNotBlank() && !sheet.busy) {
            focus.clearFocus()
            onAction(WorkspaceAction.Create(kind, title.trim(), destination))
        }
    }

    Text("新建", style = MaterialTheme.typography.titleLarge)
    Row(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Medium)) {
        EntryKind.entries.forEach { type ->
            val active = type == kind
            Column(
                modifier = Modifier.weight(1f).heightIn(min = WorkspaceDesign.TouchTarget)
                    .selectable(active, enabled = !sheet.busy, role = Role.Tab) {
                        kindName = type.name
                        if (type == EntryKind.Notebook && destination?.kind == EntryKind.Note) selected = null
                    }
                    .testTag("create-kind-" + type.name.lowercase()),
                verticalArrangement = Arrangement.Bottom,
            ) {
                val colors = MaterialTheme.colorScheme
                Text(
                    type.label,
                    Modifier.padding(bottom = WorkspaceDesign.Small),
                    color = if (active) colors.primary else colors.onSurfaceVariant,
                    style = MaterialTheme.typography.labelLarge,
                )
                HorizontalDivider(color = if (active) colors.primary else colors.outlineVariant)
            }
        }
    }

    TitleInput(title, { title = it }, !sheet.busy, submit)
    val available = if (kind == EntryKind.Notebook) places.filter { it.kind == EntryKind.Notebook } else places
    if (available.isNotEmpty()) {
        val rootLabel = if (kind == EntryKind.Note) "默认笔记本" else "知识库顶层"
        val colors = MaterialTheme.colorScheme
        Row(
            modifier = Modifier.fillMaxWidth().heightIn(min = WorkspaceDesign.TouchTarget)
                .clickable(enabled = !sheet.busy, role = Role.Button) { showPlaces = !showPlaces }
                .semantics { stateDescription = if (showPlaces) "已展开" else "已收起" }
                .testTag("create-destination"),
            horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            WorkspaceGlyph(Glyph.Folder, Modifier.size(WorkspaceDesign.CompactIcon), colors.onSurfaceVariant)
            Text("位置", style = MaterialTheme.typography.labelLarge)
            Text(
                destination?.displayTitle ?: rootLabel, Modifier.weight(1f),
                color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodySmall,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            WorkspaceGlyph(if (showPlaces) Glyph.ChevronDown else Glyph.Next, Modifier.size(WorkspaceDesign.CompactIcon), colors.onSurfaceVariant)
        }
        if (showPlaces) {
            DestinationList(available, selected, allowRoot = true, enabled = !sheet.busy, rootLabel = rootLabel) {
                selected = it
                showPlaces = false
            }
        }
    }
    sheet.error?.let { InlineError(it) }
    SheetButton("新建" + kind.label, enabled = title.isNotBlank(), busy = sheet.busy, onClick = submit)
}

@Composable
private fun EntryMenu(entry: WorkspaceEntry, onAction: (WorkspaceAction) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        EntryMark(entry)
        Column(Modifier.weight(1f)) {
            Text(entry.displayTitle, style = MaterialTheme.typography.titleLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
            entry.path?.takeIf(String::isNotBlank)?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
    Column {
        if (entry.kind == EntryKind.Notebook) {
            MenuAction(if (entry.favorite) "取消固定" else "固定知识库", Glyph.Star) {
                onAction(WorkspaceAction.SetNotebookPinned(entry))
            }
        }
        if (entry.kind == EntryKind.Note) {
            MenuAction(if (entry.favorite) "取消收藏" else "收藏", Glyph.Star) {
                onAction(WorkspaceAction.ToggleFavorite(entry))
            }
            MenuAction("分享笔记链接", Glyph.Next) { onAction(WorkspaceAction.Share(entry)) }
        }
        if (entry.editable) {
            MenuAction("重命名", Glyph.Note) { onAction(WorkspaceAction.RequestRename(entry)) }
            MenuAction("移至", Glyph.Folder) { onAction(WorkspaceAction.RequestMove(entry)) }
        }
        if (entry.deletable) {
            MenuAction("移入回收站", Glyph.Trash, destructive = true) { onAction(WorkspaceAction.RequestTrash(entry)) }
        }
        if (entry.kind == EntryKind.Notebook && !entry.editable && !entry.deletable) {
            Text("只读笔记本", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
private fun MenuAction(label: String, glyph: Glyph, destructive: Boolean = false, onClick: () -> Unit) {
    val haptic = LocalHapticFeedback.current
    val color = if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = WorkspaceDesign.TouchTarget)
            .clickable(role = Role.Button) {
                haptic.performHapticFeedback(HapticFeedbackType.ContextClick)
                onClick()
            },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Medium),
    ) {
        WorkspaceGlyph(glyph, tint = color, modifier = Modifier.size(WorkspaceDesign.CompactIcon))
        Text(label, color = color, style = MaterialTheme.typography.bodyMedium)
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
private fun RenameSheet(sheet: WorkspaceSheet.Rename, onAction: (WorkspaceAction) -> Unit) {
    val focus = LocalFocusManager.current
    var title by rememberSaveable(sheet.entry.key) { mutableStateOf(sheet.entry.title) }
    val changed = title.isNotBlank() && title.trim() != sheet.entry.title
    val submit = {
        if (changed && !sheet.busy) {
            focus.clearFocus()
            onAction(WorkspaceAction.Rename(sheet.entry, title.trim()))
        }
    }
    Text("重命名" + sheet.entry.kind.label, style = MaterialTheme.typography.titleLarge)
    TitleInput(title, { title = it }, !sheet.busy, submit)
    sheet.error?.let { InlineError(it) }
    SheetButton("保存名称", enabled = changed, busy = sheet.busy, onClick = submit)
}

@Composable
private fun MoveSheet(sheet: WorkspaceSheet.Move, onAction: (WorkspaceAction) -> Unit) {
    var selected by rememberSaveable(sheet.entry.key) { mutableStateOf<String?>(null) }
    val rootAllowed = sheet.entry.kind == EntryKind.Notebook
    val destination = sheet.destinations.find { it.key == selected }
    Text("移至", style = MaterialTheme.typography.titleLarge)
    Text(sheet.entry.displayTitle, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    if (sheet.destinations.isNotEmpty() || rootAllowed) {
        DestinationList(
            entries = sheet.destinations,
            current = selected,
            allowRoot = rootAllowed,
            enabled = !sheet.busy,
            rootLabel = "知识库顶层",
            onSelection = { selected = it },
        )
    } else {
        WorkspaceNotice("没有可移动到的笔记本", icon = Glyph.Folder)
    }
    sheet.error?.let { InlineError(it) }
    SheetButton("确认移动", enabled = destination != null || rootAllowed, busy = sheet.busy) {
        onAction(WorkspaceAction.Move(sheet.entry, destination))
    }
}

@Composable
private fun DestinationList(
    entries: List<WorkspaceEntry>,
    current: String?,
    allowRoot: Boolean,
    enabled: Boolean,
    rootLabel: String,
    onSelection: (String?) -> Unit,
) {
    LazyColumn(
        Modifier.fillMaxWidth().heightIn(max = 165.dp).testTag("destination-list"),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        if (allowRoot) {
            item("root") { DestinationRow(rootLabel, null, current == null, enabled) { onSelection(null) } }
        }
        items(entries.distinctBy { it.key }, key = { it.key }) { entry ->
            DestinationRow(entry.displayTitle, entry.path, current == entry.key, enabled) { onSelection(entry.key) }
        }
    }
}

@Composable
private fun DestinationRow(
    title: String,
    path: String?,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        enabled = enabled,
        shape = MaterialTheme.shapes.medium,
        color = if (selected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerLow,
        contentColor = if (selected) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface,
        modifier = Modifier.fillMaxWidth().semantics { this.selected = selected },
    ) {
        Row(
            Modifier.heightIn(min = 50.dp).padding(horizontal = 10.dp, vertical = 5.dp),
            horizontalArrangement = Arrangement.spacedBy(7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            RadioButton(selected = selected, onClick = null, enabled = enabled, modifier = Modifier.size(36.dp).padding(8.dp))
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                path?.takeIf(String::isNotBlank)?.let {
                    Text(it, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

@Composable
private fun TitleInput(value: String, setValue: (String) -> Unit, enabled: Boolean, submit: () -> Unit) {
    OutlinedTextField(
        value = value,
        onValueChange = setValue,
        modifier = Modifier.fillMaxWidth().testTag("sheet-title-input"),
        label = { Text("名称") },
        enabled = enabled,
        singleLine = true,
        shape = MaterialTheme.shapes.medium,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { submit() }),
    )
}

@Composable
private fun SheetButton(label: String, enabled: Boolean, busy: Boolean, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        enabled = enabled && !busy,
        modifier = Modifier.fillMaxWidth().heightIn(min = WorkspaceDesign.TouchTarget).testTag("sheet-confirm"),
        shape = MaterialTheme.shapes.medium,
    ) {
        if (busy) {
            CircularProgressIndicator(Modifier.size(17.dp), strokeWidth = 2.dp)
            Text("正在处理", Modifier.padding(start = 8.dp))
        } else {
            Text(label)
        }
    }
}

@Composable
private fun ConfirmAction(
    title: String,
    detail: String,
    button: String,
    busy: Boolean = false,
    error: String? = null,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(detail)
                error?.let { InlineError(it) }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !busy) { Text("取消") } },
        confirmButton = {
            TextButton(
                onClick = onConfirm,
                enabled = !busy,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
                modifier = Modifier.testTag("confirm-destructive"),
            ) {
                if (busy) CircularProgressIndicator(Modifier.size(17.dp), strokeWidth = 2.dp)
                else Text(button)
            }
        },
    )
}

private val WorkspaceEntry.key: String get() = kind.name + "-" + id
