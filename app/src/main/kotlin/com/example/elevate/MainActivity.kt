package com.example.elevate

import android.app.PictureInPictureParams
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.example.elevate.ui.theme.ElevateTheme
import com.example.elevate.util.LocalPipController
import com.example.elevate.util.NotificationChannelManager
import com.example.elevate.util.PipController

class MainActivity : ComponentActivity(), PipController {

  override var isInPip: Boolean by mutableStateOf(false)
    private set

  private var isVideoPlaying: Boolean = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (!com.example.elevate.util.AppIntegrityGuard.verifyOrTerminate(this)) {
      return
    }
    // Hardware security & DRM: prevents screenshot/screen-recording of protected content & tests
    window.setFlags(
      WindowManager.LayoutParams.FLAG_SECURE,
      WindowManager.LayoutParams.FLAG_SECURE
    )
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
        WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
      )
    }
    NotificationChannelManager.createNotificationChannels(this)
    com.example.elevate.ui.theme.ThemeManager.init(this)
    enableEdgeToEdge()

    // Real-time listener for OS Picture-in-Picture mode transitions
    addOnPictureInPictureModeChangedListener { info ->
      this.isInPip = info.isInPictureInPictureMode
    }

    setContent {
      CompositionLocalProvider(
        LocalPipController provides this,
        com.example.elevate.ui.theme.LocalThemeManager provides com.example.elevate.ui.theme.ThemeManager
      ) {
        ElevateTheme {
          Surface(
            modifier = Modifier.fillMaxSize(),
            color = MaterialTheme.colorScheme.background
          ) {
            MainNavigation()
          }
        }
      }
    }
  }

  override fun enterPip() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      try {
        val builder = PictureInPictureParams.Builder()
          .setAspectRatio(Rational(16, 9))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          builder.setAutoEnterEnabled(true)
        }
        val success = enterPictureInPictureMode(builder.build())
        android.util.Log.d("ElevatePip", "enterPictureInPictureMode returned: $success")
      } catch (e: Exception) {
        android.util.Log.w("ElevatePip", "Failed to enter PiP: ${e.message}", e)
      }
    }
  }

  override fun setPlaying(playing: Boolean) {
    this.isVideoPlaying = playing
    android.util.Log.d("ElevatePip", "setPlaying called with playing=$playing")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      try {
        val params = PictureInPictureParams.Builder()
          .setAspectRatio(Rational(16, 9))
          .setAutoEnterEnabled(playing)
          .build()
        setPictureInPictureParams(params)
      } catch (e: Exception) {
        android.util.Log.w("ElevatePip", "setPictureInPictureParams failed: ${e.message}", e)
      }
    }
  }

  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    // If a lecture is actively playing when the student hits Home, auto-enter PiP
    if (isVideoPlaying) {
      enterPip()
    }
  }

  override fun onPictureInPictureModeChanged(
    isInPictureInPictureMode: Boolean,
    newConfig: Configuration
  ) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
    this.isInPip = isInPictureInPictureMode
  }

  @Deprecated("Deprecated in Java")
  override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean) {
    @Suppress("DEPRECATION")
    super.onPictureInPictureModeChanged(isInPictureInPictureMode)
    this.isInPip = isInPictureInPictureMode
  }
}
