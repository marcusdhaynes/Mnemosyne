package app.iris.iris;

import android.app.Activity;
import android.app.Application;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicInteger;

/** Emulator fixture only. No production delivery or signing configuration. */
public final class MigrationReplay extends Application implements Application.ActivityLifecycleCallbacks {
    static final String TAG = "MnemosyneReplay";
    static final String PACKAGE = "app.somniel.mnemosyne.migrationtest";
    static final long SOURCE = 31L, TARGET = 32L, EXPECTED_SIZE = __APK_SIZE__L;
    static final String EXPECTED_SHA = "__APK_SHA__", CERT_SHA = "__CERT_SHA__";
    static final AtomicInteger visible = new AtomicInteger();
    static final byte[] MARKER = new byte[]{0x4d, 0x4e, 0x33, 0x31};

    @Override public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT < 31 || !PACKAGE.equals(getPackageName())) return;
        registerActivityLifecycleCallbacks(this);
        try {
            File marker = new File(getFilesDir(), "migration-replay.marker");
            long version = getPackageManager().getPackageInfo(PACKAGE, 0).getLongVersionCode();
            if (version == TARGET) {
                Log.i(TAG, "target-private-marker=" + (marker.isFile() &&
                    java.util.Arrays.equals(MARKER, Files.readAllBytes(marker.toPath()))));
                return;
            }
            if (version != SOURCE || EXPECTED_SIZE <= 0) return;
            if (!marker.exists()) Files.write(marker.toPath(), MARKER);
            JobScheduler scheduler = getSystemService(JobScheduler.class);
            int status = scheduler.schedule(new JobInfo.Builder(34031, new ComponentName(this, ProbeJob.class))
                .setMinimumLatency(45000L).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build());
            Log.i(TAG, "scheduled=" + status);
        } catch (Exception ex) { Log.e(TAG, "fixture initialization failed", ex); }
    }
    @Override public void onActivityStarted(Activity a) { visible.incrementAndGet(); }
    @Override public void onActivityStopped(Activity a) { visible.decrementAndGet(); }
    @Override public void onActivityCreated(Activity a, Bundle b) {}
    @Override public void onActivityResumed(Activity a) {}
    @Override public void onActivityPaused(Activity a) {}
    @Override public void onActivitySaveInstanceState(Activity a, Bundle b) {}
    @Override public void onActivityDestroyed(Activity a) {}

    static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(64);
        for (byte b : bytes) out.append(String.format(Locale.ROOT, "%02x", b & 255));
        return out.toString();
    }
    static boolean trusted(PackageInfo p) throws Exception {
        if (p == null || !PACKAGE.equals(p.packageName) || p.signingInfo == null ||
                p.signingInfo.hasMultipleSigners() || p.signingInfo.getApkContentsSigners().length != 1) return false;
        return CERT_SHA.equals(hex(MessageDigest.getInstance("SHA-256")
            .digest(p.signingInfo.getApkContentsSigners()[0].toByteArray())));
    }
    static void stage(File f) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL("http://127.0.0.1:8765/target.apk").openConnection();
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(20000);
        connection.setInstanceFollowRedirects(false);
        try {
            if (connection.getResponseCode() != 200) throw new SecurityException("fixture HTTP status");
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long total = 0;
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(f)) {
                byte[] buffer = new byte[65536];
                for (int n; (n = in.read(buffer)) != -1; ) {
                    total += n;
                    if (total > EXPECTED_SIZE) throw new SecurityException("oversize fixture");
                    digest.update(buffer, 0, n);
                    out.write(buffer, 0, n);
                }
            }
            if (total != EXPECTED_SIZE || !EXPECTED_SHA.equals(hex(digest.digest())))
                throw new SecurityException("fixture integrity mismatch");
        } finally { connection.disconnect(); }
    }
    public static final class ProbeJob extends JobService {
        volatile boolean stopped;
        @Override public boolean onStartJob(JobParameters parameters) {
            stopped = false;
            new Thread(() -> {
                try { if (!stopped) attempt(); }
                catch (Exception ex) { Log.e(TAG, "self-update failed", ex); }
                finally { jobFinished(parameters, false); }
            }, "emulator-package-replay").start();
            return true;
        }
        @Override public boolean onStopJob(JobParameters p) { stopped = true; return false; }
        void attempt() throws Exception {
            if (!PACKAGE.equals(getPackageName()) || Build.VERSION.SDK_INT < 31 ||
                !getPackageManager().canRequestPackageInstalls() || visible.get() != 0) return;
            File file = new File(getCacheDir(), "isolated-replay.apk");
            try {
                stage(file);
                PackageManager pm = getPackageManager();
                PackageInfo current = pm.getPackageInfo(PACKAGE, PackageManager.GET_SIGNING_CERTIFICATES);
                PackageInfo candidate = pm.getPackageArchiveInfo(file.getAbsolutePath(), PackageManager.GET_SIGNING_CERTIFICATES);
                if (!trusted(current) || current.getLongVersionCode() != SOURCE || !trusted(candidate) ||
                    candidate.getLongVersionCode() != TARGET || candidate.applicationInfo.targetSdkVersion < 35)
                    throw new SecurityException("APK signer, identity, target SDK or version mismatch");
                PackageInstaller installer = pm.getPackageInstaller();
                PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
                params.setAppPackageName(PACKAGE);
                params.setSize(EXPECTED_SIZE);
                params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
                if (Build.VERSION.SDK_INT >= 33) params.setPackageSource(PackageInstaller.PACKAGE_SOURCE_LOCAL_FILE);
                int id = installer.createSession(params);
                boolean committed = false;
                try (PackageInstaller.Session session = installer.openSession(id)) {
                    try (InputStream in = Files.newInputStream(file.toPath()); java.io.OutputStream out = session.openWrite("base.apk", 0, EXPECTED_SIZE)) {
                        byte[] buffer = new byte[65536];
                        for (int n; (n = in.read(buffer)) != -1; ) out.write(buffer, 0, n);
                        session.fsync(out);
                    }
                    if (stopped || visible.get() != 0) return;
                    Intent result = new Intent(this, ReplayResult.class).setAction(PACKAGE + ".RESULT");
                    PendingIntent pending = PendingIntent.getBroadcast(this, id, result,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
                    Log.i(TAG, "committing signed fixture on background job");
                    session.commit(pending.getIntentSender());
                    committed = true;
                } finally { if (!committed) installer.abandonSession(id); }
            } finally { Files.deleteIfExists(file.toPath()); }
        }
    }
    public static final class ReplayResult extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent result) {
            int status = result.getIntExtra(PackageInstaller.EXTRA_STATUS, Integer.MIN_VALUE);
            Log.i(TAG, "installer-status=" + status);
            // Deliberately never opens or taps an installer confirmation.
        }
    }
}
