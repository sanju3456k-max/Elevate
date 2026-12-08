package com.elevatelabs.app;

import android.app.Activity;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.os.Debug;
import android.widget.Toast;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * Runtime anti-tamper guard that verifies the APK's release signing certificate,
 * blocks attached debuggers/debuggable flags, and detects hooking frameworks.
 */
public final class AppIntegrityGuard {

    private static final String EXPECTED_RELEASE_SHA256 =
        "9d3e520b2bd7ad2681d353dca202a55c4fc352f18408ceddcf0085d95b5914bb";

    private AppIntegrityGuard() {}

    public static boolean verifyOrTerminate(Activity activity) {
        if (activity == null) return false;
        if (BuildConfig.DEBUG) {
            return true;
        }

        boolean valid =
            hasExpectedReleaseSignature(activity) &&
            !isDebuggableOrAttached(activity) &&
            !hasHookingLibraries();

        if (!valid) {
            try {
                Toast.makeText(
                    activity.getApplicationContext(),
                    "Security check failed: Modified or tampered app detected.",
                    Toast.LENGTH_LONG
                ).show();
            } catch (Exception ignored) {}
            activity.finishAffinity();
            return false;
        }
        return true;
    }

    public static boolean hasExpectedReleaseSignature(Context context) {
        try {
            PackageManager pm = context.getPackageManager();
            String pkg = context.getPackageName();
            Signature[] signatures;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
                if (info.signingInfo == null) return false;
                signatures = info.signingInfo.hasMultipleSigners()
                    ? info.signingInfo.getApkContentsSigners()
                    : info.signingInfo.getSigningCertificateHistory();
            } else {
                @SuppressWarnings("deprecation")
                PackageInfo info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
                @SuppressWarnings("deprecation")
                Signature[] legacy = info.signatures;
                signatures = legacy;
            }

            if (signatures == null || signatures.length == 0) return false;

            MessageDigest md = MessageDigest.getInstance("SHA-256");
            for (Signature sig : signatures) {
                byte[] digest = md.digest(sig.toByteArray());
                String hex = toHex(digest);
                if (constantTimeEquals(EXPECTED_RELEASE_SHA256, hex)) {
                    return true;
                }
            }
        } catch (Exception ignored) {
            return false;
        }
        return false;
    }

    public static boolean isDebuggableOrAttached(Context context) {
        try {
            boolean flagDebuggable =
                (context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            if (flagDebuggable || Debug.isDebuggerConnected() || Debug.waitingForDebugger()) {
                return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    public static boolean hasHookingLibraries() {
        try (BufferedReader reader = new BufferedReader(new FileReader("/proc/self/maps"))) {
            String line;
            while ((line = reader.readLine()) != null) {
                String lower = line.toLowerCase();
                if (
                    lower.contains("frida") ||
                    lower.contains("xposed") ||
                    lower.contains("lsposed") ||
                    lower.contains("substrate")
                ) {
                    return true;
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    /**
     * Returns the lowercase hex SHA-256 of the primary APK signing certificate, or "" on failure.
     */
    public static String getSigningCertSha256(Context context) {
        if (context == null) return "";
        try {
            PackageManager pm = context.getPackageManager();
            String pkg = context.getPackageName();
            PackageInfo info;
            Signature[] signatures;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
                if (info.signingInfo == null) return "";
                signatures = info.signingInfo.hasMultipleSigners()
                    ? info.signingInfo.getApkContentsSigners()
                    : info.signingInfo.getSigningCertificateHistory();
            } else {
                info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES);
                signatures = info.signatures;
            }
            if (signatures == null || signatures.length == 0) return "";
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return toHex(md.digest(signatures[0].toByteArray()));
        } catch (Throwable ignored) {
            return "";
        }
    }

    /**
     * Public helper for native security telemetry: verifies the release signing cert,
     * absence of debugger/debuggable flag, and absence of hooking libraries.
     */
    public static boolean isIntegrityValid(Context context) {
        if (context == null) return false;
        if (BuildConfig.DEBUG) {
            return !hasHookingLibraries();
        }
        return hasExpectedReleaseSignature(context)
            && !isDebuggableOrAttached(context)
            && !hasHookingLibraries();
    }

    /**
     * Detects common Android emulators (Genymotion, BlueStacks, QEMU, Android SDK emulator, Nox, LDPlayer).
     */
    public static boolean isEmulator() {
        String fingerprint = Build.FINGERPRINT != null ? Build.FINGERPRINT.toLowerCase(Locale.US) : "";
        String model = Build.MODEL != null ? Build.MODEL.toLowerCase(Locale.US) : "";
        String manufacturer = Build.MANUFACTURER != null ? Build.MANUFACTURER.toLowerCase(Locale.US) : "";
        String brand = Build.BRAND != null ? Build.BRAND.toLowerCase(Locale.US) : "";
        String device = Build.DEVICE != null ? Build.DEVICE.toLowerCase(Locale.US) : "";
        String product = Build.PRODUCT != null ? Build.PRODUCT.toLowerCase(Locale.US) : "";
        String hardware = Build.HARDWARE != null ? Build.HARDWARE.toLowerCase(Locale.US) : "";

        if (fingerprint.startsWith("generic")
            || fingerprint.startsWith("unknown")
            || fingerprint.contains("vbox")
            || fingerprint.contains("test-keys")
            || model.contains("google_sdk")
            || model.contains("emulator")
            || model.contains("android sdk built for x86")
            || model.contains("bluestacks")
            || manufacturer.contains("genymotion")
            || (brand.startsWith("generic") && device.startsWith("generic"))
            || "google_sdk".equals(product)
            || product.contains("sdk_gphone")
            || product.contains("vbox86p")
            || product.contains("emulator")
            || product.contains("simulator")
            || hardware.contains("goldfish")
            || hardware.contains("ranchu")
            || hardware.contains("vbox86")) {
            return true;
        }

        String[] qemuPipes = {"/dev/socket/qemud", "/dev/qemu_pipe"};
        for (String path : qemuPipes) {
            if (new File(path).exists()) {
                return true;
            }
        }
        return false;
    }

    /**
     * Detects app cloners / dual-space / virtual app containers (Parallel Space, Dual Space, VirtualXposed, etc.).
     */
    public static boolean isClonedOrVirtualEnvironment(Context context) {
        if (context == null) return false;
        try {
            String filesPath = context.getFilesDir().getAbsolutePath();
            String pkg = context.getPackageName();
            if (pkg == null || pkg.isEmpty()) {
                return true;
            }
            // Normal Android multi-user paths are /data/user/<userId>/<pkg> or /data/data/<pkg>.
            // Dual-space / virtual cloners nest inside another host app's data directory or user 999.
            String expectedUser0 = "/data/user/0/" + pkg;
            String expectedLegacy = "/data/data/" + pkg;
            if (!filesPath.startsWith(expectedUser0) && !filesPath.startsWith(expectedLegacy)) {
                // Allow secondary work profile (/data/user/<n>/<pkg>) only if not nested in another package
                String lower = filesPath.toLowerCase(Locale.US);
                if (lower.contains("parallel")
                    || lower.contains("dual")
                    || lower.contains("virtual")
                    || lower.contains("clone")
                    || lower.contains("999")
                    || !filesPath.endsWith("/" + pkg + "/files")) {
                    return true;
                }
            }
        } catch (Throwable ignored) {
        }
        return false;
    }

    /**
     * Detects rooted Android environments (su binaries, Magisk, KernelSU, SuperSU, or test-keys).
     */
    public static boolean isRooted(Context context) {
        try {
            if (Build.TAGS != null && Build.TAGS.contains("test-keys")) {
                return true;
            }
            String[] suPaths = {
                "/system/bin/su",
                "/system/xbin/su",
                "/sbin/su",
                "/vendor/bin/su",
                "/data/local/xbin/su",
                "/data/local/bin/su",
                "/su/bin/su",
                "/system/app/Superuser.apk",
                "/sbin/magisk"
            };
            for (String path : suPaths) {
                if (new File(path).exists()) {
                    return true;
                }
            }
            if (context != null) {
                PackageManager pm = context.getPackageManager();
                String[] rootPackages = {
                    "com.topjohnwu.magisk",
                    "eu.chainfire.supersu",
                    "com.koushikdutta.superuser",
                    "com.noshufou.android.su",
                    "me.weishu.kernelsu"
                };
                for (String pkg : rootPackages) {
                    try {
                        pm.getPackageInfo(pkg, 0);
                        return true;
                    } catch (PackageManager.NameNotFoundException ignored) {}
                }
            }
            if (hasRootMountArtifacts() || isBootloaderUnlocked()) {
                return true;
            }
        } catch (Throwable ignored) {}
        return false;
    }

    private static boolean hasRootMountArtifacts() {
        String[] procFiles = {"/proc/self/mountinfo", "/proc/self/mounts"};
        for (String procFile : procFiles) {
            try (BufferedReader reader = new BufferedReader(new FileReader(procFile))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    String lower = line.toLowerCase(Locale.US);
                    if (lower.contains("magisk")
                        || lower.contains("zygisk")
                        || lower.contains("kernelsu")
                        || lower.contains("/ksu")
                        || lower.contains("apatch")
                        || lower.contains("/debug_ramdisk")) {
                        return true;
                    }
                }
            } catch (Exception ignored) {}
        }
        return false;
    }

    private static boolean isBootloaderUnlocked() {
        String verifiedBoot = getSystemProperty("ro.boot.verifiedbootstate");
        if ("orange".equalsIgnoreCase(verifiedBoot) || "red".equalsIgnoreCase(verifiedBoot)) {
            return true;
        }
        String flashLocked = getSystemProperty("ro.boot.flash.locked");
        if ("0".equals(flashLocked)) {
            return true;
        }
        String vbmetaState = getSystemProperty("ro.boot.vbmeta.device_state");
        return "unlocked".equalsIgnoreCase(vbmetaState);
    }

    private static String getSystemProperty(String key) {
        try {
            Class<?> sp = Class.forName("android.os.SystemProperties");
            Object val = sp.getMethod("get", String.class, String.class).invoke(null, key, "");
            return val != null ? val.toString().trim() : "";
        } catch (Throwable ignored) {
            return "";
        }
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b & 0xff));
        }
        return sb.toString();
    }

    private static boolean constantTimeEquals(String a, String b) {
        if (a == null || b == null || a.length() != b.length()) return false;
        int diff = 0;
        for (int i = 0; i < a.length(); i++) {
            diff |= a.charAt(i) ^ b.charAt(i);
        }
        return diff == 0;
    }
}
