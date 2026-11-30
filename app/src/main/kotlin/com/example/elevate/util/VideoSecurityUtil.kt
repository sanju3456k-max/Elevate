package com.example.elevate.util

import android.util.Base64
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

object VideoSecurityUtil {
  private const val OBFUSCATION_SALT = "EDUPULSE_SECURE_TOKEN_v1"
  const val DEFAULT_FALLBACK_YOUTUBE_ID = "WUvTyaaNkzM"

  private val YOUTUBE_REGEX = Regex(
    """(?:youtube\.com\/(?:[^\/\n\s]+\/\S+\/|(?:v|e(?:mbed)?|live|shorts)\/|\S*?[?&]v=)|youtu\.be\/)([a-zA-Z0-9_-]{11})"""
  )
  private val YOUTUBE_ID_EXACT_REGEX = Regex("""^[a-zA-Z0-9_-]{11}$""")

  fun extractYouTubeId(urlOrId: String?): String? {
    if (urlOrId.isNullOrBlank()) return null
    val trimmed = urlOrId.trim()
    if (YOUTUBE_ID_EXACT_REGEX.matches(trimmed)) return trimmed

    val directMatch = Regex("""^([a-zA-Z0-9_-]{11})(?:[?&#].*)?$""").find(trimmed)
    if (directMatch != null) return directMatch.groupValues[1]

    val match = YOUTUBE_REGEX.find(trimmed)
    return match?.groupValues?.get(1)
  }

  fun deobfuscateVideoKey(encryptedKey: String?): String {
    if (encryptedKey.isNullOrBlank()) return DEFAULT_FALLBACK_YOUTUBE_ID
    val trimmed = encryptedKey.trim()

    // 1. Direct 11-char ID
    if (YOUTUBE_ID_EXACT_REGEX.matches(trimmed)) {
      return trimmed
    }

    // 2. Direct URL
    val directUrlId = extractYouTubeId(trimmed)
    if (directUrlId != null) return directUrlId

    // 3. XOR decode with OBFUSCATION_SALT
    try {
      val decodedBytes = decodeBase64(trimmed)
      if (decodedBytes != null && decodedBytes.isNotEmpty()) {
        val saltBytes = OBFUSCATION_SALT.toByteArray(StandardCharsets.UTF_8)
        val sb = StringBuilder()
        for (i in decodedBytes.indices) {
          val b = decodedBytes[i].toInt() and 0xFF
          val saltByte = saltBytes[i % saltBytes.size].toInt() and 0xFF
          sb.append((b xor saltByte).toChar())
        }
        val decodedStr = sb.toString()
        val candidate = try {
          URLDecoder.decode(decodedStr, "UTF-8").trim()
        } catch (_: Exception) {
          decodedStr.trim()
        }
        val candidateYtId = extractYouTubeId(candidate)
          ?: if (YOUTUBE_ID_EXACT_REGEX.matches(candidate)) candidate else null
        if (candidateYtId != null) {
          return candidateYtId
        }
      }
    } catch (_: Exception) {}

    // 4. Plain Base64 decode
    try {
      val plainBytes = decodeBase64(trimmed)
      if (plainBytes != null && plainBytes.isNotEmpty()) {
        val plain = String(plainBytes, StandardCharsets.UTF_8).trim()
        val candidate = extractYouTubeId(plain)
          ?: if (YOUTUBE_ID_EXACT_REGEX.matches(plain)) plain else null
        if (candidate != null) return candidate
      }
    } catch (_: Exception) {}

    // 5. Fallback 11-char regex in string
    val any11 = Regex("""[a-zA-Z0-9_-]{11}""").find(trimmed)
    if (any11 != null) {
      return any11.value
    }

    return DEFAULT_FALLBACK_YOUTUBE_ID
  }

  fun getLectureThumbnailUrl(encryptedVideoId: String?, existingThumbnail: String? = null): String {
    if (!existingThumbnail.isNullOrBlank() && !existingThumbnail.contains("unsplash.com")) {
      return existingThumbnail
    }
    val ytId = deobfuscateVideoKey(encryptedVideoId)
    return "https://img.youtube.com/vi/$ytId/hqdefault.jpg"
  }

  private fun decodeBase64(input: String): ByteArray? {
    return try {
      Base64.decode(input, Base64.DEFAULT)
    } catch (_: Exception) {
      try {
        java.util.Base64.getDecoder().decode(input)
      } catch (_: Exception) {
        null
      }
    }
  }
}
