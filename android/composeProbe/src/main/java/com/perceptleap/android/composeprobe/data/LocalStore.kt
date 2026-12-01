package com.perceptleap.android.composeprobe.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Insert
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.Upsert
import androidx.room.withTransaction
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

private val Context.preferences by preferencesDataStore("perceptleap_settings")
private val themeKey = stringPreferencesKey("theme")

internal class Settings(context: Context) {
    private val settings = context.applicationContext.preferences
    val theme: Flow<ThemeMode> = settings.data
        .catch { failure ->
            if (failure is IOException) emit(androidx.datastore.preferences.core.emptyPreferences())
            else throw failure
        }
        .map { prefs -> ThemeMode.entries.firstOrNull { it.name == prefs[themeKey] } ?: ThemeMode.System }

    private fun pinKey(accountId: String) = stringSetPreferencesKey("notebook-pins-" + hashKey(accountId))

    fun notebookPins(accountId: String): Flow<Set<String>> {
        val key = pinKey(accountId)
        return settings.data.catch { failure ->
            if (failure is IOException) emit(androidx.datastore.preferences.core.emptyPreferences()) else throw failure
        }.map { it[key].orEmpty() }
    }

    suspend fun setNotebookPinned(accountId: String, id: String, pinned: Boolean) {
        val key = pinKey(accountId)
        settings.edit {
            val current = it[key].orEmpty()
            it[key] = if (pinned) current + id else current - id
        }
    }

    suspend fun setTheme(value: ThemeMode) {
        settings.edit { it[themeKey] = value.name }
    }
}

internal fun hashKey(value: String): String = MessageDigest.getInstance("SHA-256")
    .digest(value.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

private object Encryption {
    private val lock = Any()
    private const val transformation = "AES/GCM/NoPadding"
    private const val tagBits = 128
    private const val ivLength = 12

    private fun key(scope: String): SecretKey = synchronized(lock) {
        val alias = "perceptleap.v1.$scope"
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return@synchronized it }
        KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build())
        }.generateKey()
    }

    fun seal(scope: String, purpose: String, payload: String): ByteArray {
        val cipher = Cipher.getInstance(transformation).apply {
            init(Cipher.ENCRYPT_MODE, key(scope))
            updateAAD(purpose.toByteArray(Charsets.UTF_8))
        }
        check(cipher.iv.size == ivLength)
        return cipher.iv + cipher.doFinal(payload.toByteArray(Charsets.UTF_8))
    }

    fun open(scope: String, purpose: String, payload: ByteArray): String {
        require(payload.size >= ivLength + tagBits / 8)
        val cipher = Cipher.getInstance(transformation).apply {
            init(Cipher.DECRYPT_MODE, key(scope), GCMParameterSpec(tagBits, payload, 0, ivLength))
            updateAAD(purpose.toByteArray(Charsets.UTF_8))
        }
        return cipher.doFinal(payload, ivLength, payload.size - ivLength).toString(Charsets.UTF_8)
    }
}

internal class StoredSession(val accountId: String, val token: String?)

internal class SessionVault(context: Context, origin: String) {
    private val prefs = context.getSharedPreferences("perceptleap_credentials", Context.MODE_PRIVATE)
    private val originKey = hashKey(origin)
    private val scope = "session.$originKey"
    private val purpose = "session-v1:$origin"

    suspend fun read(): StoredSession? = withContext(Dispatchers.IO) {
        val encoded = prefs.getString(originKey, null) ?: return@withContext null
        try {
            val json = JSONObject(Encryption.open(scope, purpose, Base64.decode(encoded, Base64.NO_WRAP)))
            StoredSession(json.requiredId("accountId"), json.string("token"))
        } catch (_: Exception) {
            prefs.edit().remove(originKey).commit()
            null
        }
    }

    suspend fun write(session: StoredSession?) = withContext(Dispatchers.IO) {
        val editor = prefs.edit()
        if (session == null) {
            editor.remove(originKey)
        } else {
            val payload = jsonOf("accountId" to session.accountId, "token" to session.token).toString()
            editor.putString(originKey, Base64.encodeToString(Encryption.seal(scope, purpose, payload), Base64.NO_WRAP))
        }
        if (!editor.commit()) throw ApiException(0, "无法安全保存登录状态")
    }
}

@Entity(tableName = "private_records", primaryKeys = ["scope", "kind", "recordKey"])
internal data class PrivateRecord(
    val scope: String,
    val kind: String,
    val recordKey: String,
    val updatedAt: Long,
    val bytes: Long,
)

@Entity(
    tableName = "private_record_chunks",
    primaryKeys = ["scope", "kind", "recordKey", "part"],
    foreignKeys = [ForeignKey(
        entity = PrivateRecord::class,
        parentColumns = ["scope", "kind", "recordKey"],
        childColumns = ["scope", "kind", "recordKey"],
        onDelete = ForeignKey.CASCADE,
    )],
)
internal data class PrivateChunk(
    val scope: String,
    val kind: String,
    val recordKey: String,
    val part: Int,
    val encrypted: ByteArray,
)

@Dao
internal interface PrivateRecordDao {
    @Query("SELECT * FROM private_records WHERE scope = :scope AND kind = :kind AND recordKey = :key")
    suspend fun get(scope: String, kind: String, key: String): PrivateRecord?

