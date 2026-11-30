package com.example.elevate.util

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build

object NotificationChannelManager {
  const val CHANNEL_BATCH_UPDATES = "elevate_batch_updates"
  const val CHANNEL_TEST_ALERTS = "elevate_test_alerts"
  const val CHANNEL_ANNOUNCEMENTS = "elevate_announcements"

  fun createNotificationChannels(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val notificationManager =
        context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

      val batchChannel = NotificationChannel(
        CHANNEL_BATCH_UPDATES,
        "Batch Curriculum & Lectures",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "Instant alerts when new lectures, notes, or DPP drills are uploaded"
        enableVibration(true)
      }

      val testChannel = NotificationChannel(
        CHANNEL_TEST_ALERTS,
        "Mock Tests & Assessments",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "Reminders for scheduled CBT mock exams and OMR grading summaries"
        enableVibration(true)
      }

      val announcementChannel = NotificationChannel(
        CHANNEL_ANNOUNCEMENTS,
        "Batch Announcements",
        NotificationManager.IMPORTANCE_DEFAULT
      ).apply {
        description = "Important faculty announcements and schedule changes"
      }

      notificationManager.createNotificationChannels(
        listOf(batchChannel, testChannel, announcementChannel)
      )
    }
  }
}
