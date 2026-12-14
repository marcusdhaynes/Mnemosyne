package app.iris.iris

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors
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

        // Iris-style silent updater: verify package, newer versionCode, and
        // identical signing certificate, then PackageInstaller commit with
        // USER_ACTION_NOT_REQUIRED where Android permits.
        val updateAction = packageName + ".UPDATE_RESULT"
        val updateReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
                if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    val confirm: Intent? = intent.getParcelableExtra(Intent.EXTRA_INTENT)
                    confirm?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    if (confirm != null) context.startActivity(confirm)
                }
            }
        }
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(updateReceiver, IntentFilter(updateAction), Context.RECEIVER_NOT_EXPORTED)
        else registerReceiver(updateReceiver, IntentFilter(updateAction))
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "mnemosyne/updater").setMethodCallHandler { call, result ->
            if (call.method != "install") { result.notImplemented(); return@setMethodCallHandler }
            val url = (call.arguments as? Map<*, *>)?.get("url") as? String
            if (url == null || !url.startsWith("https://github.com/marcusdhaynes/Mnemosyne/releases/download/")) {
                result.error("UPDATE", "Untrusted update URL", null); return@setMethodCallHandler
            }
            if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
                try { startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName"))) } catch (_: Exception) {}
                result.success("Allow Mnemosyne to install updates once, then tap Update again."); return@setMethodCallHandler
            }
            Executors.newSingleThreadExecutor().execute {
                var apk: File? = null
                try {
                    apk = File.createTempFile("mnemosyne-update-", ".apk", cacheDir)
                    var target = URL(url)
                    var downloaded = false
                    for (hop in 0 until 6) {
                        val conn = target.openConnection() as HttpURLConnection
                        conn.instanceFollowRedirects = false
                        conn.connectTimeout = 15000; conn.readTimeout = 120000
                        val code = conn.responseCode
                        if (code == 200) {
                            conn.inputStream.use { input -> FileOutputStream(apk).use { out -> input.copyTo(out); out.fd.sync() } }
                            conn.disconnect(); downloaded = true; break
                        }
                        val location = conn.getHeaderField("Location"); conn.disconnect()
                        if (code !in 300..399 || location == null) throw Exception("Download HTTP $code")
                        target = URL(target, location)
                    }
                    if (!downloaded) throw Exception("Too many redirects")
                    fun signer(info: PackageInfo?): String? {
                        val signing = info?.signingInfo ?: return null
                        if (signing.hasMultipleSigners()) return null
                        val sigs = signing.apkContentsSigners
                        if (sigs == null || sigs.size != 1) return null
                        return MessageDigest.getInstance("SHA-256").digest(sigs[0].toByteArray())
                            .joinToString("") { "%02x".format(it) }
                    }
                    val installed = packageManager.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
                    val candidate = packageManager.getPackageArchiveInfo(apk.absolutePath, PackageManager.GET_SIGNING_CERTIFICATES)
                    if (candidate == null || candidate.packageName != packageName) throw Exception("Package mismatch")
                    if (candidate.longVersionCode <= installed.longVersionCode) throw Exception("Not a newer build")
                    val installedSigner = signer(installed)
                    if (installedSigner == null || installedSigner != signer(candidate))
                        throw Exception("Signing certificate differs; the full signed release is required before silent updates can install over this build")
                    val installer = packageManager.packageInstaller
                    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
                    params.setAppPackageName(packageName); params.setSize(apk.length())
                    if (Build.VERSION.SDK_INT >= 31)
                        params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                    val id = installer.createSession(params)
                    installer.openSession(id).use { session ->
                        FileInputStream(apk).use { input ->
                            session.openWrite("base.apk", 0, apk.length()).use { out: OutputStream -> input.copyTo(out); session.fsync(out) }
                        }
                        val callback = PendingIntent.getBroadcast(
                            this, id, Intent(updateAction).setPackage(packageName),
                            PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_MUTABLE)
                        session.commit(callback.intentSender)
                    }
                    runOnUiThread { result.success("Updating Mnemosyne…") }
                } catch (e: Exception) {
                    runOnUiThread { result.error("UPDATE", e.message ?: "Update failed", null) }
                } finally {
                    if (apk != null && !apk.delete()) apk.deleteOnExit()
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
