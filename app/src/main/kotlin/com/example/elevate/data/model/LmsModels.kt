package com.example.elevate.data.model

import kotlinx.serialization.Serializable

@Serializable
data class Batch(
  val id: String,
  val title: String,
  val tagline: String = "",
  val description: String = "",
  val instructor: String = "Elevate Faculty",
  val facultyDesignation: String = "Master Educator",
  val facultyAvatarUrl: String = "",
  val category: String = "Batch #01",
  val rating: Double = 4.9,
  val lectureCount: Int = 0,
  val testCount: Int = 0,
  val progressPercentage: Int = 0,
  val startDate: String = "Instant Access",
  val endDate: String = "",
  val bannerColorHex: String = "#0B57D0",
  val bannerUrl: String = "",
  val thumbnailUrl: String = "",
  val isPublished: Boolean = true,
  val allowGuestAccess: Boolean = true,
  val isPrivateRosterOnly: Boolean = false,
  val price: Double = 0.0,
  val originalPrice: Double = 0.0
)

@Serializable
data class PdfNote(
  val id: String,
  val title: String,
  val url: String = "",
  val size: String = "1.5 MB",
  val pages: Int = 5,
  val type: String = "pdf"
)

@Serializable
data class Chapter(
  val id: String,
  val batchId: String,
  val title: String,
  val description: String = "",
  val order: Int = 1,
  val totalLectures: Int = 0,
  val completedLectures: Int = 0,
  val pdfNotes: List<PdfNote> = emptyList()
)

@Serializable
data class Lecture(
  val id: String,
  val batchId: String,
  val chapterId: String,
  val title: String,
  val description: String = "",
  val durationMinutes: Int = 45,
  val videoUrl: String = "",
  val encryptedVideoId: String = "",
  val videoSourceType: String = "youtube",
  val isLive: Boolean = false,
  val thumbnailUrl: String = "",
  val isFreePreview: Boolean = true,
  val isCompleted: Boolean = false,
  val watchProgressSeconds: Int = 0,
  val pdfNotes: List<PdfNote> = emptyList(),
  val publishedDate: String = "2026-11-10"
)

@Serializable
data class Announcement(
  val id: String,
  val batchId: String,
  val title: String,
  val message: String,
  val date: String,
  val isImportant: Boolean = false
)