    @Query("SELECT * FROM private_records WHERE scope = :scope AND kind = :kind ORDER BY updatedAt DESC, recordKey")
    suspend fun list(scope: String, kind: String): List<PrivateRecord>

    @Query("SELECT recordKey FROM private_records WHERE scope = :scope AND kind = :kind ORDER BY updatedAt DESC, recordKey")
    suspend fun keys(scope: String, kind: String): List<String>

    @Query("SELECT COUNT(*) FROM private_records WHERE scope = :scope AND kind = :kind")
    suspend fun count(scope: String, kind: String): Int

    @Query("SELECT COALESCE(SUM(bytes), 0) FROM private_records WHERE scope = :scope AND kind = :kind")
    suspend fun bytes(scope: String, kind: String): Long

    @Upsert
    suspend fun put(record: PrivateRecord)

    @Insert
    suspend fun putChunks(chunks: List<PrivateChunk>)

    @Query("SELECT encrypted FROM private_record_chunks WHERE scope = :scope AND kind = :kind AND recordKey = :key ORDER BY part")
    suspend fun chunks(scope: String, kind: String, key: String): List<ByteArray>

    @Query("DELETE FROM private_record_chunks WHERE scope = :scope AND kind = :kind AND recordKey = :key")
    suspend fun clearChunks(scope: String, kind: String, key: String)

    @Query("DELETE FROM private_records WHERE scope = :scope AND kind = :kind AND recordKey = :key")
    suspend fun delete(scope: String, kind: String, key: String)

    @Query("DELETE FROM private_records WHERE scope = :scope AND kind = :kind")
    suspend fun clear(scope: String, kind: String)

    @Query("""
        DELETE FROM private_records WHERE scope = :scope AND kind = :kind AND recordKey IN
            (SELECT recordKey FROM private_records WHERE scope = :scope AND kind = :kind
            ORDER BY updatedAt DESC, recordKey LIMIT -1 OFFSET :limit)
    """)
    suspend fun trim(scope: String, kind: String, limit: Int)
}

@Database(entities = [PrivateRecord::class, PrivateChunk::class], version = 1, exportSchema = false)
internal abstract class LocalDatabase : RoomDatabase() {
    abstract fun records(): PrivateRecordDao

    companion object {
        @Volatile private var instance: LocalDatabase? = null

        fun get(context: Context): LocalDatabase = instance ?: synchronized(this) {
            instance ?: Room.databaseBuilder(
                context.applicationContext, LocalDatabase::class.java, "perceptleap-v1.db",
            ).build().also { instance = it }
        }
    }
}

internal class LocalStore(context: Context) {
    private val db = LocalDatabase.get(context)
    private val records = db.records()

    suspend fun <T> transaction(block: suspend () -> T): T = withContext(Dispatchers.IO) {
        db.withTransaction { block() }
    }

    suspend fun read(scope: String, kind: String, id: String): JSONObject? =
        readKey(scope, kind, hashKey(id))

    suspend fun readKey(scope: String, kind: String, key: String): JSONObject? = transaction {
        records.get(scope, kind, key)?.let { decode(it) }
    }

    suspend fun keys(scope: String, kind: String): List<String> = records.keys(scope, kind)

    suspend fun readAll(scope: String, kind: String): List<JSONObject> = transaction {
        records.list(scope, kind).map { decode(it) }
    }

    suspend fun write(scope: String, kind: String, id: String, value: JSONObject) = withContext(Dispatchers.IO) {
        val key = hashKey(id)
        val encrypted = Encryption.seal(scope, purpose(scope, kind, key), value.toString())
        // Keep each SQLite row well within the Android cursor window limit.
        val chunks = (encrypted.indices step chunkSize).mapIndexed { index, start ->
            val end = minOf(encrypted.size, start + chunkSize)
            PrivateChunk(scope, kind, key, index, encrypted.copyOfRange(start, end))
        }
        db.withTransaction {
            records.put(PrivateRecord(scope, kind, key, System.currentTimeMillis(), encrypted.size.toLong()))
            records.clearChunks(scope, kind, key)
            records.putChunks(chunks)
        }
    }

    suspend fun delete(scope: String, kind: String, id: String) =
        records.delete(scope, kind, hashKey(id))

    suspend fun clear(scope: String, kind: String) = records.clear(scope, kind)

    suspend fun trim(scope: String, kind: String, limit: Int) = records.trim(scope, kind, limit)

    suspend fun usage(scope: String): LocalUsage =
        LocalUsage(records.count(scope, "note"), records.count(scope, "draft"), records.bytes(scope, "note"))

    private suspend fun decode(record: PrivateRecord): JSONObject = try {
        val bytes = ByteArray(record.bytes.toInt())
        var offset = 0
        for (chunk in records.chunks(record.scope, record.kind, record.recordKey)) {
            chunk.copyInto(bytes, offset)
            offset += chunk.size
        }
        check(offset == bytes.size)
        JSONObject(Encryption.open(record.scope, purpose(record.scope, record.kind, record.recordKey), bytes))
    } catch (failure: Exception) {
        throw ApiException(0, "无法解密本地记录。请保留草稿并重试。", "LOCAL_STORAGE", failure)
    }

    private fun purpose(scope: String, kind: String, key: String): String = "record-v1:$scope:$kind:$key"

    companion object {
        private const val chunkSize = 128 * 1024
    }
}
