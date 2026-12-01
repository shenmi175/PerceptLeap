package com.perceptleap.android.composeprobe.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.TextButton
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

@Composable
fun HomeScreen(
    state: HomeUiState,
    updatedAt: Map<String, String?>,
    onOpenLibrary: () -> Unit,
    onAction: (WorkspaceAction) -> Unit,
) {
    var cards by rememberSaveable { mutableStateOf(false) }
    var showAllRecent by rememberSaveable { mutableStateOf(false) }
    var showReminders by rememberSaveable { mutableStateOf(false) }
    val recent = remember(state.recent, state.continueNote?.id, updatedAt) {
        state.recent.filterNot { it.id == state.continueNote?.id }.map { note ->
            RecentNote(note, HomeDate.from(updatedAt[note.id]))
        }
    }
    val displayedRecent = remember(recent, showAllRecent) {
        val visible = if (showAllRecent) recent else recent.take(4)
        visible.groupBy { it.date?.group ?: "更早" }
    }
    val reminders = remember(state.reminders) { state.reminders.filterNot(WorkspaceReminder::completed) }
    val hasNotes = state.continueNote != null || recent.isNotEmpty()
    val hasContent = hasNotes || state.notebooks.isNotEmpty() || reminders.isNotEmpty()

    Box(Modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier.fillMaxSize().testTag("home-screen"),
            contentPadding = PaddingValues(
                start = WorkspaceDesign.Horizontal,
                end = WorkspaceDesign.Horizontal,
                top = WorkspaceDesign.Small,
                bottom = 96.dp,
            ),
        ) {
            state.error?.let { message ->
                item("home-error", contentType = "notice") { InlineError(message) { onAction(WorkspaceAction.Refresh) } }
            }
            if (state.loading && !hasContent) {
                item("home-load", contentType = "notice") { WorkspaceNotice("正在加载知识库", loading = true) }
            }

            state.continueNote?.let { note ->
                item("home-continue", contentType = "resume") {
                    HomeDocumentPreview(note, onAction)
                }
            }

            if (!hasNotes && !state.loading && state.error == null) {
                item("home-empty", contentType = "notice") {
                    WorkspaceNotice("还没有笔记", actionLabel = "新建笔记", action = { onAction(WorkspaceAction.QuickCreate()) })
                }
            }
            if (displayedRecent.isNotEmpty()) {
                item("home-recent", contentType = "heading") {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.weight(1f)) { HomeSectionTitle("最近编辑", Modifier.testTag("home-recent")) }
                        TextButton(onClick = { cards = !cards }) { Text(if (cards) "列表视图" else "卡片视图") }
                    }
                }
                displayedRecent.forEach { (day, entries) ->
                    item("home-date-" + day, contentType = "date") {
                        Text(
                            day,
                            modifier = Modifier.padding(top = WorkspaceDesign.Small, bottom = WorkspaceDesign.Small)
                                .semantics { heading() },
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            style = MaterialTheme.typography.labelSmall,
                        )
                    }
                    items(entries, key = { "home-recent-" + it.note.id }, contentType = { "note" }) { entry ->
                        HomeNoteRow(entry.note, onAction, timestamp = entry.date?.time, card = cards)
                    }
                }
                if (recent.size > 4) {
                    item("home-recent-disclosure", contentType = "disclosure") {
                        HomeDisclosure(
                            if (showAllRecent) "收起最近编辑" else "更多最近编辑",
                            showAllRecent,
                            Modifier.testTag("home-more-recent"),
                        ) { showAllRecent = !showAllRecent }
                    }
                }
            }

            if (state.notebooks.isNotEmpty()) {
                item("home-notebooks", contentType = "notebooks") {
                    HomeNotebooks(state.notebooks.take(2), onOpenLibrary, onAction)
                }
            }

            if (reminders.isNotEmpty()) {
                item("home-reminders", contentType = "disclosure") {
                    HomeDisclosure("提醒 · ${reminders.size}", showReminders, Modifier.testTag("home-reminders")) {
                        showReminders = !showReminders
                    }
                }
                if (showReminders) {
                    items(reminders, key = { "home-reminder-" + it.id }, contentType = { "reminder" }) { reminder ->
                        ReminderRow(reminder, onAction)
                    }
                }
            }
        }
        ExtendedFloatingActionButton(
            onClick = { onAction(WorkspaceAction.QuickCreate()) },
            modifier = Modifier.align(Alignment.BottomEnd).padding(WorkspaceDesign.Horizontal).testTag("quick-create"),
            containerColor = MaterialTheme.colorScheme.primary,
            contentColor = MaterialTheme.colorScheme.onPrimary,
            icon = { WorkspaceGlyph(Glyph.Add) },
            text = { Text("新建笔记") },
        )
    }
}

