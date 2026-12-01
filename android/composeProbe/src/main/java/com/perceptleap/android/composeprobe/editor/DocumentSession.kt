package com.perceptleap.android.composeprobe.editor

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Trace
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

internal class DocumentSession(private val document: EditorDocument) {
    private val nonce = UUID.randomUUID().toString()
    private val wire = EditorWire(nonce)
    private val main = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val checkpoints = Mutex()
    private val media = ConcurrentHashMap<String, EditorAsset>()
    private val mediaUrls = mutableMapOf<String, String>()
    private val resolvingMedia = mutableSetOf<String>()
    private val waitingMedia = mutableMapOf<String, MutableList<String>>()
    private var requestNumber = 0L
    private var acceptedSequence = 0L
    private var releaseRequest: String? = null
    private var releaseSequence: Long? = null
    private var closing = false
    private var view: WebView? = null
    private var reply: JavaScriptReplyProxy? = null
    private var initStarted = false
    private var settings = Configuration(document.initiallyEditing && document.editable, false)

    var ready by mutableStateOf(false)
        private set
    var supported by mutableStateOf(true)
        private set
    var rendererGone by mutableStateOf(false)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    var notice by mutableStateOf<String?>(null)
        private set
    var persistenceFailed by mutableStateOf(false)
        private set
    var activeStyles by mutableStateOf<Set<String>>(emptySet())
        private set
    var blockType by mutableStateOf("")
        private set

    var onCheckpoint: suspend (EditorCheckpoint) -> Unit = {}
    var onDirty: () -> Unit = {}
    var onScroll: (Double) -> Unit = {}
    var onOpenAttachment: (String) -> Unit = {}
    var onOpenExternalLink: (String) -> Unit = {}
    var onResolveAsset: suspend (String) -> EditorAsset? = { null }

    private data class Configuration(val editable: Boolean, val dark: Boolean)

    fun configure(editable: Boolean, dark: Boolean) {
        val next = Configuration(editable, dark)
        if (settings == next) return
        settings = next
        if (ready) sendConfiguration()
    }

    private fun sendConfiguration() {
        send("config", JSONObject().put("editable", settings.editable).put("dark", settings.dark))
    }

