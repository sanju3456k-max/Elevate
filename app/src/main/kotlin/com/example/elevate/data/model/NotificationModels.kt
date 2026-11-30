package com.example.elevate.data.model

enum class NotificationType(val label: String) {
  NEW_LECTURE("New Lecture"),
  NEW_TEST("Mock Test"),
  BATCH_ANNOUNCEMENT("Announcement"),
  SCHEDULE_CHANGE("Schedule Update"),
  DOUBTS_REPLY("Doubt Resolved")
}

data class RealUpdateNotification(
  val id: String,
  val batchId: String,
  val batchName: String,
  val type: NotificationType,
  val title: String,
  val body: String,
  val timestampText: String,
  val isRead: Boolean = false,
  val targetLectureId: String? = null,
  val targetTestId: String? = null
)

object NotificationSampleData {
  val mockNotifications: List<RealUpdateNotification> = listOf(
    RealUpdateNotification(
      id = "notif-01",
      batchId = "batch-zenith-2026",
      batchName = "Zenith JEE 2026",
      type = NotificationType.NEW_LECTURE,
      title = "New Lecture Uploaded: Integral Calculus Part 3",
      body = "Definite integrals by substitution, trigonometric transforms, and bypass formulas now available in HD.",
      timestampText = "15m ago",
      isRead = false,
      targetLectureId = "lec-03"
    ),
    RealUpdateNotification(
      id = "notif-02",
      batchId = "batch-zenith-2026",
      batchName = "Zenith JEE 2026",
      type = NotificationType.NEW_TEST,
      title = "CBT Mock Test 04 Live: Calculus Full Length",
      body = "30-question timed exam is now live. Exam window closes tonight at 11:59 PM.",
      timestampText = "2h ago",
      isRead = false,
      targetTestId = "test-jee-adv-01"
    ),
    RealUpdateNotification(
      id = "notif-03",
      batchId = "batch-formula-dpp",
      batchName = "Formula Derivation Drill",
      type = NotificationType.BATCH_ANNOUNCEMENT,
      title = "DPP-08 Solution Sheet & KaTeX Formulas Released",
      body = "Detailed step-by-step derivations for Coordinate Geometry short tricks uploaded to batch notes.",
      timestampText = "5h ago",
      isRead = false
    ),
    RealUpdateNotification(
      id = "notif-04",
      batchId = "batch-zenith-2026",
      batchName = "Zenith JEE 2026",
      type = NotificationType.SCHEDULE_CHANGE,
      title = "Live Doubts Clinic Rescheduled to 6:00 PM IST",
      body = "Faculty discussion session shifted by 1 hour due to advanced exam review.",
      timestampText = "Yesterday",
      isRead = true
    ),
    RealUpdateNotification(
      id = "notif-05",
      batchId = "batch-formula-dpp",
      batchName = "Formula Derivation Drill",
      type = NotificationType.NEW_LECTURE,
      title = "Lecture 04: Vector 3D Coordinate Geometry",
      body = "Cross-products, shortest distance between skew lines, and tetrahedron volume derivations.",
      timestampText = "2 days ago",
      isRead = true,
      targetLectureId = "lec-04"
    )
  )
}
