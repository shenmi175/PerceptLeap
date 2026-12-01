package com.perceptleap.android.composeprobe.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.perceptleap.android.composeprobe.R

internal val workspacePadding = WorkspaceDesign.Horizontal

@Composable
internal fun WorkspaceScaffold(
    selected: WorkspaceTab,
    onTab: (WorkspaceTab) -> Unit,
    topBar: @Composable () -> Unit = {},
    content: @Composable (PaddingValues) -> Unit,
) {
    Scaffold(
        modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)
            .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)),
        containerColor = MaterialTheme.colorScheme.background,
        topBar = topBar,
        bottomBar = { AppBottomNavigation(selected, onTab) },
        content = content,
    )
}

@Composable
internal fun AppTopBar(onAccount: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().background(colors.surface).statusBarsPadding()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = workspacePadding, end = WorkspaceDesign.Small)
                .heightIn(min = WorkspaceDesign.TopBar),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BrandMark(Modifier.size(WorkspaceDesign.Icon))
            Text(
                "我的笔记",
                modifier = Modifier.weight(1f).padding(start = WorkspaceDesign.Medium).semantics { heading() },
                style = MaterialTheme.typography.headlineMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            IconButton(onClick = onAccount, modifier = Modifier.size(WorkspaceDesign.TouchTarget).testTag("home-account")) {
                Box(
                    Modifier.size(28.dp).background(colors.surfaceContainer, CircleShape)
                        .semantics { contentDescription = "账户" },
                    contentAlignment = Alignment.Center,
                ) {
                    WorkspaceGlyph(Glyph.Profile, Modifier.size(WorkspaceDesign.CompactIcon), colors.onSurfaceVariant)
                }
            }
        }
        HorizontalDivider(color = colors.outlineVariant)
    }
}

@Composable
private fun AppBottomNavigation(selected: WorkspaceTab, onTab: (WorkspaceTab) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxWidth().background(colors.surface)) {
        HorizontalDivider(color = colors.outlineVariant)
        Row(Modifier.fillMaxWidth().navigationBarsPadding().selectableGroup()) {
            WorkspaceTab.entries.forEach { tab ->
                val active = tab == selected
                val color = if (active) colors.primary else colors.onSurfaceVariant
                Column(
                    modifier = Modifier.weight(1f).heightIn(min = WorkspaceDesign.Row)
                        .selectable(active, role = Role.Tab, onClick = { onTab(tab) })
                        .testTag("tab-" + tab.name.lowercase()),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
                ) {
                    WorkspaceGlyph(tab.glyph, Modifier.padding(top = 3.dp).size(WorkspaceDesign.Icon), color)
                    Text(tab.label, color = color, style = MaterialTheme.typography.labelMedium,
                        fontWeight = if (active) FontWeight.Bold else FontWeight.Normal, maxLines = 1)
                }
            }
        }
    }
}

private val WorkspaceTab.glyph: Glyph
    get() = when (this) {
        WorkspaceTab.Home -> Glyph.Home
        WorkspaceTab.Library -> Glyph.Library
        WorkspaceTab.Search -> Glyph.Search
        WorkspaceTab.Profile -> Glyph.Profile
    }

@Composable
internal fun BrandMark(modifier: Modifier = Modifier.size(44.dp)) {
    Image(painterResource(R.drawable.perceptleap_mark), contentDescription = null, modifier = modifier)
}

