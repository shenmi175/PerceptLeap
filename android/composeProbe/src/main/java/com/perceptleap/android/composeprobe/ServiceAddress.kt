package com.perceptleap.android.composeprobe

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

internal object ServiceAddress {
    fun normalize(value: String): String? {
        val input = value.trim()
        val url = input.toHttpUrlOrNull() ?: return null
        if (!url.isHttps || url.encodedPath != "/" || url.query != null || url.fragment != null ||
            url.username.isNotEmpty() || url.password.isNotEmpty() || '@' in input.substringAfter("://").substringBefore('/')) {
            return null
        }
        return url.toString().removeSuffix("/")
    }

    fun read(context: Context): String? = BuildConfig.SERVICE_URL.takeIf(String::isNotBlank)
        ?: prefs(context).getString("origin", null)?.let(::normalize)

    fun write(context: Context, value: String): Boolean =
        prefs(context).edit().putString("origin", value).commit()

    private fun prefs(context: Context) = context.getSharedPreferences("service_configuration", Context.MODE_PRIVATE)
}

@Composable
internal fun ServiceAddressScreen(onSave: suspend (String) -> Boolean) {
    var address by rememberSaveable { mutableStateOf("") }
    var error by rememberSaveable { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(
            Modifier.safeDrawingPadding().imePadding().verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text("连接知识库", style = MaterialTheme.typography.headlineMedium)
            Text("输入你的 PerceptLeap 服务器 HTTPS 地址。", style = MaterialTheme.typography.bodyMedium)
            OutlinedTextField(
                value = address,
                onValueChange = { address = it; error = null },
                label = { Text("服务器地址") },
                placeholder = { Text("https://your-host.example") },
                modifier = Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                singleLine = true,
                isError = error != null,
                supportingText = error?.let { message -> { Text(message) } },
                enabled = !saving,
            )
            Button(enabled = address.isNotBlank() && !saving, onClick = {
                val normalized = ServiceAddress.normalize(address)
                if (normalized == null) {
                    error = "请输入 HTTPS 服务器地址，省略页面路径、参数和账号。"
                } else {
                    saving = true
                    scope.launch {
                        if (!onSave(normalized)) error = "无法保存服务器地址，请重试。"
                        saving = false
                    }
                }
            }) { Text("继续") }
        }
    }
}
