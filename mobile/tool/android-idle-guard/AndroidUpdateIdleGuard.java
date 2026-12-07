/*
 * Android writer / installer process exclusion. Candidate only; not connected
 * to Flutter bootstrap, a live installer, or a release workflow.
 */
package app.somniel.mnemosyne.update;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.channels.OverlappingFileLockException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class AndroidUpdateIdleGuard {
    // POSIX can release process-owned locks if another descriptor of that inode
    // closes. Reserve the canonical path in this JVM before opening any descriptor.
    private static final Set<Path> IN_PROCESS = ConcurrentHashMap.newKeySet();
    private static final String LOCK = "catalog-and-installer.lock";
    private static final String PENDING = "installer-session.v1";
    private static final Pattern SERIALIZED = Pattern.compile("MN1 ([0-9]{1,10}) ([0-9]{1,10})\n");

    public enum Role { CATALOG_WRITER, INSTALLER }
    public enum SessionState { LIVE, TERMINAL, UNKNOWN }

    @FunctionalInterface
    public interface SessionInspector {
        // TERMINAL must mean this exact owned session cannot still replace app data.
        SessionState inspect(Reservation reservation) throws IOException;
    }

    public static final class Reservation {
        public final int id;
        public final long targetVersion;
        private Reservation(int id, long targetVersion) {
            if (id < 0 || targetVersion <= 0 || targetVersion > 2100000000L) {
                throw new IllegalArgumentException("Invalid installer session identity");
            }
            this.id = id;
            this.targetVersion = targetVersion;
        }
        private boolean matches(Reservation other) {
            return other != null && id == other.id && targetVersion == other.targetVersion;
        }
    }

    private AndroidUpdateIdleGuard() {}

    /**
     * Pass a pre-created app-private, no-backup directory shared by the two processes.
     * Returns null if another owner is active or a live/unverifiable install is reserved.
     * I/O errors and malformed state throw, and must fail closed at startup and install.
     */
    public static Lease tryAcquire(Path dir, Role role, SessionInspector sessions) throws IOException {
        Objects.requireNonNull(role);
        Objects.requireNonNull(sessions);
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) {
            throw new IOException("Expected an app-private guard directory");
        }
        Path canonical = dir.toRealPath();
        Path key = canonical.resolve(LOCK);
        if (!IN_PROCESS.add(key)) return null;
        FileChannel channel = null;
        FileLock lock = null;
        boolean handedOff = false;
        try {
            channel = FileChannel.open(key, StandardOpenOption.CREATE,
                    StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
            try { lock = channel.tryLock(); }
            catch (OverlappingFileLockException alreadyHeldInProcess) { return null; }
            if (lock == null) return null;
            Path pending = canonical.resolve(PENDING);
            Reservation reservation = read(pending);
            if (reservation != null) {
                SessionState observed = sessions.inspect(reservation);
                if (observed != SessionState.TERMINAL) return null;
                Files.delete(pending);
                syncDirectory(canonical);
            }
            Lease acquired = new Lease(canonical, key, role, channel, lock);
            handedOff = true;
            return acquired;
        } finally {
            if (!handedOff) {
                try { if (lock != null) lock.release(); }
                finally {
                    try { if (channel != null) channel.close(); }
                    finally { IN_PROCESS.remove(key); }
                }
            }
        }
    }

    public static final class Lease implements AutoCloseable {
        private final Path directory;
        private final Path key;
        private final Role role;
        private final FileChannel channel;
        private final FileLock lock;
        private boolean closed;
        private Lease(Path directory, Path key, Role role, FileChannel channel, FileLock lock) {
            this.directory = directory;
            this.key = key;
            this.role = role;
            this.channel = channel;
            this.lock = lock;
        }

        /** Persist BEFORE commit; the file survives the application being killed during replacement. */
        public synchronized void reserveInstallerSession(int sessionId, long version) throws IOException {
            if (closed || !lock.isValid() || role != Role.INSTALLER) throw new IllegalStateException("Installer lease required");
            Reservation next = new Reservation(sessionId, version);
            Path pending = directory.resolve(PENDING);
            Reservation old = read(pending);
            if (old != null) {
                if (old.matches(next)) { syncDirectory(directory); return; }
                throw new IOException("Unfinished installer reservation");
            }
            Path temp = Files.createTempFile(directory, ".pending-", ".part");
            try {
                ByteBuffer data = ByteBuffer.wrap(("MN1 " + next.id + " " + next.targetVersion + "\n")
                        .getBytes(StandardCharsets.US_ASCII));
                try (FileChannel snapshot = FileChannel.open(temp, StandardOpenOption.WRITE)) {
                    while (data.hasRemaining()) snapshot.write(data);
                    snapshot.force(true);
                }
                Files.move(temp, pending, StandardCopyOption.ATOMIC_MOVE);
                syncDirectory(directory);
            } finally { Files.deleteIfExists(temp); }
        }

        @Override public synchronized void close() throws IOException {
            if (closed) return;
            closed = true;
            try { lock.release(); }
            finally {
                try { channel.close(); }
                finally { IN_PROCESS.remove(key); }
            }
            // The durable reservation is INTENTIONALLY not deleted on close.
        }
    }

    private static Reservation read(Path path) throws IOException {
        java.nio.file.attribute.BasicFileAttributes attrs;
        try {
            attrs = Files.readAttributes(path, java.nio.file.attribute.BasicFileAttributes.class,
                    LinkOption.NOFOLLOW_LINKS);
        } catch (java.nio.file.NoSuchFileException missing) { return null; }
        if (!attrs.isRegularFile() || attrs.size() < 8 || attrs.size() > 27) {
            throw new IOException("Malformed installer reservation");
        }
        Matcher content = SERIALIZED.matcher(new String(Files.readAllBytes(path), StandardCharsets.US_ASCII));
        if (!content.matches()) throw new IOException("Malformed installer reservation");
        try { return new Reservation(Integer.parseInt(content.group(1)), Long.parseLong(content.group(2))); }
        catch (IllegalArgumentException invalid) { throw new IOException("Invalid installer reservation", invalid); }
    }

    private static void syncDirectory(Path dir) throws IOException {
        try (FileChannel metadata = FileChannel.open(dir, StandardOpenOption.READ)) { metadata.force(true); }
    }
}
