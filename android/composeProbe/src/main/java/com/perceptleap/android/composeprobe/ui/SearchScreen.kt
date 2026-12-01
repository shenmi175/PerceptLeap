package com.perceptleap.android.composeprobe.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
fun SearchScreen(
    state: SearchUiState,
    onQueryChange: (String) -> Unit,
    onAction: (WorkspaceAction) -> Unit,
) {
    val focus = LocalFocusManager.current
    val listState = rememberLazyListState()
    var scopeId by rememberSaveable { mutableStateOf<String?>(null) }
    var scopeMenu by remember { mutableStateOf(false) }
    val scope = state.scopes.firstOrNull { it.id == scopeId }
    val results = if (scope == null) state.items else state.items.filter { it.notebookId == scope.id }
    fun submit(query: String) {
        if (query.isNotBlank()) {
            focus.clearFocus()
            onAction(WorkspaceAction.SubmitSearch(query.trim()))
        }
    }
    Column(Modifier.fillMaxSize().imePadding().testTag("search-screen")) {
        PageHeading("搜索", modifier = Modifier.padding(horizontal = workspacePadding))
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = workspacePadding).padding(bottom = WorkspaceDesign.Small),
            horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            SearchInput(
                value = state.query,
                onChange = onQueryChange,
                onSubmit = { submit(state.query) },
                modifier = Modifier.weight(1f),
            )
            TextButton(
                enabled = state.query.isNotBlank(),
                onClick = { submit(state.query) },
                modifier = Modifier.heightIn(min = WorkspaceDesign.TouchTarget).testTag("search-submit"),
            ) {
                Text("搜索")
            }
        }
        if (state.scopes.isNotEmpty()) {
            Box(Modifier.padding(horizontal = workspacePadding)) {
                TextButton(onClick = { scopeMenu = true }, modifier = Modifier.testTag("search-scope")) {
                    Text(scope?.title ?: "全部知识库", maxLines = 1, overflow = TextOverflow.Ellipsis)
                    WorkspaceGlyph(Glyph.ChevronDown, Modifier.size(WorkspaceDesign.CompactIcon))
                }
                DropdownMenu(expanded = scopeMenu, onDismissRequest = { scopeMenu = false }) {
                    DropdownMenuItem(text = { Text("全部知识库") }, onClick = { scopeId = null; scopeMenu = false })
                    state.scopes.forEach { notebook ->
                        DropdownMenuItem(
                            text = { Text(notebook.path ?: notebook.title, maxLines = 2, overflow = TextOverflow.Ellipsis) },
                            onClick = { scopeId = notebook.id; scopeMenu = false },
                        )
                    }
                }
            }
        }
        if (state.loading && results.isNotEmpty()) LinearProgressIndicator(Modifier.fillMaxWidth())

        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxWidth().weight(1f).testTag("search-list"),
            contentPadding = PaddingValues(start = workspacePadding, end = workspacePadding, bottom = WorkspaceDesign.Large),
        ) {
            state.error?.let { message ->
                item("search-error") { InlineError(message) { submit(state.query) } }
            }
            when {
                state.query.isBlank() -> {
                    if (state.history.isNotEmpty()) {
                        item("search-history-heading") {
                            SectionTitle("搜索历史") {
                                TextButton(onClick = { onAction(WorkspaceAction.ClearSearchHistory) }) { Text("清除") }
                            }
                        }
                        items(state.history.distinct().take(12), key = { "history-" + it }) { query ->
                            Row(
                                modifier = Modifier.fillMaxWidth().heightIn(min = WorkspaceDesign.TouchTarget).clickable(
                                    onClickLabel = "再次搜索",
                                    role = Role.Button,
                                ) {
                                    onQueryChange(query)
                                    submit(query)
                                },
                                horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Medium),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                WorkspaceGlyph(
                                    Glyph.Clock,
                                    modifier = Modifier.size(WorkspaceDesign.CompactIcon),
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                Text(query, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                        }
                    }
                    if (state.recent.isNotEmpty()) {
                        homeEntries("search-recent", "最近访问", state.recent, onAction)
                    } else if (state.history.isEmpty()) {
                        item("search-start") { WorkspaceNotice("查找笔记", detail = "输入标题、正文或标签关键词。", icon = Glyph.Search) }
                    }
                }
                results.isEmpty() && state.loading -> {
                    item("search-loading") { WorkspaceNotice("正在搜索", icon = Glyph.Search, loading = true) }
                }
                results.isEmpty() && state.submitted && state.error == null -> {
                    item("search-empty") {
                        WorkspaceNotice("没有找到相关笔记", detail = "试试其他关键词。", icon = Glyph.Search)
                    }
                }
                else -> {
                    items(results, key = { it.kind.name + "-" + it.id }) { entry ->
                        EntryRow(entry, onAction, query = state.query)
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchInput(value: String, onChange: (String) -> Unit, onSubmit: () -> Unit, modifier: Modifier) {
    val colors = MaterialTheme.colorScheme
    val type = MaterialTheme.typography.bodyMedium
    val label = "标题、正文或标签"
    val shape = MaterialTheme.shapes.small
    var focused by remember { mutableStateOf(false) }
    val focusRing = if (focused) Modifier.border(1.dp, colors.primary, shape) else Modifier
    Row(
        modifier = modifier.clip(shape).background(colors.surfaceContainerLow).then(focusRing),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WorkspaceGlyph(
            Glyph.Search,
            modifier = Modifier.padding(horizontal = WorkspaceDesign.Medium).size(WorkspaceDesign.CompactIcon),
            tint = colors.onSurfaceVariant,
        )
        BasicTextField(
            value = value,
            onValueChange = onChange,
            modifier = Modifier.weight(1f).heightIn(min = WorkspaceDesign.TouchTarget)
                .onFocusChanged { focused = it.isFocused }
                .semantics { contentDescription = label }.testTag("search-query"),
            textStyle = type.copy(color = colors.onSurface),
            cursorBrush = SolidColor(colors.primary),
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onSubmit() }),
            decorationBox = { content ->
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
                    if (value.isEmpty()) {
                        Text(
                            label, modifier = Modifier.clearAndSetSemantics {}, color = colors.onSurfaceVariant,
                            style = type, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                    content()
                }
            },
        )
        if (value.isNotEmpty()) {
            IconButton(onClick = { onChange("") }) {
                Icon(Icons.Filled.Close, contentDescription = "清除搜索", tint = colors.onSurfaceVariant)
            }
        } else {
            Spacer(Modifier.width(WorkspaceDesign.Medium))
        }
    }
}
