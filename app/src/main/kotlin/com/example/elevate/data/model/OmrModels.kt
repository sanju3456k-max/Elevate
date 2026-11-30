package com.example.elevate.data.model

enum class BubbleOption(val label: String) {
  A("A"),
  B("B"),
  C("C"),
  D("D");

  companion object {
    fun fromIndex(index: Int): BubbleOption? = entries.getOrNull(index)
  }
}

data class OmrQuestionResult(
  val questionNumber: Int,
  val markedOption: BubbleOption?,
  val correctOption: BubbleOption,
  val isCorrect: Boolean,
  val confidence: Float = 0.96f
)

data class OmrScanSummary(
  val testId: String,
  val testName: String,
  val totalQuestions: Int,
  val attempted: Int,
  val correct: Int,
  val incorrect: Int,
  val unattempted: Int,
  val totalScore: Int,
  val maxScore: Int,
  val percentage: Float,
  val questionResults: List<OmrQuestionResult>
)

object OmrSampleData {
  val defaultAnswerKey: Map<Int, BubbleOption> = mapOf(
    1 to BubbleOption.B,
    2 to BubbleOption.C,
    3 to BubbleOption.A,
    4 to BubbleOption.D,
    5 to BubbleOption.B,
    6 to BubbleOption.A,
    7 to BubbleOption.C,
    8 to BubbleOption.C,
    9 to BubbleOption.B,
    10 to BubbleOption.D,
    11 to BubbleOption.A,
    12 to BubbleOption.B,
    13 to BubbleOption.D,
    14 to BubbleOption.C,
    15 to BubbleOption.A,
    16 to BubbleOption.B,
    17 to BubbleOption.C,
    18 to BubbleOption.A,
    19 to BubbleOption.D,
    20 to BubbleOption.B,
    21 to BubbleOption.C,
    22 to BubbleOption.B,
    23 to BubbleOption.A,
    24 to BubbleOption.D,
    25 to BubbleOption.C,
    26 to BubbleOption.A,
    27 to BubbleOption.B,
    28 to BubbleOption.D,
    29 to BubbleOption.C,
    30 to BubbleOption.B
  )

  fun generateMockScanResult(testId: String = "omr-jee-01"): OmrScanSummary {
    val results = mutableListOf<OmrQuestionResult>()
    var correctCount = 0
    var incorrectCount = 0
    var unattemptedCount = 0

    for (i in 1..30) {
      val correctOpt = defaultAnswerKey[i] ?: BubbleOption.A
      val marked: BubbleOption? = when (i) {
        1, 6, 11, 16, 21, 26 -> correctOpt
        2, 7, 12, 17, 22, 27 -> correctOpt
        3, 8, 13, 18, 23 -> correctOpt
        4, 9, 14, 19 -> correctOpt // correct
        5 -> BubbleOption.C // incorrect
        10 -> BubbleOption.A // incorrect
        15 -> BubbleOption.D // incorrect
        20 -> BubbleOption.B // correct
        24, 25, 29, 30 -> null // unattempted
        28 -> BubbleOption.A // incorrect
        else -> correctOpt
      }

      val isCorrect = marked != null && marked == correctOpt
      if (marked == null) {
        unattemptedCount++
      } else if (isCorrect) {
        correctCount++
      } else {
        incorrectCount++
      }

      results.add(
        OmrQuestionResult(
          questionNumber = i,
          markedOption = marked,
          correctOption = correctOpt,
          isCorrect = isCorrect,
          confidence = if (marked != null) 0.94f + (i % 5) * 0.01f else 0f
        )
      )
    }

    val totalScore = (correctCount * 4) - (incorrectCount * 1)
    val maxScore = 30 * 4
    val percentage = (totalScore.toFloat() / maxScore.toFloat()) * 100f

    return OmrScanSummary(
      testId = testId,
      testName = "JEE Main Math Speed Drill - OMR Test 01",
      totalQuestions = 30,
      attempted = correctCount + incorrectCount,
      correct = correctCount,
      incorrect = incorrectCount,
      unattempted = unattemptedCount,
      totalScore = totalScore,
      maxScore = maxScore,
      percentage = percentage,
      questionResults = results
    )
  }
}
