package app.iris.iris

import android.content.Intent
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class MainActivity : FlutterActivity() {
    private val alias = "mnemosyne-owner-drive-v1"
    private var somnielChannel: MethodChannel? = null
    private var somnielPendingLink: String? = null
    private fun captureSomnielLink(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme == "com.somniel.mnemosyne" && data.host == "auth" && data.path == "/return") {
            somnielPendingLink = data.toString()
            somnielChannel?.invokeMethod("link", somnielPendingLink)
        }
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        captureSomnielLink(intent)
    }
    private val codePattern = Regex("[A-Za-z0-9_-]{43,128}")
    private fun store() = AtomicFile(File(noBackupFilesDir, "mnemosyne-owner-drive-v1"))
    private fun key(create: Boolean): SecretKey {
        val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (keys.getKey(alias, null) as? SecretKey)?.let { return it }
        check(create)
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true).build())
            generateKey()
        }
    }
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        captureSomnielLink(intent)
        somnielChannel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "mnemosyne/somniel-login").also { channel ->
            channel.setMethodCallHandler { call, result ->
                when (call.method) {
                    "initialLink" -> result.success(somnielPendingLink)
                    else -> result.notImplemented()
                }
            }
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "mnemosyne/owner-drive").setMethodCallHandler { call, result ->
            try {
                val file = store()
                when (call.method) {
                    "save" -> {
                        val code = call.arguments as String
                        require(codePattern.matches(code))
                        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key(true)) }
                        check(cipher.iv.size == 12)
                        val data = cipher.iv + cipher.doFinal(code.toByteArray(Charsets.UTF_8))
                        val output = file.startWrite()
                        try { output.write(data); file.finishWrite(output) }
                        catch (error: Exception) { file.failWrite(output); throw error }
                        result.success(null)
                    }
                    "read" -> {
                        if (!file.baseFile.exists()) { result.success(null); return@setMethodCallHandler }
                        val bytes = file.readFully()
                        require(bytes.size in 71..156)
                        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
                            init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
                        }
                        val code = cipher.doFinal(bytes.copyOfRange(12, bytes.size)).toString(Charsets.UTF_8)
                        check(codePattern.matches(code))
                        result.success(code)
                    }
                    else -> result.notImplemented()
                }
            } catch (_: Exception) {
                result.error("DRIVE_DEVICE_AUTH", "Could not access this device’s protected Drive authorization.", null)
            }
        }
    }
}
