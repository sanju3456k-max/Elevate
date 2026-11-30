package com.example.elevate

import androidx.navigation3.runtime.NavKey
import kotlinx.serialization.Serializable

@Serializable
data object Main : NavKey

@Serializable
data class BatchDetail(val batchId: String) : NavKey

@Serializable
data class VideoPlayer(val batchId: String, val lectureId: String) : NavKey

@Serializable
data class CbtTest(val testId: String) : NavKey

@Serializable
data class TestSolution(val attemptId: String) : NavKey

@Serializable
data class Leaderboard(val testId: String, val batchId: String? = null) : NavKey

@Serializable
data object TestCreator : NavKey

@Serializable
data object OmrScanner : NavKey

@Serializable
data class OmrAttemptStudio(val testId: String) : NavKey

@Serializable
data object Analytics : NavKey

@Serializable
data object CustomTestBuilder : NavKey

@Serializable
data object NotesStudio : NavKey

@Serializable
data object HtmlNotesStudio : NavKey

@Serializable
data object Notifications : NavKey

@Serializable
data object ThetaAi : NavKey
