package app.somniel.mnemosyne.update;

import java.nio.file.Path;

public final class IdleGuardProbe {
    public static void main(String[] args) throws Exception {
        Path root = Path.of(args[0]);
        AndroidUpdateIdleGuard.Role role = AndroidUpdateIdleGuard.Role.valueOf(args[1]);
        AndroidUpdateIdleGuard.SessionState observation = AndroidUpdateIdleGuard.SessionState.valueOf(args[2]);
        try (AndroidUpdateIdleGuard.Lease lease = AndroidUpdateIdleGuard.tryAcquire(root, role, r -> observation)) {
            if (lease == null) { System.out.println("BLOCKED"); return; }
            // Nested attempts must neither acquire nor accidentally release the existing POSIX lock.
            if (AndroidUpdateIdleGuard.tryAcquire(root, role, r -> observation) != null)
                throw new AssertionError("Unexpected same-process duplicate lease");
            if (args[3].equals("reserve")) lease.reserveInstallerSession(204, 32);
            System.out.println("ACQUIRED");
            if (args[3].equals("hold") || args[3].equals("reserve")) {
                if (role==AndroidUpdateIdleGuard.Role.CATALOG_WRITER) {
                    try {
                        lease.reserveInstallerSession(99, 32);
                        throw new AssertionError("Writer persisted installer intent");
                    } catch (IllegalStateException expected) {}
                }
                System.in.read();
            }
        }
    }
}
