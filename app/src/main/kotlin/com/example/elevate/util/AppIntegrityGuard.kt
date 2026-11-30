package com.example.elevate.util

import android.app.Activity
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
import android.os.Debug
import android.widget.Toast
import com.example.elevate.BuildConfig
import java.io.BufferedReader
import java.io.FileReader
import java.security.MessageDigest

/**
 * Runtime anti-tamper guard that verifies the APK's release signing certificate,
 * blocks attached debuggers/debuggable flags, and detects hooking frameworks.
 */
object AppIntegrityGuard {

  private const val EXPECTED_RELEASE_SHA256 =
    "9d3e520b2bd7ad2681d353dca202a55c4fc352f18408ceddcf0085d95b5914bb"

  fun verifyOrTerminate(activity: Activity): Boolean {
    if (BuildConfig.DEBUG) return true

    val valid =
      hasExpectedReleaseSignature(activity) &&
        !isDebuggableOrAttached(activity) &&
        !hasHookingLibraries()

    if (!valid) {
      try {
        Toast.makeText(
          activity.applicationContext,
          "Security check failed: Modified or tampered app detected.",
          Toast.LENGTH_LONG
        ).show()
      } catch (_: Exception) {}
      activity.finishAffinity()
      return false
    }
    return true
  }

  @Suppress("DEPRECATION")
  fun hasExpectedReleaseSignature(context: Context): Boolean {
    return try {
      val pm = context.packageManager
      val pkg = context.packageName
      val signatures: Array<Signature>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val info = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES)
        val signingInfo = info.signingInfo ?: return false
        if (signingInfo.hasMultipleSigners()) {
          signingInfo.apkContentsSigners
        } else {
          signingInfo.signingCertificateHistory
        }
      } else {
        pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES).signatures
      }

      if (signatures.isNullOrEmpty()) return false
      val md = MessageDigest.getInstance("SHA-256")
      signatures.any { sig ->
        val digest = md.digest(sig.toByteArray())
        val hex = digest.joinToString("") { "%02x".format(it) }
        constantTimeEquals(EXPECTED_RELEASE_SHA256, hex)
      }
    } catch (_: Exception) {
      false
    }
  }

  fun isDebuggableOrAttached(context: Context): Boolean {
    return try {
      val flagDebuggable =
        (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
      flagDebuggable || Debug.isDebuggerConnected() || Debug.waitingForDebugger()
    } catch (_: Exception) {
      false
    }
  }

  fun hasHookingLibraries(): Boolean {
    return try {
      BufferedReader(FileReader("/proc/self/maps")).use { reader ->
        var line: String?
        while (reader.readLine().also { line = it } != null) {
          val lower = line!!.lowercase()
          if (
            lower.contains("frida") ||
              lower.contains("xposed") ||
              lower.contains("lsposed") ||
              lower.contains("substrate")
          ) {
            return true
          }
        }
      }
      false
    } catch (_: Exception) {
      false
    }
  }

  private fun constantTimeEquals(a: String, b: String): Boolean {
    if (a.length != b.length) return false
    var diff = 0
    for (i in a.indices) {
      diff = diff or (a[i].code xor b[i].code)
    }
    return diff == 0
  }
}
