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
import java.io.FileReader;
import java.security.MessageDigest;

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
