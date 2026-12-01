package com.perceptleap.android.composeprobe

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.SystemClock
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.ByteArrayInputStream

internal const val metricsTag = "PerceptLeapBench"
internal data class ProbeNote(val id: String, val title: String, val description: String)
private const val assetHost = WebViewAssetLoader.DEFAULT_DOMAIN
private const val assetOrigin = "https://" + assetHost
private const val bridgeName = "PerceptLeapHost"

private enum class EditorAction(val command: String, val label: String) {
    Bold("bold", "加粗"),
    Undo("undo", "撤销"),
    Redo("redo", "重做"),
    InsertTable("insert-table", "插入表格"),
    Retry("retry", "重试"),
    Offline("offline", "模拟保存失败"),
    Online("online", "恢复连接并重试"),
}

private val toolbarActions = listOf(EditorAction.Bold, EditorAction.Undo, EditorAction.Redo, EditorAction.InsertTable)

private class EditorSession(private val note: ProbeNote, private val requestAt: Long) {
    var ready by mutableStateOf(false)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    var status by mutableStateOf("加载中")
        private set
    var canRetry by mutableStateOf(false)
        private set

    private var webEditor: WebView? = null
    private var viewCount = 0

    @SuppressLint("SetJavaScriptEnabled")
    fun attach(context: Context, surfaceColor: Int, dark: Boolean): WebView {
        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
            .build()
        val view = WebView(context).apply {
            setBackgroundColor(surfaceColor)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    return !isEditorAsset(request.url)
                }

                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                    if (isEditorAsset(request.url)) {
                        return assetLoader.shouldInterceptRequest(request.url) ?: denied(404, "Not Found")
                    }
                    return denied(403, "Forbidden")
                }
            }
        }
        webEditor = view
        viewCount += 1
        Log.i(metricsTag, "event=webview_created note=" + note.id + " count=" + viewCount +
            " elapsed_ms=" + (SystemClock.elapsedRealtime() - requestAt))
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            problem = "请更新 Android System WebView 后重试"
            return view
        }

        WebViewCompat.addWebMessageListener(view, bridgeName, setOf(assetOrigin)) { sender, message, origin, mainFrame, _ ->
            if (sender == webEditor && mainFrame && origin.scheme == "https" && origin.host == assetHost) {
                receive(message.data)
            }
        }
        val uri = Uri.parse(assetOrigin + "/assets/editor/index.html").buildUpon()
            .appendQueryParameter("host", "compose")
            .appendQueryParameter("noteId", note.id)
            .appendQueryParameter("theme", if (dark) "dark" else "light")
            .build()
        view.loadUrl(uri.toString())
        return view
    }

    private fun receive(data: String?) {
        if (data.isNullOrEmpty() || data.length > 512) return
        val event = runCatching { JSONObject(data) }.getOrNull() ?: return
        when (event.optString("type")) {
            "ready" -> {
                if (!ready) {
                    ready = true
                    Log.i(metricsTag, "event=editor_ready note=" + note.id +
                        " elapsed_ms=" + (SystemClock.elapsedRealtime() - requestAt))
                }
            }
            "status" -> {
                val state = event.optString("status")
                val recovered = event.optBoolean("draftRecovered")
                status = when (state) {
                    "saved" -> "已保存"
                    "dirty" -> if (recovered) "草稿已恢复" else "有本地草稿"
                    "saving" -> "保存中"
                    "error" -> "保存失败 · 草稿已保留"
                    else -> "加载中"
                }
                canRetry = state == "error" || (state == "dirty" && recovered)
            }
        }
    }

    fun command(action: EditorAction) {
        if (!ready) return
        val command = JSONObject.quote(action.command)
        webEditor?.evaluateJavascript("window.__editorProbe?.runCommand(" + command + ")", null)
    }

    fun release(view: WebView) {
        if (webEditor == view) webEditor = null
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.removeWebMessageListener(view, bridgeName)
        }
        view.stopLoading()
        view.destroy()
    }
}

private fun isEditorAsset(uri: Uri): Boolean =
    uri.scheme == "https" && uri.host == assetHost && (uri.port == -1 || uri.port == 443) &&
        uri.path?.startsWith("/assets/editor/") == true

private fun denied(statusCode: Int, message: String) =
    WebResourceResponse("text/plain", "UTF-8", statusCode, message, emptyMap(), ByteArrayInputStream(ByteArray(0)))

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun EditorScreen(note: ProbeNote, dark: Boolean, requestAt: Long, onBack: () -> Unit) {
    val session = remember(note.id) { EditorSession(note, requestAt) }
    var menuOpen by remember(note.id) { mutableStateOf(false) }
    val surfaceColor = MaterialTheme.colorScheme.surface.toArgb()

    LaunchedEffect(note.id) {
        Log.i(metricsTag, "event=compose_editor note=" + note.id +
            " elapsed_ms=" + (SystemClock.elapsedRealtime() - requestAt))
    }

    Scaffold(
        contentWindowInsets = WindowInsets.systemBars,
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(
                            note.title,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.titleMedium,
                        )
                        Text(
                            session.status,
                            modifier = Modifier
                                .testTag("editor-save-status")
                                .semantics { liveRegion = LiveRegionMode.Polite },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "返回知识库")
                    }
                },
                actions = {
                    if (session.canRetry) {
                        TextButton(onClick = { session.command(EditorAction.Retry) }) { Text(EditorAction.Retry.label) }
                    }
                    Box {
                        IconButton(onClick = { menuOpen = true }, enabled = session.ready) {
                            Icon(Icons.Filled.MoreVert, contentDescription = "测试操作")
                        }
                        DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                            listOf(EditorAction.Offline, EditorAction.Online).forEach { action ->
                                DropdownMenuItem(text = { Text(action.label) }, onClick = {
                                    menuOpen = false
                                    session.command(action)
                                })
                            }
                        }
                    }
                },
            )
        },
    ) { padding ->
        Column(
            Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).imePadding(),
        ) {
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Box(Modifier.fillMaxWidth().weight(1f)) {
                AndroidView(
                    factory = { context -> session.attach(context, surfaceColor, dark) },
                    modifier = Modifier.fillMaxSize().testTag("document-webview")
                        .onSizeChanged { size ->
                            Log.i(metricsTag, "event=editor_bounds note=" + note.id +
                                " width_px=" + size.width + " height_px=" + size.height)
                        },
                    onRelease = session::release,
                    update = {},
                )

                if (!session.ready) {
                    Surface(color = MaterialTheme.colorScheme.surface, modifier = Modifier.fillMaxSize()) {
                        Box(contentAlignment = Alignment.Center) {
                            val problem = session.problem
                            if (problem != null) Text(problem) else CircularProgressIndicator()
                        }
                    }
                }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Surface(color = MaterialTheme.colorScheme.surfaceContainer) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 12.dp).testTag("native-editor-toolbar"),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    toolbarActions.forEach { action ->
                        TextButton(
                            onClick = { session.command(action) },
                            enabled = session.ready,
                            modifier = Modifier.heightIn(min = 48.dp).widthIn(min = 48.dp),
                        ) { Text(action.label) }
                    }
                }
            }
        }
    }
}
