package com.perceptleap.android.composeprobe.editor

import java.io.File

internal data class EditorDocument(
    val id: String,
    val title: String,
    val content: String? = null,
    val contentBlocksJson: String? = null,
    val editable: Boolean = false,
    val favorite: Boolean = false,
    val serviceOrigin: String? = null,
    val attachments: List<EditorAttachment> = emptyList(),
    val sessionKey: String = id,
    val initiallyEditing: Boolean = editable,
    val scrollOffset: Double = 0.0,
)

internal data class EditorCheckpoint(
    val noteId: String,
    val sequence: Long,
    val contentBlocksJson: String,
    val content: String,
)

internal data class EditorSaveUi(val label: String, val canRetry: Boolean = false)

internal data class EditorAttachment(val url: String, val name: String, val mimeType: String)

internal data class EditorAsset(val file: File, val mimeType: String)
