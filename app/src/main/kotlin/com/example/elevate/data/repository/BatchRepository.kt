package com.example.elevate.data.repository

import com.example.elevate.data.model.Announcement
import com.example.elevate.data.model.Batch
import com.example.elevate.data.model.Chapter
import com.example.elevate.data.model.Lecture
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map

class BatchRepository {

  private val _batches = MutableStateFlow(
    listOf(
      Batch(
        id = "batch-zenith-2026",
        title = "Zenith JEE Advanced 2026 Mathematics",
        tagline = "Comprehensive syllabus coverage with timed CBT mock drills.",
        description = "Advanced Calculus, Coordinate Geometry, Vectors, and 3D Geometry with Olympiad problem workshops.",
        instructor = "Elevate Senior Faculty",
        lectureCount = 18,
        testCount = 6,
        progressPercentage = 72
      ),
      Batch(
        id = "batch-formula-dpp",
        title = "Formula Derivation & Rapid DPP Drill",
        tagline = "High-yield formulas, short tricks, and daily problem sets.",
        description = "Derivations of core calculus theorems, trigonometric transformations, and speed drill techniques.",
        instructor = "Elevate JEE Team",
        lectureCount = 12,
        testCount = 4,
        progressPercentage = 35
      ),
      Batch(
        id = "batch-mock-intensive",
        title = "JEE Advanced Mock Exam Intensive",
        tagline = "Full-length 3-hour mock test simulations with in-depth analysis.",
        description = "Rigorous multi-correct, matrix-match, and numerical question training for JEE Advanced.",
        instructor = "Assessment Review Board",
        lectureCount = 8,
        testCount = 12,
        progressPercentage = 90
      )
    )
  )

  private val _chapters = MutableStateFlow(
    listOf(
      Chapter(
        id = "ch-calc-01",
        batchId = "batch-zenith-2026",
        title = "Chapter 01: Limits, Continuity & Differentiability",
        order = 1,
        totalLectures = 4,
        completedLectures = 4
      ),
      Chapter(
        id = "ch-calc-02",
        batchId = "batch-zenith-2026",
        title = "Chapter 02: Applications of Derivatives & Tangents",
        order = 2,
        totalLectures = 6,
        completedLectures = 4
      ),
      Chapter(
        id = "ch-calc-03",
        batchId = "batch-zenith-2026",
        title = "Chapter 03: Definite Integration & Area Under Curves",
        order = 3,
        totalLectures = 8,
        completedLectures = 2
      )
    )
  )

  private val _lectures = MutableStateFlow(
    listOf(
      Lecture(
        id = "lec-01",
        batchId = "batch-zenith-2026",
        chapterId = "ch-calc-01",
        title = "Lecture 01: Standard Indeterminate Forms & L'Hôpital",
        durationMinutes = 58,
        isCompleted = true,
        watchProgressSeconds = 3480
      ),
      Lecture(
        id = "lec-02",
        batchId = "batch-zenith-2026",
        chapterId = "ch-calc-02",
        title = "Lecture 02: Core Formulas & Derivation Workshop",
        durationMinutes = 64,
        isCompleted = false,
        watchProgressSeconds = 2535
      ),
      Lecture(
        id = "lec-03",
        batchId = "batch-zenith-2026",
        chapterId = "ch-calc-02",
        title = "Lecture 03: Maxima & Minima on Constrained Intervals",
        durationMinutes = 72,
        isCompleted = false,
        watchProgressSeconds = 0
      ),
      Lecture(
        id = "lec-04",
        batchId = "batch-zenith-2026",
        chapterId = "ch-calc-03",
        title = "Lecture 04: Definite Integrals via King's Property",
        durationMinutes = 80,
        isCompleted = false,
        watchProgressSeconds = 0
      )
    )
  )

  private val _announcements = MutableStateFlow(
    listOf(
      Announcement(
        id = "ann-01",
        batchId = "batch-zenith-2026",
        title = "New DPP 04 Uploaded",
        message = "Daily Practice Problem sheet for King's Property is now accessible under the Notes tab.",
        date = "2026-11-14",
        isImportant = true
      ),
      Announcement(
        id = "ann-02",
        batchId = "batch-zenith-2026",
        title = "Sunday Mock Test 02 Announcement",
        message = "Test begins at 10:00 AM IST. Timed CBT mode with auto-grading.",
        date = "2026-11-13"
      )
    )
  )

  fun getBatches(): Flow<List<Batch>> = _batches.asStateFlow()

  fun getBatchById(batchId: String): Flow<Batch?> =
    _batches.map { list -> list.find { it.id == batchId } }

  fun getChaptersForBatch(batchId: String): Flow<List<Chapter>> =
    _chapters.map { list -> list.filter { it.batchId == batchId }.sortedBy { it.order } }

  fun getLecturesForChapter(chapterId: String): Flow<List<Lecture>> =
    _lectures.map { list -> list.filter { it.chapterId == chapterId } }

  fun getAnnouncementsForBatch(batchId: String): Flow<List<Announcement>> =
    _announcements.map { list -> list.filter { it.batchId == batchId } }
}
