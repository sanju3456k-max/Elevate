package com.example.elevate.util

import android.app.Activity
import android.app.PictureInPictureParams
import android.os.Build
import android.util.Rational
import androidx.compose.runtime.compositionLocalOf

interface PipController {
  val isInPip: Boolean
  fun enterPip()
  fun setPlaying(playing: Boolean)
}

val LocalPipController = compositionLocalOf<PipController> {
  object : PipController {
    override val isInPip: Boolean = false
    override fun enterPip() {}
    override fun setPlaying(playing: Boolean) {}
  }
}

fun enterSystemPictureInPicture(activity: Activity) {
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
    try {
      val params = PictureInPictureParams.Builder()
        .setAspectRatio(Rational(16, 9))
        .build()
      activity.enterPictureInPictureMode(params)
    } catch (_: Exception) {}
  }
}