    fun clearNotice() {
        notice = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun attach(context: Context, backgroundColor: Int): WebView {
        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context.applicationContext))
            .build()
        Trace.beginSection("PerceptLeap.EditorMount")
        val webView = try { WebView(context) } finally { Trace.endSection() }
        webView.apply {
            setBackgroundColor(backgroundColor)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean = true
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                    val uri = request.url
                    if (!localOrigin(uri) || request.method != "GET") return denied(403, "Forbidden")
                    if (request.isForMainFrame && !isEditorEntry(uri)) return denied(403, "Forbidden")
                    val path = uri.path.orEmpty()
                    if (path.startsWith(MEDIA_PREFIX)) return mediaResponse(path.removePrefix(MEDIA_PREFIX))
                    if (path.startsWith(EDITOR_PREFIX) && uri.pathSegments.none { it == ".." || it == "." }) {
                        return loader.shouldInterceptRequest(uri) ?: denied(404, "Not Found")
                    }
                    return denied(403, "Forbidden")
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame && !closing) problem = "编辑器资源无法读取"
                }

                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    if (this@DocumentSession.view == view) {
                        rendererGone = true
                        ready = false
                        problem = "编辑器意外关闭，可从已保存的草稿恢复"
                    }
                    return true
                }
            }
        }
        this.view = webView
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            problem = "请更新 Android System WebView 后重试"
            return webView
        }
        WebViewCompat.addWebMessageListener(webView, BRIDGE, setOf(ORIGIN)) { sender, message, origin, mainFrame, port ->
            if (sender != this.view || !mainFrame || !localOrigin(origin)) return@addWebMessageListener
            if (sender.url?.let(Uri::parse)?.let(::isEditorEntry) != true) return@addWebMessageListener
            val raw = message.data ?: return@addWebMessageListener
            val frame = wire.accept(raw) ?: return@addWebMessageListener
            when (frame) {
                is EditorWire.Frame.Direct -> {
                    if (reply == null && frame.message.type == "ready") reply = port
                    if (reply == null) return@addWebMessageListener
                    if (frame.message.type == "checkpoint") {
                        scope.launch { checkpoints.withLock { acceptCheckpoint(frame.message) } }
                    } else receive(frame.message)
                }
                is EditorWire.Frame.Chunked -> if (reply != null) scope.launch {
                    checkpoints.withLock {
                        val message = withContext(Dispatchers.Default) { wire.decode(frame) }
                        if (message != null) acceptCheckpoint(message)
                    }
                }
            }
        }
        Trace.beginSection("PerceptLeap.EditorOpenLocal")
        webView.loadUrl("$ORIGIN$EDITOR_ENTRY?session=$nonce")
        Trace.endSection()
        scope.launch {
            delay(10_000)
            if (!ready && !closing && problem == null) problem = "编辑器未能初始化，请退出后重试"
        }
        return webView
    }

    private fun receive(message: EditorMessage) {
        if (closing && message.type !in CLOSE_MESSAGES) return
        when (message.type) {
            "ready" -> initialize()
            "initialized" -> if (initStarted && !ready && message.payload.opt("supported") is Boolean) {
                supported = message.payload.getBoolean("supported")
                view?.postVisualStateCallback(0, object : WebView.VisualStateCallback() {
                    override fun onComplete(requestId: Long) {
                        if (closing || rendererGone) return
                        ready = true
                        problem = null
                        sendConfiguration()
                    }
                })
            }
            "dirty" -> if (ready && supported && document.editable) onDirty()
            "selection" -> if (ready) {
                val values = message.payload.optJSONArray("activeStyles") ?: return
                if (values.length() > 8) return
                activeStyles = (0 until values.length()).mapNotNull { values.opt(it) as? String }.toSet().intersect(STYLES)
                blockType = (message.payload.opt("blockType") as? String)?.take(60).orEmpty()
            }
            "scroll" -> (message.payload.opt("offset") as? Number)?.toDouble()?.let { offset ->
                if (offset in 0.0..100_000_000.0) onScroll(offset)
            }
            "checkpoint-empty" -> if (message.id == releaseRequest) completeRelease()
            "checkpoint-in-flight" -> if (message.id == releaseRequest) {
                releaseSequence = (message.payload.opt("sequence") as? Number)?.toLong()
                if (releaseSequence?.let { it <= acceptedSequence } == true) completeRelease()
            }
            "asset" -> handleAsset(message)
            "open-link" -> openLink(message.payload.opt("ref") as? String ?: return)
            "error" -> when (message.payload.opt("code")) {
                "snapshot-too-large", "snapshot-failed" -> persistenceFailed = true
                "invalid-document" -> problem = "文档内容无法载入"
                "composing" -> notice = "请先提交正在输入的文字"
                "command-failed" -> notice = "当前选区无法执行此操作"
            }
        }
    }

    private fun initialize() {
        if (initStarted) return
        initStarted = true
        scope.launch {
            val active = settings
            val id = nextRequest()
            val frames = withContext(Dispatchers.Default) {
                wire.frame(id, "initialize", JSONObject()
                    .put("content", document.content.orEmpty())
                    .put("contentBlocksJson", document.contentBlocksJson ?: JSONObject.NULL)
                    .put("editable", active.editable)
                    .put("dark", active.dark)
                    .put("scrollOffset", document.scrollOffset))
            }
            if (frames == null) problem = "文档超过当前编辑器可加载的大小"
            else frames.forEach { frame -> reply?.postMessage(frame) }
        }
    }

    private suspend fun acceptCheckpoint(message: EditorMessage) {
        if (!ready || !supported || !document.editable) return
        val version = (message.payload.opt("sequence") as? Number)?.toLong() ?: return
        val blocks = message.payload.opt("contentBlocksJson") as? String ?: return
        val markdown = message.payload.opt("content") as? String ?: return
        if (version <= 0 || !blocks.startsWith("[") || !blocks.endsWith("]")) return
        try {
            if (version > acceptedSequence) {
                onCheckpoint(EditorCheckpoint(document.id, version, blocks, markdown))
                acceptedSequence = version
            }
            persistenceFailed = false
            send("ack", JSONObject().put("sequence", version), message.id)
            if (message.id == releaseRequest || releaseSequence?.let { it <= acceptedSequence } == true) completeRelease()
        } catch (failure: CancellationException) {
            throw failure
        } catch (_: Exception) {
            persistenceFailed = true
            send("error", JSONObject().put("code", "persist-failed"), message.id)
        }
    }

    fun requestCheckpoint(): String? {
        if (!ready || !supported || !document.editable || rendererGone) return null
        val id = nextRequest()
        send("checkpoint", JSONObject(), id)
        return id
    }

    fun command(name: String, value: Any? = null) {
        if (!canEdit()) return
        val payload = JSONObject().put("name", name)
        if (value != null) payload.put("value", value)
        send("command", payload)
    }

    fun insertAttachment(attachment: EditorAttachment) {
        if (!canEdit()) return
        val ref = canonicalAttachment(attachment.url) ?: run {
            notice = "附件已上传，请从文档属性查看附件"
            return
        }
        send("command", JSONObject()
            .put("name", "attach")
            .put("url", ref)
            .put("filename", attachment.name.take(1_024))
            .put("image", attachment.mimeType.startsWith("image/")))
    }

    private fun canEdit() = ready && supported && settings.editable && !closing

    private fun handleAsset(message: EditorMessage) {
        val ref = resolveAttachmentRef(message.payload.opt("ref") as? String ?: return)
        if (ref == null) {
            send("asset-result", JSONObject(), message.id)
            return
        }
        mediaUrls[ref]?.let { url ->
            send("asset-result", JSONObject().put("url", url), message.id)
            return
        }
        if (mediaUrls.size + resolvingMedia.size >= MAX_MEDIA) {
            send("asset-result", JSONObject(), message.id)
            return
        }
        waitingMedia.getOrPut(ref) { mutableListOf() }.apply {
            if (size < 8) add(message.id)
        }
        if (!resolvingMedia.add(ref)) return
        scope.launch {
            val asset = try {
                withContext(Dispatchers.IO) { onResolveAsset(ref) }
            } catch (failure: CancellationException) {
                throw failure
            } catch (_: Exception) {
                null
            }
            resolvingMedia.remove(ref)
            val results = waitingMedia.remove(ref).orEmpty()
            if (closing) {
                discardFiles(listOfNotNull(asset))
                return@launch
            }
            val safe = asset?.mimeType?.substringBefore(';')?.lowercase() in SAFE_MEDIA
            val url = if (asset != null && safe && asset.file.isFile) {
                val token = UUID.randomUUID().toString()
                media[token] = asset
                "$MEDIA_PREFIX$token".also { mediaUrls[ref] = it }
            } else {
                discardFiles(listOfNotNull(asset))
                null
            }
            for (id in results) send("asset-result", JSONObject().put("url", url ?: JSONObject.NULL), id)
        }
    }

    private fun mediaResponse(token: String): WebResourceResponse {
        val asset = media[token] ?: return denied(404, "Not Found")
        return runCatching {
            WebResourceResponse(
                asset.mimeType.substringBefore(';'), null, 200, "OK",
                mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff"), asset.file.inputStream(),
            )
        }.getOrElse { denied(404, "Not Found") }
    }

    private fun openLink(ref: String) {
        resolveAttachmentRef(ref)?.let { return onOpenAttachment(it) }
        if (ref.length > 2_048) return
        val uri = Uri.parse(ref)
        if (uri.scheme == "https" && !uri.host.isNullOrBlank() && uri.userInfo == null && !localOrigin(uri)) {
            onOpenExternalLink(ref)
        }
    }

    private fun canonicalAttachment(ref: String): String? {
        if (ref.length > 2_048) return null
        val origin = document.serviceOrigin?.let(Uri::parse)?.takeIf {
            it.scheme == "https" && !it.host.isNullOrBlank() && it.userInfo == null &&
                it.path.orEmpty().trim('/').isEmpty() && it.query == null && it.fragment == null
        } ?: return null
        // Android Uri treats the action colon as a scheme on a raw relative path.
        val absolute = if (ref.startsWith("/")) {
            if (ref.startsWith("//")) return null
            origin.toString().trimEnd('/') + ref
        } else ref
        val uri = Uri.parse(absolute)
        if (uri.path != DOWNLOAD_PATH || uri.fragment != null || uri.userInfo != null) return null
        if (uri.scheme != "https" || !uri.host.equals(origin.host, ignoreCase = true) ||
            (uri.port.takeIf { it >= 0 } ?: 443) != (origin.port.takeIf { it >= 0 } ?: 443)) return null
        if (uri.getQueryParameters("noteId") != listOf(document.id)) return null
        val attachmentId = uri.getQueryParameters("id").singleOrNull()?.takeIf { ID.matches(it) } ?: return null
        return "$DOWNLOAD_PATH?noteId=${Uri.encode(document.id)}&id=${Uri.encode(attachmentId)}&download=0"
    }

    private fun isEditorEntry(uri: Uri): Boolean = localOrigin(uri) && uri.encodedPath == EDITOR_ENTRY &&
        uri.fragment == null && uri.queryParameterNames == setOf("session") &&
        uri.getQueryParameters("session") == listOf(nonce)

    private fun resolveAttachmentRef(ref: String): String? {
        canonicalAttachment(ref)?.let { return it }
        if (ref.length > 2_048) return null
        val uri = Uri.parse(ref)
        if (uri.isAbsolute && uri.scheme != "file") return null
        val name = uri.lastPathSegment ?: return null
        return document.attachments.filter { it.name == name }.singleOrNull()?.let { canonicalAttachment(it.url) }
    }

    private fun nextRequest(): String = "native-" + ++requestNumber

    private fun send(type: String, payload: JSONObject, id: String = nextRequest()) {
        wire.frame(id, type, payload)?.forEach { frame ->
            runCatching { reply?.postMessage(frame) }
        }
    }

    /** AndroidView invokes this only after a committed navigation detaches it. */
    fun release(detached: WebView) {
        if (view != detached || closing) return
        closing = true
        releaseRequest = requestCheckpoint()
        if (releaseRequest == null) completeRelease()
        else scope.launch {
            delay(1_500)
            if (checkpoints.isLocked) checkpoints.withLock { completeRelease() }
            else completeRelease()
        }
    }

    private fun completeRelease() {
        val detached = view ?: return
        view = null
        reply = null
        val expired = media.values.toList()
        media.clear()
        mediaUrls.clear()
        scope.cancel()
        discardFiles(expired)
        main.post {
            Trace.beginSection("PerceptLeap.EditorRelease")
            try {
                if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                    runCatching { WebViewCompat.removeWebMessageListener(detached, BRIDGE) }
                }
                if (!rendererGone) detached.stopLoading()
                detached.destroy()
            } finally {
                Trace.endSection()
            }
        }
    }

    private fun discardFiles(assets: List<EditorAsset>) {
        if (assets.isNotEmpty()) CoroutineScope(Dispatchers.IO).launch {
            assets.forEach { asset -> runCatching { asset.file.delete() } }
        }
    }

    private companion object {
        const val HOST = WebViewAssetLoader.DEFAULT_DOMAIN
        const val ORIGIN = "https://$HOST"
        const val EDITOR_PREFIX = "/assets/editor/"
        const val EDITOR_ENTRY = EDITOR_PREFIX + "editor.html"
        const val MEDIA_PREFIX = "/assets/editor-media/"
        const val DOWNLOAD_PATH = "/api/notesWorkspace:download"
        const val BRIDGE = "PerceptLeapHost"
        const val MAX_MEDIA = 64
        val CLOSE_MESSAGES = setOf("checkpoint-empty", "checkpoint-in-flight", "error")
        val ID = Regex("[0-9a-zA-Z_-]{1,160}")
        val STYLES = setOf("bold", "italic", "underline", "strike", "code")
        val SAFE_MEDIA = setOf("image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "audio/mpeg", "audio/ogg", "video/mp4", "video/webm")

        fun localOrigin(uri: Uri): Boolean = uri.scheme == "https" && uri.host == HOST && uri.userInfo == null &&
            (uri.port == -1 || uri.port == 443)

        fun denied(code: Int, reason: String): WebResourceResponse = WebResourceResponse(
            "text/plain", "UTF-8", code, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)),
        )
    }
}