@Composable
internal fun PageHeading(
    title: String,
    modifier: Modifier = Modifier,
    overline: String? = null,
    leading: (@Composable () -> Unit)? = null,
    action: (@Composable () -> Unit)? = null,
) {
    Row(
        modifier = modifier.fillMaxWidth().heightIn(min = WorkspaceDesign.TopBar),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small),
    ) {
        leading?.invoke()
        Column(Modifier.weight(1f)) {
            if (!overline.isNullOrBlank()) {
                Text(
                    overline,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                title,
                modifier = Modifier.semantics { heading() },
                style = MaterialTheme.typography.headlineMedium,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        action?.invoke()
    }
}

@Composable
internal fun SectionTitle(title: String, action: (@Composable () -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 32.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(title, modifier = Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleMedium)
        action?.invoke()
    }
}

@Composable
internal fun InlineError(message: String, action: (() -> Unit)? = null) {
    Surface(
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.errorContainer,
        contentColor = MaterialTheme.colorScheme.onErrorContainer,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier.padding(start = 16.dp, end = 8.dp, top = 5.dp, bottom = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(message, Modifier.weight(1f).padding(vertical = 8.dp), style = MaterialTheme.typography.bodySmall)
            if (action != null) TextButton(onClick = action) { Text("重试") }
        }
    }
}

@Composable
internal fun WorkspaceNotice(
    title: String,
    detail: String? = null,
    icon: Glyph = Glyph.Note,
    loading: Boolean = false,
    actionLabel: String? = null,
    action: (() -> Unit)? = null,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = WorkspaceDesign.Medium, vertical = WorkspaceDesign.Large),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        if (loading) {
            CircularProgressIndicator(
                modifier = Modifier.size(28.dp).padding(bottom = 2.dp),
                strokeWidth = 2.5.dp,
            )
        } else {
            WorkspaceGlyph(icon, Modifier.size(WorkspaceDesign.Icon), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(title, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleMedium)
        if (detail != null) {
            Text(
                detail,
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (action != null && actionLabel != null) {
            TextButton(onClick = action) { Text(actionLabel) }
        }
    }
}

@Composable
internal fun EntryRow(
    entry: WorkspaceEntry,
    onAction: (WorkspaceAction) -> Unit,
    modifier: Modifier = Modifier,
    query: String = "",
    showDetails: Boolean = true,
) {
    val haptic = LocalHapticFeedback.current
    val accent = MaterialTheme.colorScheme.primary
    val line = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.65f)
    Row(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = WorkspaceDesign.Row)
            .drawBehind {
                val y = size.height - 0.5.dp.toPx()
                drawLine(line, Offset(30.dp.toPx(), y), Offset(size.width, y), strokeWidth = 1.dp.toPx())
            }
            .combinedClickable(
                role = Role.Button,
                onClickLabel = "打开",
                onLongClickLabel = "更多操作",
                onClick = { onAction(WorkspaceAction.OpenEntry(entry)) },
                onLongClick = { onAction(WorkspaceAction.ShowActions(entry)) },
            )
            .testTag("entry-" + entry.kind.name.lowercase() + "-" + entry.id),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small),
    ) {
        EntryMark(entry)
        Column(
            Modifier.weight(1f).padding(vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    highlight(entry.displayTitle, query, accent),
                    modifier = Modifier.weight(1f, fill = false),
                    style = MaterialTheme.typography.titleMedium,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                if (entry.favorite) {
                    WorkspaceGlyph(
                        Glyph.Star,
                        tint = MaterialTheme.colorScheme.tertiary,
                        modifier = Modifier.size(14.dp),
                        label = "已收藏",
                    )
                }
            }
            if (!entry.path.isNullOrBlank()) {
                Text(
                    entry.path,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (showDetails && !entry.detail.isNullOrBlank()) {
                Text(
                    highlight(entry.detail.take(220), query, accent),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = if (query.isBlank()) 1 else 3,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (query.isNotBlank() && entry.tags.isNotEmpty()) {
                val tagQuery = query.trim().removePrefix("#").trim()
                val matchingTagsFirst = entry.tags.sortedByDescending { it.contains(tagQuery, ignoreCase = true) }
                Text(
                    highlight(matchingTagsFirst.take(4).joinToString(" · "), tagQuery, accent),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        IconButton(onClick = {
            haptic.performHapticFeedback(HapticFeedbackType.ContextClick)
            onAction(WorkspaceAction.ShowActions(entry))
        }, modifier = Modifier.size(WorkspaceDesign.TouchTarget)) {
            WorkspaceGlyph(
                Glyph.More,
                modifier = Modifier.size(WorkspaceDesign.CompactIcon),
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                label = entry.displayTitle + " 的更多操作",
            )
        }
    }
}

internal val WorkspaceEntry.displayTitle: String
    get() = title.ifBlank { if (kind == EntryKind.Note) "无标题笔记" else "无标题笔记本" }

@Composable
internal fun EntryMark(entry: WorkspaceEntry, modifier: Modifier = Modifier.size(WorkspaceDesign.Icon)) {
    val notebook = entry.kind == EntryKind.Notebook
    Box(modifier, contentAlignment = Alignment.Center) {
        val icon = entry.icon?.trim()?.takeIf { it.isNotEmpty() && it.length <= 8 && it.none(Char::isLetterOrDigit) }
        if (icon != null) {
            Text(icon, style = MaterialTheme.typography.titleMedium, maxLines = 1)
        } else {
            WorkspaceGlyph(
                if (notebook) Glyph.Folder else Glyph.Note,
                modifier = Modifier.size(WorkspaceDesign.CompactIcon),
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

private fun highlight(text: String, input: String, accent: Color) = buildAnnotatedString {
    append(text)
    val query = input.trim()
    if (query.isNotEmpty()) {
        var from = 0
        while (from < text.length) {
            val start = text.indexOf(query, startIndex = from, ignoreCase = true)
            if (start < 0) break
            val end = start + query.length
            addStyle(
                SpanStyle(color = accent, fontWeight = FontWeight.SemiBold, background = accent.copy(alpha = 0.12f)),
                start,
                end,
            )
            from = end
        }
    }
}

internal enum class Glyph {
    Home, Library, Search, Profile, Add, Note, Folder, Back, Next, Sort, Clock, Star, Settings,
    More, Check, ChevronDown, Trash,
}

@Composable
internal fun WorkspaceGlyph(
    glyph: Glyph,
    modifier: Modifier = Modifier.size(24.dp),
    tint: Color = Color.Unspecified,
    label: String? = null,
) {
    val color = if (tint == Color.Unspecified) LocalContentColor.current else tint
    val semanticModifier = if (label == null) modifier else modifier.semantics { contentDescription = label }
    Canvas(semanticModifier) {
        withTransform({ scale(size.width / 24f, size.height / 24f, pivot = Offset.Zero) }) {
            drawGlyph(glyph, color)
        }
    }
}

private fun DrawScope.drawGlyph(glyph: Glyph, color: Color) {
    val stroke = Stroke(width = 1.65f, cap = StrokeCap.Round, join = StrokeJoin.Round)
    fun path(vararg coords: Pair<Float, Float>, closed: Boolean = false) {
        val drawing = Path().apply {
            moveTo(coords.first().first, coords.first().second)
            coords.drop(1).forEach { (x, y) -> lineTo(x, y) }
            if (closed) close()
        }
        drawPath(drawing, color, style = stroke)
    }
    fun circle(x: Float, y: Float, r: Float) = drawCircle(color, r, Offset(x, y), style = stroke)
    when (glyph) {
        Glyph.Home -> {
            path(3f to 10f, 12f to 3f, 21f to 10f, 19f to 10f, 19f to 21f, 5f to 21f, 5f to 10f, closed = true)
            path(10f to 21f, 10f to 15f, 14f to 15f, 14f to 21f)
        }
        Glyph.Library -> {
            path(4f to 4f, 8f to 4f, 8f to 19f, 4f to 19f, closed = true)
            path(8f to 5f, 12f to 5f, 12f to 19f)
            path(13f to 6f, 17f to 5f, 20f to 18f, 16f to 19f, closed = true)
            path(3f to 21f, 21f to 21f)
        }
        Glyph.Search -> {
            circle(10.5f, 10.5f, 6.25f)
            path(15f to 15f, 20.5f to 20.5f)
        }
        Glyph.Profile -> {
            circle(12f, 8f, 3.4f)
            val shoulders = Path().apply {
                moveTo(4.5f, 20f)
                cubicTo(4.5f, 13f, 19.5f, 13f, 19.5f, 20f)
                close()
            }
            drawPath(shoulders, color, style = stroke)
        }
        Glyph.Add -> {
            path(5f to 12f, 19f to 12f)
            path(12f to 5f, 12f to 19f)
        }
        Glyph.Note -> {
            path(5f to 3f, 14f to 3f, 19f to 8f, 19f to 21f, 5f to 21f, closed = true)
            path(14f to 3f, 14f to 8f, 19f to 8f)
            path(8.5f to 12f, 15.5f to 12f)
            path(8.5f to 16f, 14f to 16f)
        }
        Glyph.Folder -> path(3f to 6f, 10f to 6f, 12f to 8f, 21f to 8f, 21f to 19f, 3f to 19f, closed = true)
        Glyph.Back -> {
            path(13.5f to 5.5f, 7f to 12f, 13.5f to 18.5f)
            path(7.5f to 12f, 20f to 12f)
        }
        Glyph.Next -> path(9.5f to 6.5f, 15f to 12f, 9.5f to 17.5f)
        Glyph.Sort -> {
            path(4f to 6f, 20f to 6f)
            path(4f to 12f, 16f to 12f)
            path(4f to 18f, 12f to 18f)
        }
        Glyph.Clock -> {
            circle(12f, 12f, 8f)
            path(12f to 7.5f, 12f to 12f, 15f to 14f)
        }
        Glyph.Star -> path(
            12f to 3f, 14.6f to 8.6f, 21f to 9.5f, 16.4f to 14f, 17.4f to 20.3f,
            12f to 17.3f, 6.6f to 20.3f, 7.6f to 14f, 3f to 9.5f, 9.4f to 8.6f, closed = true,
        )
        Glyph.Settings -> {
            path(4f to 7f, 20f to 7f)
            path(4f to 12f, 20f to 12f)
            path(4f to 17f, 20f to 17f)
            path(8f to 5f, 8f to 9f)
            path(15f to 10f, 15f to 14f)
            path(10f to 15f, 10f to 19f)
        }
        Glyph.More -> listOf(6f, 12f, 18f).forEach { y -> drawCircle(color, 1.25f, Offset(12f, y)) }
        Glyph.Check -> path(5f to 12f, 9.5f to 16.5f, 19f to 7f)
        Glyph.ChevronDown -> path(6.5f to 9.5f, 12f to 15f, 17.5f to 9.5f)
        Glyph.Trash -> {
            path(4f to 7f, 20f to 7f)
            path(9f to 7f, 9f to 4f, 15f to 4f, 15f to 7f)
            path(6f to 7f, 7f to 20f, 17f to 20f, 18f to 7f)
            path(10f to 10f, 10f to 17f)
            path(14f to 10f, 14f to 17f)
        }
    }
}
