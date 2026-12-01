package com.perceptleap.android.composeprobe.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.Buffer
import okio.BufferedSink
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException
import java.io.InputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resumeWithException

internal class ApiActor(val accountId: String, val token: String)

internal class ConflictResponse(
    val latest: JSONObject?,
    val latestRevision: Long?,
) : ApiException(409, "笔记有更新，请处理版本冲突", "NOTE_CONFLICT")

internal class NotesApi(
    baseUrl: String,
    private val validActor: (ApiActor) -> Boolean,
    allowInsecureLoopback: Boolean = false,
) {
    private val base = baseUrl.toHttpUrl().also { url ->
        require(url.username.isEmpty() && url.password.isEmpty() && url.encodedPath == "/" &&
            url.query == null && url.fragment == null) { "知识库地址必须是独立服务源" }
        require(url.isHttps || (allowInsecureLoopback && url.host in setOf("127.0.0.1", "localhost", "10.0.2.2"))) {
            "知识库连接必须使用 HTTPS"
        }
    }
    val origin: String = base.toString().removeSuffix("/")
    private val client = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .writeTimeout(45, TimeUnit.SECONDS)
        .addInterceptor { chain ->
            val request = chain.request()
            val actor = request.tag(ApiActor::class.java)
            if (actor != null && !validActor(actor)) throw IOException("Session is inactive")
            chain.proceed(request)
        }
        .build()

    private fun url(path: String, query: Map<String, String>): HttpUrl =
        base.newBuilder().addPathSegment("api").addPathSegment(path).apply {
            query.forEach { (key, value) -> addQueryParameter(key, value) }
        }.build()

    private fun request(
        path: String,
        query: Map<String, String> = emptyMap(),
        actor: ApiActor? = null,
        token: String? = actor?.token,
        body: RequestBody? = null,
        basicAuthenticator: Boolean = false,
    ): Request = Request.Builder().url(url(path, query)).apply {
        if (actor != null) tag(ApiActor::class.java, actor)
        header("X-Locale", Locale.getDefault().toLanguageTag())
        header("X-Timezone", SimpleDateFormat("XXX", Locale.ROOT).format(Date()).let { if (it == "Z") "+00:00" else it })
        if (token != null) header("Authorization", "Bearer $token")
        if (basicAuthenticator) header("X-Authenticator", "basic")
        if (body == null) get() else post(body)
    }.build()

    fun shareUrl(noteId: String): String = base.newBuilder().addPathSegment("workspace")
        .addPathSegment("").fragment("note-$noteId").build().toString()

    fun cancel(actor: ApiActor) {
        val dispatcher = client.dispatcher
        (dispatcher.queuedCalls() + dispatcher.runningCalls())
            .filter { it.request().tag(ApiActor::class.java) == actor }
            .forEach(Call::cancel)
    }

    suspend fun signIn(account: String, password: String): String {
        val credentials = jsonOf("account" to account, "password" to password)
        val reply = json(request("auth:signIn", body = credentials.body(), basicAuthenticator = true)).objectValue()
        return reply.string("token")?.takeIf { token -> token.all { it.code in 33..126 } }
            ?: throw ApiException(502, "服务器未返回有效会话")
    }

    suspend fun check(token: String): Account = WireModel.account(
        json(request("auth:check", mapOf("appends" to "roles"), token = token)).objectValue(),
    )

    suspend fun signOut(token: String) {
        json(request("auth:signOut", token = token, body = JSONObject().body()))
    }

    suspend fun action(
        actor: ApiActor,
        action: String,
        values: JSONObject? = null,
        query: Map<String, String> = emptyMap(),
    ): Any? = json(request("notesWorkspace:$action", query, actor, body = values?.body()))

    suspend fun upload(
        actor: ApiActor,
        fileName: String,
        mimeType: String?,
        size: Long?,
        openStream: () -> InputStream,
    ): Attachment {
        if (size != null && size > maxAttachmentBytes) throw tooLarge()
        val upload = object : RequestBody() {
            override fun contentType() = mimeType?.toMediaTypeOrNull() ?: binaryMediaType
            override fun contentLength(): Long = size ?: -1
            override fun isOneShot(): Boolean = true
            override fun writeTo(sink: BufferedSink) {
                var written = 0L
                val chunk = ByteArray(8192)
                val buffer = Buffer()
                openStream().use { stream ->
                    while (true) {
                        if (!validActor(actor)) throw IOException("Session is inactive")
                        val count = stream.read(chunk)
                        if (count == -1) break
                        written += count
                        if (written > maxAttachmentBytes) throw OversizedAttachment()
                        buffer.write(chunk, 0, count)
                        sink.write(buffer, count.toLong())
                    }
                }
            }
        }
        val form = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file", fileName, upload).build()
        return try {
            WireModel.attachment(json(request("attachments:create", actor = actor, body = form)).objectValue())
        } catch (error: ApiException) {
            if (generateSequence<Throwable>(error) { it.cause }.any { it is OversizedAttachment }) throw tooLarge()
            throw error
        }
    }

    suspend fun download(actor: ApiActor, noteId: String, attachmentId: String): AttachmentStream {
        val response = execute(
            request(
                "notesWorkspace:download",
                mapOf("noteId" to noteId, "id" to attachmentId, "download" to "0"),
                actor,
            ),
        )
        if (!response.isSuccessful) {
            response.use { throw failure(it.code) }
        }
        val body = response.body ?: run {
            response.close()
            throw ApiException(502, "服务器未返回附件")
        }
        val source = body.byteStream()
        val stream = object : InputStream() {
            override fun read(): Int {
                checkStreamActor()
                return source.read()
            }

            override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
                checkStreamActor()
                return source.read(buffer, offset, length)
            }

            override fun close() = response.close()

            private fun checkStreamActor() {
                if (!validActor(actor)) {
                    close()
                    throw IOException("Session is inactive")
                }
            }
        }
        return AttachmentStream(
            stream,
            body.contentType()?.let { "${it.type}/${it.subtype}" } ?: binaryMediaType.toString(),
            body.contentLength().takeIf { it >= 0 },
            response::close,
        )
    }

    private suspend fun json(request: Request): Any? = withContext(Dispatchers.IO) {
        execute(request).use { response ->
            if (!response.isSuccessful && response.code != 409) throw failure(response.code)
            val body = response.body
            val value = try {
                if (body != null && body.source().request(maxJsonBytes + 1L)) {
                    throw ApiException(502, "服务器返回的内容超出文档处理范围")
                }
                val text = body?.string().orEmpty()
                if (text.isBlank()) null else JSONTokener(text).nextValue()
            } catch (error: org.json.JSONException) {
                throw failure(if (response.isSuccessful) 502 else response.code)
            } catch (error: IOException) {
                throw networkFailure(error)
            }
            val payload = (value as? JSONObject)?.unwrap() ?: value
            if (response.code == 409) {
                val conflict = payload as? JSONObject
                throw ConflictResponse(
                    conflict?.optJSONObject("latestNote"),
                    conflict?.optLong("latestRevision", -1)?.takeIf { it >= 0 },
                )
            }
            payload
        }
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    private suspend fun execute(request: Request): Response = suspendCancellableCoroutine { continuation ->
        val call = client.newCall(request)
        continuation.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, error: IOException) {
                continuation.resumeWithException(networkFailure(error))
            }

            override fun onResponse(call: Call, response: Response) {
                continuation.resume(response, onCancellation = { _: Throwable -> response.close() })
            }
        })
    }

    private fun JSONObject.body(): RequestBody = toString().toRequestBody(jsonMediaType)

    private class OversizedAttachment : IOException()

    companion object {
        private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
        private val binaryMediaType = "application/octet-stream".toMediaType()
        private const val maxAttachmentBytes = 100 * 1024 * 1024L
        private const val maxJsonBytes = 32 * 1024 * 1024L

        private fun tooLarge() = ApiException(422, "附件不能超过 100 MB", "FILE_TOO_LARGE")

        private fun networkFailure(error: IOException) =
            ApiException(0, "无法连接知识库，请检查网络后重试", "NETWORK", error)

        private fun failure(status: Int): ApiException = ApiException(
            status,
            when (status) {
                400, 422 -> "请检查输入内容后再试"
                401 -> "请登录或重新验证账户"
                403 -> "当前账户无权执行此操作"
                404 -> "内容已删除或不可访问"
                409 -> "内容已变更，请刷新后重试"
                413 -> "文件超出服务器上传限制"
                429 -> "请求过于频繁，请稍后再试"
                else -> "知识库请求失败，请稍后再试"
            },
        )
    }
}

internal fun Any?.objectValue(): JSONObject =
    this as? JSONObject ?: throw ApiException(502, "服务器返回了不支持的响应格式")