@Composable
private fun HomeSectionTitle(title: String, modifier: Modifier = Modifier) {
    Text(
        title,
        modifier.padding(top = WorkspaceDesign.Large, bottom = WorkspaceDesign.Small).semantics { heading() },
        color = MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.titleLarge,
    )
}

@Composable
private fun HomeNotebooks(
    entries: List<WorkspaceEntry>,
    onOpenLibrary: () -> Unit,
    onAction: (WorkspaceAction) -> Unit,
) {
    Column(Modifier.fillMaxWidth().testTag("home-notebooks")) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                "常用知识库",
                Modifier.weight(1f).semantics { heading() },
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Row(
                Modifier.heightIn(min = WorkspaceDesign.TouchTarget)
                    .clickable(role = Role.Button, onClickLabel = "查看全部知识库", onClick = onOpenLibrary)
                    .testTag("home-library-all").padding(start = WorkspaceDesign.Small),
                horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("全部", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                WorkspaceGlyph(Glyph.Next, Modifier.size(WorkspaceDesign.CompactIcon), MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Medium)) {
            entries.forEach { notebook ->
                Column(
                    Modifier.weight(1f).heightIn(min = 94.dp)
                        .clip(MaterialTheme.shapes.large)
                        .background(MaterialTheme.colorScheme.surfaceContainerLow)
                        .homeEntryAction(notebook, onAction)
                        .testTag("entry-notebook-${notebook.id}")
                        .padding(WorkspaceDesign.Medium),
                    verticalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small),
                ) {
                    WorkspaceGlyph(Glyph.Folder, Modifier.size(26.dp), MaterialTheme.colorScheme.primary)
                    Text(notebook.displayTitle, color = MaterialTheme.colorScheme.onSurface,
                        style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

@Composable
private fun HomeDocumentPreview(note: WorkspaceEntry, onAction: (WorkspaceAction) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(
        Modifier.fillMaxWidth().padding(top = WorkspaceDesign.Small)
            .clip(MaterialTheme.shapes.extraLarge)
            .background(colors.surfaceContainer)
            .homeEntryAction(note, onAction)
            .testTag("home-continue")
            .padding(WorkspaceDesign.Large),
        verticalArrangement = Arrangement.spacedBy(WorkspaceDesign.Medium),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            WorkspaceGlyph(Glyph.Clock, Modifier.size(18.dp), colors.primary)
            Text(
                "继续工作", Modifier.weight(1f).padding(start = WorkspaceDesign.Small).semantics { heading() },
                style = MaterialTheme.typography.labelLarge, color = colors.primary,
            )
            WorkspaceGlyph(Glyph.Next, Modifier.size(18.dp), colors.primary)
        }
        Column(
            Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium)
                .background(colors.surface).padding(WorkspaceDesign.Large),
            verticalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small),
        ) {
            note.path?.takeIf(String::isNotBlank)?.let {
                Text(it, color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelMedium,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text(note.displayTitle, color = colors.onSurface, style = MaterialTheme.typography.headlineSmall,
                maxLines = 3, overflow = TextOverflow.Ellipsis)
            if (!note.detail.isNullOrBlank()) {
                Text(note.detail, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge,
                    maxLines = 4, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun HomeNoteRow(
    note: WorkspaceEntry,
    onAction: (WorkspaceAction) -> Unit,
    timestamp: String? = null,
    card: Boolean = false,
) {
    val colors = MaterialTheme.colorScheme
    val surface = if (card) Modifier.padding(vertical = 4.dp).clip(MaterialTheme.shapes.medium)
        .background(colors.surfaceContainerLow) else Modifier
    Row(
        surface.fillMaxWidth().heightIn(min = WorkspaceDesign.Row).homeEntryAction(note, onAction)
            .testTag("entry-note-${note.id}")
            .padding(horizontal = if (card) WorkspaceDesign.Medium else 0.dp, vertical = if (card) WorkspaceDesign.Medium else WorkspaceDesign.Small),
        horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Medium),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WorkspaceGlyph(Glyph.Note, Modifier.size(WorkspaceDesign.CompactIcon), colors.onSurfaceVariant)
        Column(Modifier.weight(1f)) {
            Text(
                note.displayTitle, color = colors.onSurface,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            if (card && !note.detail.isNullOrBlank()) {
                Text(note.detail, Modifier.padding(top = 4.dp), color = colors.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
            note.path?.takeIf(String::isNotBlank)?.let {
                Text(it, color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (timestamp != null) {
            Text(timestamp, color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelSmall, maxLines = 1)
        }
    }
}

@Composable
private fun HomeDisclosure(label: String, expanded: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Row(
        modifier.fillMaxWidth().heightIn(min = WorkspaceDesign.TouchTarget)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { stateDescription = if (expanded) "已展开" else "已收起" },
        horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        WorkspaceGlyph(
            if (expanded) Glyph.ChevronDown else Glyph.Next,
            Modifier.size(WorkspaceDesign.CompactIcon), MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    HomeDivider()
}

@Composable
private fun ReminderRow(reminder: WorkspaceReminder, onAction: (WorkspaceAction) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = WorkspaceDesign.Row), verticalAlignment = Alignment.CenterVertically) {
        Checkbox(
            checked = reminder.completed,
            onCheckedChange = { if (it) onAction(WorkspaceAction.CompleteReminder(reminder)) },
            modifier = Modifier.semantics { contentDescription = "完成提醒：${reminder.title}" },
        )
        val open = if (reminder.noteId != null) {
            Modifier.clickable(role = Role.Button) { onAction(WorkspaceAction.OpenReminder(reminder)) }
        } else Modifier
        Column(Modifier.weight(1f).heightIn(min = WorkspaceDesign.TouchTarget).then(open).padding(vertical = WorkspaceDesign.Small)) {
            Text(reminder.title, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            reminder.due?.takeIf(String::isNotBlank)?.let { stamp ->
                Text(
                    HomeDate.dueTime(stamp), color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
    HomeDivider()
}

@Composable
private fun HomeDivider() = HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

@Composable
private fun Modifier.homeEntryAction(entry: WorkspaceEntry, onAction: (WorkspaceAction) -> Unit): Modifier {
    val haptic = LocalHapticFeedback.current
    val canShowActions = entry.kind == EntryKind.Note || entry.editable || entry.deletable
    return combinedClickable(
        role = Role.Button,
        onClickLabel = "打开",
        onLongClickLabel = if (canShowActions) "更多操作" else null,
        onClick = { onAction(WorkspaceAction.OpenEntry(entry)) },
        onLongClick = if (canShowActions) ({
            haptic.performHapticFeedback(HapticFeedbackType.ContextClick)
            onAction(WorkspaceAction.ShowActions(entry))
        }) else null,
    )
}

internal fun LazyListScope.homeEntries(
    section: String,
    title: String,
    entries: List<WorkspaceEntry>,
    onAction: (WorkspaceAction) -> Unit,
) {
    if (entries.isEmpty()) return
    item("entries-heading-" + section, contentType = "heading") { HomeSectionTitle(title) }
    items(entries, key = { "entries-$section-${it.kind.name}-${it.id}" }, contentType = { "entry" }) { entry ->
        EntryRow(entry, onAction)
    }
}

private data class RecentNote(val note: WorkspaceEntry, val date: HomeDate?)

private data class HomeDate(val group: String, val time: String) {
    companion object {
        fun dueTime(stamp: String): String = parse(stamp)?.let {
            SimpleDateFormat("M月d日 HH:mm", Locale.CHINA).format(it)
        } ?: stamp

        fun from(stamp: String?): HomeDate? {
            if (stamp.isNullOrBlank()) return null
            val time = parse(stamp) ?: return null
            val dayFormat = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT)
            val today = Calendar.getInstance()
            val yesterday = Calendar.getInstance().apply { add(Calendar.DATE, -1) }
            val group = when (dayFormat.format(time)) {
                dayFormat.format(today.time) -> "今天"
                dayFormat.format(yesterday.time) -> "昨天"
                else -> "更早"
            }
            val precision = if (group == "今天" || group == "昨天") "HH:mm" else "M月d日"
            return HomeDate(group, SimpleDateFormat(precision, Locale.CHINA).format(time))
        }

        private fun parse(stamp: String): Date? {
            val formats = listOf("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", "yyyy-MM-dd'T'HH:mm:ssXXX")
            return formats.firstNotNullOfOrNull { pattern ->
                val parser = SimpleDateFormat(pattern, Locale.ROOT).apply { isLenient = false }
                runCatching { parser.parse(stamp) }.getOrNull()
            }
        }
    }
}
