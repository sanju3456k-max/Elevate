package com.example.elevate.ui.theme

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.compositionLocalOf
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Manages dynamic runtime theme toggling (Light / Dark mode) with SharedPreferences persistence.
 */
object ThemeManager {
  private const val PREFS_NAME = "elevate_theme_prefs"
  private const val KEY_IS_DARK = "key_is_dark_mode"

  private var prefs: SharedPreferences? = null
  private val _isDarkMode = MutableStateFlow(false)
  val isDarkMode: StateFlow<Boolean> = _isDarkMode.asStateFlow()

  fun init(context: Context) {
    if (prefs == null) {
      prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val saved = prefs?.getBoolean(KEY_IS_DARK, false) ?: false
      _isDarkMode.value = saved
    }
  }

  fun toggleTheme() {
    val next = !_isDarkMode.value
    _isDarkMode.value = next
    prefs?.edit()?.putBoolean(KEY_IS_DARK, next)?.apply()
  }

  fun setDarkMode(dark: Boolean) {
    _isDarkMode.value = dark
    prefs?.edit()?.putBoolean(KEY_IS_DARK, dark)?.apply()
  }
}

val LocalThemeManager = compositionLocalOf { ThemeManager }
