package com.perceptleap.android.composeprobe.ui

import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow

@Composable
fun ProfileScreen(state: ProfileUiState, onAction: (WorkspaceAction) -> Unit) {
    var expanded by rememberSaveable { mutableStateOf<ProfileSection?>(null) }
    fun toggle(section: ProfileSection) {
        expanded = if (expanded == section) null else section
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize().testTag("profile-screen"),
        contentPadding = PaddingValues(start = workspacePadding, end = workspacePadding, bottom = WorkspaceDesign.Large),
    ) {
        item("profile-heading") { PageHeading("我的") }
        item("profile-account") { AccountRow(state) }
        item("profile-notes") { SectionTitle("笔记") }
        item("profile-favorites") {
            ProfileDisclosure("收藏", expanded == ProfileSection.Favorites, "profile-favorites") {
                toggle(ProfileSection.Favorites)
            }
        }
        if (expanded == ProfileSection.Favorites) profileNotes("favorite", state.favorites, "暂无收藏", onAction)
        item("profile-recent") {
            ProfileDisclosure("最近访问", expanded == ProfileSection.Recent, "profile-recent") {
                toggle(ProfileSection.Recent)
            }
        }
        if (expanded == ProfileSection.Recent) profileNotes("recent", state.recent, "暂无最近访问", onAction)

        item("profile-settings") {
            Column(Modifier.padding(top = WorkspaceDesign.Medium)) { SectionTitle("设置") }
        }
        item("profile-theme") {
            ProfileDisclosure("外观", expanded == ProfileSection.Theme, "profile-appearance", state.theme.label) {
                toggle(ProfileSection.Theme)
            }
        }
        if (expanded == ProfileSection.Theme) {
            items(ThemeMode.entries, key = { "appearance-" + it.name }) { theme ->
                val selected = theme == state.theme
                Row(
                    modifier = Modifier.fillMaxWidth().heightIn(min = WorkspaceDesign.TouchTarget)
                        .selectable(selected, role = Role.RadioButton) { onAction(WorkspaceAction.SetTheme(theme)) }
                        .padding(start = WorkspaceDesign.Medium)
                        .testTag("theme-" + theme.name.lowercase()),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(theme.label, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                    if (selected) WorkspaceGlyph(Glyph.Check, tint = MaterialTheme.colorScheme.primary)
                }
            }
        }
        item("profile-sync") {
            ProfileDisclosure("同步与存储", expanded == ProfileSection.Sync, "profile-storage", state.syncStatus) {
                toggle(ProfileSection.Sync)
            }
        }
        if (expanded == ProfileSection.Sync) {
            item("profile-drafts") { ProfileRow("本地草稿", state.draftCount.toString() + " 篇") }
            item("profile-cache") {
                ProfileRow("缓存笔记", state.cachedCount.toString() + " 篇") {
                    TextButton(
                        onClick = { onAction(WorkspaceAction.RequestClearCache) },
                        enabled = state.cachedCount > 0,
                        modifier = Modifier.testTag("clear-cache"),
                    ) { Text("清理") }
                }
            }
        }
        item("profile-trash") {
            ProfileRow(
                "回收站", modifier = Modifier.testTag("open-trash"),
                onClick = { onAction(WorkspaceAction.RequestTrashList) },
            ) { WorkspaceGlyph(Glyph.Next, tint = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
        item("profile-version") { ProfileRow("版本", state.version) }
        item("profile-logout") {
            ProfileRow(
                "退出登录", modifier = Modifier.testTag("sign-out"), danger = true,
                onClick = { onAction(WorkspaceAction.RequestSignOut) },
            )
        }
    }
}

private enum class ProfileSection { Favorites, Recent, Theme, Sync }

private fun LazyListScope.profileNotes(
    section: String,
    entries: List<WorkspaceEntry>,
    empty: String,
    onAction: (WorkspaceAction) -> Unit,
) {
    if (entries.isEmpty()) {
        item("profile-" + section + "-empty") {
            Text(
                empty, modifier = Modifier.padding(WorkspaceDesign.Medium),
                style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
    items(entries, key = { "profile-" + section + "-" + it.id }) { entry ->
        EntryRow(entry, onAction, showDetails = false)
    }
}

@Composable
private fun AccountRow(state: ProfileUiState) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(top = WorkspaceDesign.Small, bottom = WorkspaceDesign.Large),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Medium),
    ) {
        WorkspaceGlyph(Glyph.Profile, modifier = Modifier.size(WorkspaceDesign.Icon), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Column(Modifier.weight(1f)) {
            Text(state.name.ifBlank { "当前账户" }, style = MaterialTheme.typography.titleLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val details = listOfNotNull(state.account?.takeIf { it != state.name }, state.syncStatus).filter(String::isNotBlank)
            if (details.isNotEmpty()) {
                Text(
                    details.joinToString(" · "), style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun ProfileDisclosure(label: String, open: Boolean, tag: String, detail: String? = null, onClick: () -> Unit) {
    ProfileRow(
        label, value = detail,
        modifier = Modifier.testTag(tag).semantics { stateDescription = if (open) "已展开" else "已折叠" },
        onClick = onClick,
    ) {
        WorkspaceGlyph(
            Glyph.ChevronDown, modifier = Modifier.size(WorkspaceDesign.CompactIcon).rotate(if (open) 180f else 0f),
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun ProfileRow(
    label: String,
    value: String? = null,
    modifier: Modifier = Modifier,
    danger: Boolean = false,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val interaction = if (onClick == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onClick)
    Row(
        modifier = modifier.fillMaxWidth().heightIn(min = WorkspaceDesign.TouchTarget).then(interaction),
        horizontalArrangement = Arrangement.spacedBy(WorkspaceDesign.Small),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            label, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium,
            color = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
        )
        if (value != null) Text(value, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        trailing?.invoke()
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}
