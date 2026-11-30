package com.example.elevate.data.model

import kotlinx.serialization.Serializable

@Serializable
enum class QuestionType {
  SINGLE_CHOICE,
  MULTI_CHOICE,
  NUMERICAL,
  MATRIX_MATCH
}

@Serializable
enum class QuestionStatus {
  NOT_VISITED,
  UNANSWERED,
  ANSWERED,
  MARKED_FOR_REVIEW,
  ANSWERED_AND_MARKED
}

@Serializable
data class MathQuestion(
  val id: String,
  val questionNumber: Int,
  val section: String,
  val type: QuestionType,
  val promptText: String,
  val mathLatex: String,
  val options: List<String> = emptyList(),
  val correctOptionIndex: Int = 0,
  val positiveMarks: Int = 4,
  val negativeMarks: Int = 1,
  val explanationLatex: String = "",
  val shortcutTip: String = ""
)

@Serializable
data class StudentResponse(
  val selectedOptions: Set<Int> = emptySet(),
  val numericalInput: String = "",
  val isMarkedForReview: Boolean = false,
  val status: QuestionStatus = QuestionStatus.NOT_VISITED,
  val timeSpentSeconds: Int = 0
)

@Serializable
data class ExamTest(
  val id: String,
  val title: String,
  val batchId: String,
  val durationMinutes: Int = 180,
  val totalQuestions: Int = 30,
  val totalMarks: Int = 120,
  val questions: List<MathQuestion> = emptyList()
)

@Serializable
data class QuestionAttemptDetail(
  val questionId: String,
  val questionNumber: Int,
  val promptText: String,
  val mathLatex: String,
  val options: List<String>,
  val selectedOptionIndex: Int?,
  val correctOptionIndex: Int,
  val isCorrect: Boolean,
  val marksObtained: Int,
  val explanationLatex: String,
  val shortcutTip: String
)

@Serializable
data class TestAttemptResult(
  val id: String,
  val testId: String,
  val testTitle: String,
  val score: Int,
  val maxScore: Int,
  val percentage: Float,
  val totalQuestions: Int,
  val correctCount: Int,
  val incorrectCount: Int,
  val skippedCount: Int,
  val timeSpentSeconds: Int,
  val completedAt: Long = System.currentTimeMillis(),
  val questionDetails: List<QuestionAttemptDetail> = emptyList()
)

@Serializable
data class LeaderboardEntryModel(
  val rank: Int,
  val userName: String,
  val score: Int,
  val maxScore: Int,
  val accuracyPercentage: Float,
  val timeSpentSeconds: Int,
  val isCurrentUser: Boolean = false
)
