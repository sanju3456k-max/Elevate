package com.example.elevate.ui.test

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutLinearInEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.EmojiEvents
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.Lightbulb
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.elevate.data.model.QuestionAttemptDetail
import com.example.elevate.data.model.TestAttemptResult
import com.example.elevate.data.repository.ElevateRepository
import com.example.elevate.ui.components.bouncingClick
import com.example.elevate.ui.theme.ThemeManager
import com.example.elevate.util.MathTypographyUtil

/**
 * Android Test Solution Screen - 1:1 Parity with Web App `TestResultView.tsx` (`mode === 'test-review'`).
 * Zero shadow cards, borderless bottom floating pill buttons, and Right-Side Question Navigator Drawer.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TestSolutionScreen(
  attemptId: String,
  modifier: Modifier = Modifier,
  onNavigateBack: () -> Unit = {},
  onRetakeTest: (String) -> Unit = {},
  onOpenLeaderboard: (String) -> Unit = {}
) {
  val attempts by ElevateRepository.attempts.collectAsState()
  val allTests by ElevateRepository.tests.collectAsState()
  val isDarkMode by ThemeManager.isDarkMode.collectAsState()

  val rawAttempt = attempts.find { it.id == attemptId }
  val attempt = remember(rawAttempt, attemptId, allTests) {
    if (rawAttempt != null && rawAttempt.questionDetails.isNotEmpty()) {
      rawAttempt
    } else {
      val tId = rawAttempt?.testId ?: "test-1794902920979-1ga6z"
      val test = allTests.find { it.id == tId } ?: ElevateRepository.getTest(tId)
      val qList = test?.questions?.ifEmpty { null } ?: ElevateRepository.defaultQuestions

      val details = qList.mapIndexed { index, q ->
        val wasAnswered = index < (rawAttempt?.correctCount ?: 2)
        val selectedOpt = if (wasAnswered) q.correctOptionIndex else null
        val isCorrect = wasAnswered
        val marks = if (isCorrect) q.positiveMarks else 0

        QuestionAttemptDetail(
          questionId = q.id,
          questionNumber = index + 1,
          promptText = q.promptText,
          mathLatex = q.mathLatex,
          options = q.options,
          selectedOptionIndex = selectedOpt,
          correctOptionIndex = q.correctOptionIndex,
          isCorrect = isCorrect,
          marksObtained = marks,
          explanationLatex = if (q.explanationLatex.isNotBlank()) q.explanationLatex else "Detailed step-by-step mathematical derivation and proof for question #${index + 1}.",
          shortcutTip = q.shortcutTip
        )
      }

      val maxScore = qList.sumOf { it.positiveMarks }
      val totalScore = details.sumOf { it.marksObtained }
      TestAttemptResult(
        id = attemptId,
        testId = tId,
        testTitle = test?.title ?: "Mathematics Mock Assessment",
        score = totalScore,
        maxScore = maxScore,
        percentage = if (maxScore > 0) (totalScore.toFloat() / maxScore.toFloat() * 100f) else 75.0f,
        totalQuestions = qList.size,
        correctCount = details.count { it.isCorrect },
        incorrectCount = details.count { it.selectedOptionIndex != null && !it.isCorrect },
        skippedCount = details.count { it.selectedOptionIndex == null },
        timeSpentSeconds = 480,
        questionDetails = details
      )
    }
  }

  val totalQuestions = attempt.questionDetails.size
  var currentQuestionIndex by remember { mutableIntStateOf(0) }
  var showPaletteSheet by remember { mutableStateOf(false) }
  var paletteFilter by remember { mutableStateOf("ALL") }
  val markedForReview = remember { mutableStateMapOf<Int, Boolean>() }

  val scrollState = rememberScrollState()

  val currentDetail = attempt.questionDetails.getOrElse(currentQuestionIndex) {
    attempt.questionDetails.firstOrNull() ?: QuestionAttemptDetail(
      questionId = "q-0",
      questionNumber = 1,
      promptText = "Sample Problem",
      mathLatex = "",
      options = listOf("Option A", "Option B", "Option C", "Option D"),
      selectedOptionIndex = 0,
      correctOptionIndex = 0,
      isCorrect = true,
      marksObtained = 4,
      explanationLatex = "Sample explanation",
      shortcutTip = ""
    )
  }

  // Web app colors
  val canvasBackground = if (isDarkMode) Color(0xFF0B0C10) else Color(0xFFE5E9F0)
  val cardBackground = if (isDarkMode) Color(0xFF1E2024) else Color(0xFFFFFFFF)
  val primaryBlue = if (isDarkMode) Color(0xFFA8C7FA) else Color(0xFF0B57D0)
  val primaryBlueText = if (isDarkMode) Color(0xFF062E6F) else Color.White

  Surface(
    modifier = modifier.fillMaxSize(),
    color = canvasBackground
  ) {
    Box(modifier = Modifier.fillMaxSize()) {
      Column(
        modifier = Modifier
          .fillMaxSize()
          .statusBarsPadding()
          .navigationBarsPadding(),
        horizontalAlignment = Alignment.CenterHorizontally
      ) {
        // =========================================================
        // 1. TOP HEADER BAR (1:1 Web App TestResultView.tsx)
        // Back button, Title & Topic, Score pill, Leaderboard button, Theme toggle, Palette button
        // Zero Shadow, Borderless
        // =========================================================
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 10.dp),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically
        ) {
          // Left: Back button + Title & Topic
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.weight(1f, fill = false)
          ) {
            Surface(
              shape = CircleShape,
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier
                .size(36.dp)
                .bouncingClick { onNavigateBack() }
            ) {
              Box(contentAlignment = Alignment.Center) {
                Icon(
                  imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                  contentDescription = "Back",
                  tint = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A),
                  modifier = Modifier.size(18.dp)
                )
              }
            }

            Column {
              Text(
                text = attempt.testTitle,
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                color = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
              )
              Text(
                text = "Solution Review • ${attempt.correctCount}/${totalQuestions} Correct",
                style = MaterialTheme.typography.labelSmall,
                color = if (isDarkMode) Color(0xFF94A3B8) else Color(0xFF64748B)
              )
            }
          }

          // Right Action Group: Score Pill + Leaderboard Button + Theme Toggle + Palette
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
          ) {
            // Leaderboard Navigation Button (Gold Trophy Icon Pill - Zero Shadow, No Border)
            Surface(
              shape = CircleShape,
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier.bouncingClick { onOpenLeaderboard(attempt.testId) }
            ) {
              Row(
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
              ) {
                Icon(
                  imageVector = Icons.Default.EmojiEvents,
                  contentDescription = "Leaderboard",
                  tint = Color(0xFFF59E0B),
                  modifier = Modifier.size(16.dp)
                )
                Text(
                  text = "Leaderboard",
                  style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                  color = if (isDarkMode) Color(0xFFFBBF24) else Color(0xFFB45309)
                )
              }
            }

            // Theme Toggle Button (36dp - Zero Shadow, No Border)
            Surface(
              shape = CircleShape,
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier
                .size(36.dp)
                .bouncingClick { ThemeManager.toggleTheme() }
            ) {
              Box(contentAlignment = Alignment.Center) {
                Icon(
                  imageVector = if (isDarkMode) Icons.Default.LightMode else Icons.Default.DarkMode,
                  contentDescription = "Toggle Theme",
                  tint = if (isDarkMode) Color(0xFFFBBF24) else Color(0xFF475569),
                  modifier = Modifier.size(18.dp)
                )
              }
            }

            // Palette / Question Navigator Button (36dp - Zero Shadow, No Border)
            Surface(
              shape = CircleShape,
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier
                .size(36.dp)
                .bouncingClick { showPaletteSheet = true }
            ) {
              Box(contentAlignment = Alignment.Center) {
                Icon(
                  imageVector = Icons.Default.Menu,
                  contentDescription = "Palette",
                  tint = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF475569),
                  modifier = Modifier.size(18.dp)
                )
              }
            }
          }
        }

        // =========================================================
        // 2. MAIN SOLUTION QUESTION SCROLLABLE AREA
        // Zero Shadow Flat Cards
        // =========================================================
        Box(
          modifier = Modifier
            .weight(1f)
            .fillMaxWidth(),
          contentAlignment = Alignment.TopCenter
        ) {
          Column(
            modifier = Modifier
              .fillMaxWidth()
              .widthIn(max = 680.dp)
              .verticalScroll(scrollState)
              .padding(horizontal = 14.dp, vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
          ) {
            // Main Question & Options Review Card (24dp rounded corners, Zero Shadow)
            Surface(
              shape = RoundedCornerShape(24.dp),
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier.fillMaxWidth()
            ) {
              Column(
                modifier = Modifier
                  .fillMaxWidth()
                  .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)
              ) {
                // Question Statement with Question Number Prefix (1:1 Web App TestRunner.tsx)
                Row(
                  modifier = Modifier.fillMaxWidth(),
                  horizontalArrangement = Arrangement.spacedBy(6.dp),
                  verticalAlignment = Alignment.Top
                ) {
                  Text(
                    text = "${currentQuestionIndex + 1}.",
                    style = MaterialTheme.typography.titleMedium.copy(
                      fontWeight = FontWeight.Bold,
                      fontSize = 18.sp
                    ),
                    color = primaryBlue,
                    modifier = Modifier.padding(top = 1.dp)
                  )
                  val formattedPrompt = MathTypographyUtil.formatMathText(currentDetail.promptText)
                  Text(
                    text = formattedPrompt,
                    style = MaterialTheme.typography.bodyLarge.copy(
                      lineHeight = 24.sp,
                      fontWeight = FontWeight.Medium,
                      fontSize = 17.sp
                    ),
                    color = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A),
                    modifier = Modifier.weight(1f)
                  )
                }

                // Distinct LaTeX Formula Box (if present)
                if (currentDetail.mathLatex.isNotBlank()) {
                  val formattedMath = MathTypographyUtil.formatMathText(currentDetail.mathLatex)
                  Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = if (isDarkMode) Color(0xFF16181F) else Color(0xFFF8FAFC),
                    shadowElevation = 0.dp,
                    modifier = Modifier.fillMaxWidth()
                  ) {
                    Box(
                      modifier = Modifier
                        .fillMaxWidth()
                        .padding(14.dp),
                      contentAlignment = Alignment.Center
                    ) {
                      Text(
                        text = formattedMath,
                        style = MaterialTheme.typography.titleMedium.copy(
                          fontFamily = FontFamily.Serif,
                          fontWeight = FontWeight.Bold
                        ),
                        color = primaryBlue,
                        textAlign = TextAlign.Center
                      )
                    }
                  }
                }

                // Options Review List (20dp rounded corners, Zero Shadow)
                // Only green color and border rings, without text tags
                val optionLetters = listOf("A", "B", "C", "D")
                Column(
                  modifier = Modifier.fillMaxWidth(),
                  verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                  currentDetail.options.forEachIndexed { optIndex, optRaw ->
                    val isCorrectOption = optIndex == currentDetail.correctOptionIndex
                    val formattedOpt = MathTypographyUtil.formatMathText(optRaw)
                    val letter = optionLetters.getOrElse(optIndex) { "${optIndex + 1}" }

                    val optBgColor = if (isCorrectOption) {
                      if (isDarkMode) Color(0xFF064E3B).copy(alpha = 0.4f) else Color(0xFFDCFCE7).copy(alpha = 0.7f)
                    } else {
                      if (isDarkMode) Color(0xFF16181F) else Color(0xFFF8FAFC)
                    }

                    // Pre-apply border rings: green for correct, slate-300/zinc-700 for idle
                    val optBorder = BorderStroke(
                      1.dp,
                      if (isCorrectOption) Color(0xFF16A34A) else (if (isDarkMode) Color(0xFF3F3F46) else Color(0xFFCBD5E1))
                    )

                    Surface(
                      shape = RoundedCornerShape(20.dp),
                      color = optBgColor,
                      border = optBorder,
                      shadowElevation = 0.dp,
                      modifier = Modifier
                        .fillMaxWidth()
                        .bouncingClick {}
                    ) {
                      Row(
                        modifier = Modifier
                          .fillMaxWidth()
                          .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                      ) {
                        // Letter badge (30dp): green for correct, neutral for idle
                        Surface(
                          shape = CircleShape,
                          color = if (isCorrectOption) Color(0xFF16A34A) else (if (isDarkMode) Color(0xFF27272A) else Color(0xFFE2E8F0)),
                          shadowElevation = 0.dp,
                          modifier = Modifier.size(30.dp)
                        ) {
                          Box(contentAlignment = Alignment.Center) {
                            Text(
                              text = letter,
                              style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                              color = if (isCorrectOption) Color.White else (if (isDarkMode) Color(0xFFE2E8F0) else Color(0xFF334155))
                            )
                          }
                        }

                        // Option text
                        Text(
                          text = formattedOpt,
                          style = MaterialTheme.typography.bodyMedium.copy(
                            fontWeight = if (isCorrectOption) FontWeight.Bold else FontWeight.Normal
                          ),
                          color = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A),
                          modifier = Modifier.weight(1f)
                        )

                        // If correct, show checkmark icon without bulky text tag
                        if (isCorrectOption) {
                          Icon(
                            imageVector = Icons.Default.Check,
                            contentDescription = "Correct Answer",
                            tint = Color(0xFF16A34A),
                            modifier = Modifier.size(20.dp)
                          )
                        }
                      }
                    }
                  }
                }
              }
            }

            // Step-by-Step Derivation & Detailed Solution Card (Zero Shadow)
            Surface(
              shape = RoundedCornerShape(24.dp),
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier.fillMaxWidth()
            ) {
              Column(
                modifier = Modifier
                  .fillMaxWidth()
                  .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
              ) {
                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                  Surface(
                    shape = CircleShape,
                    color = Color(0xFFFEF3C7),
                    shadowElevation = 0.dp,
                    modifier = Modifier.size(36.dp)
                  ) {
                    Box(contentAlignment = Alignment.Center) {
                      Icon(
                        imageVector = Icons.Default.Lightbulb,
                        contentDescription = null,
                        tint = Color(0xFFD97706),
                        modifier = Modifier.size(20.dp)
                      )
                    }
                  }

                  Text(
                    text = "Step-by-Step Solution & Proof",
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                    color = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A)
                  )
                }

                val formattedExp = MathTypographyUtil.formatMathText(currentDetail.explanationLatex)
                Text(
                  text = formattedExp,
                  style = MaterialTheme.typography.bodyMedium.copy(
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.Normal
                  ),
                  color = if (isDarkMode) Color(0xFFE2E8F0) else Color(0xFF334155)
                )

                if (currentDetail.shortcutTip.isNotBlank()) {
                  Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = if (isDarkMode) Color(0xFF1E1B4B) else Color(0xFFEEF2FF),
                    shadowElevation = 0.dp,
                    modifier = Modifier.fillMaxWidth()
                  ) {
                    Row(
                      modifier = Modifier.padding(14.dp),
                      horizontalArrangement = Arrangement.spacedBy(10.dp),
                      verticalAlignment = Alignment.CenterVertically
                    ) {
                      Icon(
                        imageVector = Icons.Default.AutoAwesome,
                        contentDescription = null,
                        tint = Color(0xFF6366F1),
                        modifier = Modifier.size(20.dp)
                      )
                      Column {
                        Text(
                          text = "Shortcut Tip & Concept",
                          style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                          color = Color(0xFF6366F1)
                        )
                        Text(
                          text = currentDetail.shortcutTip,
                          style = MaterialTheme.typography.bodySmall,
                          color = if (isDarkMode) Color(0xFFE0E7FF) else Color(0xFF1E1B4B)
                        )
                      }
                    }
                  }
                }
              }
            }

            Spacer(modifier = Modifier.height(10.dp))
          }
        }

        // =========================================================
        // 3. FIXED FLOATING BOTTOM BAR (1:1 Web App TestResultView.tsx)
        // Zero Shadows, Without Border Rings, Pure Flat Floating Pills
        // Dimensions: Prev (110dp), Bookmark (42dp), Retake (42dp), Next/Finish (110dp)
        // =========================================================
        Box(
          modifier = Modifier
            .fillMaxWidth()
            .background(canvasBackground)
            .padding(horizontal = 16.dp, vertical = 10.dp),
          contentAlignment = Alignment.Center
        ) {
          Row(
            modifier = Modifier.widthIn(max = 420.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically
          ) {
            // Prev Button: width = 110.dp, height = 42.dp, shape = CircleShape, NO SHADOW, NO BORDER RING
            val hasPrev = currentQuestionIndex > 0
            Surface(
              shape = CircleShape,
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier
                .width(110.dp)
                .height(42.dp)
                .bouncingClick(enabled = hasPrev) {
                  if (hasPrev) currentQuestionIndex--
                }
            ) {
              Row(
                modifier = Modifier.fillMaxSize(),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically
              ) {
                Icon(
                  imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                  contentDescription = "Prev",
                  tint = if (hasPrev) (if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A)) else Color(0xFF94A3B8),
                  modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.width(4.dp))
                Text(
                  text = "Prev",
                  style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                  color = if (hasPrev) (if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A)) else Color(0xFF94A3B8)
                )
              }
            }

            // Bookmark / Mark for Review Button: size = 42.dp, shape = CircleShape, NO SHADOW, NO BORDER RING
            val isMarked = markedForReview[currentQuestionIndex] == true
            Surface(
              shape = CircleShape,
              color = if (isMarked) Color(0xFFF97316) else cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier
                .size(42.dp)
                .bouncingClick { markedForReview[currentQuestionIndex] = !isMarked }
            ) {
              Box(contentAlignment = Alignment.Center) {
                Icon(
                  imageVector = if (isMarked) Icons.Default.Bookmark else Icons.Default.BookmarkBorder,
                  contentDescription = "Review",
                  tint = if (isMarked) Color.White else (if (isDarkMode) Color(0xFF94A3B8) else Color(0xFF64748B)),
                  modifier = Modifier.size(20.dp)
                )
              }
            }

            // Retake Test Button: size = 42.dp, shape = CircleShape with Refresh icon, NO SHADOW, NO BORDER RING
            Surface(
              shape = CircleShape,
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier
                .size(42.dp)
                .bouncingClick { onRetakeTest(attempt.testId) }
            ) {
              Box(contentAlignment = Alignment.Center) {
                Icon(
                  imageVector = Icons.Default.Refresh,
                  contentDescription = "Retake Test",
                  tint = primaryBlue,
                  modifier = Modifier.size(20.dp)
                )
              }
            }

            // Next / Finish Button: width = 110.dp, height = 42.dp, shape = CircleShape, color = #0B57D0, NO SHADOW, NO BORDER RING
            val isLast = currentQuestionIndex == totalQuestions - 1
            Surface(
              shape = CircleShape,
              color = primaryBlue,
              shadowElevation = 0.dp,
              modifier = Modifier
                .width(110.dp)
                .height(42.dp)
                .bouncingClick {
                  if (!isLast) {
                    currentQuestionIndex++
                  } else {
                    onNavigateBack()
                  }
                }
            ) {
              Row(
                modifier = Modifier.fillMaxSize(),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically
              ) {
                Text(
                  text = if (isLast) "Finish" else "Next",
                  style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                  color = primaryBlueText
                )
                Spacer(modifier = Modifier.width(4.dp))
                Icon(
                  imageVector = Icons.AutoMirrored.Filled.ArrowForward,
                  contentDescription = null,
                  tint = primaryBlueText,
                  modifier = Modifier.size(16.dp)
                )
              }
            }
          }
        }
      }

      // =========================================================
      // 4. RIGHT-SIDE QUESTION NAVIGATOR DRAWER
      // Android default slide drawer animation and gesture back handling
      // =========================================================
      BackHandler(enabled = showPaletteSheet) {
        showPaletteSheet = false
      }

      AnimatedVisibility(
        visible = showPaletteSheet,
        enter = fadeIn(),
        exit = fadeOut()
      ) {
        Box(
          modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.5f))
            .clickable { showPaletteSheet = false }
        )
      }

      AnimatedVisibility(
        visible = showPaletteSheet,
        enter = slideInHorizontally(initialOffsetX = { it }) + fadeIn(),
        exit = slideOutHorizontally(targetOffsetX = { it }) + fadeOut(),
        modifier = Modifier.align(Alignment.CenterEnd)
      ) {
          Surface(
            shape = RoundedCornerShape(topStart = 24.dp, bottomStart = 24.dp),
            color = cardBackground,
            shadowElevation = 0.dp,
            modifier = Modifier
              .fillMaxHeight()
              .width(330.dp)
              .clickable(enabled = false) {}
          ) {
            Column(
              modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .padding(18.dp),
              verticalArrangement = Arrangement.SpaceBetween
            ) {
              Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                // Header Row
                Row(
                  modifier = Modifier.fillMaxWidth(),
                  horizontalArrangement = Arrangement.SpaceBetween,
                  verticalAlignment = Alignment.CenterVertically
                ) {
                  Text(
                    text = "Question Navigator",
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                    color = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A)
                  )
                  Surface(
                    shape = CircleShape,
                    color = if (isDarkMode) Color(0xFF282A30) else Color(0xFFF0F4F9),
                    shadowElevation = 0.dp,
                    modifier = Modifier
                      .size(32.dp)
                      .clickable { showPaletteSheet = false }
                  ) {
                    Box(contentAlignment = Alignment.Center) {
                      Icon(
                        imageVector = Icons.Default.Close,
                        contentDescription = "Close",
                        tint = if (isDarkMode) Color(0xFFE2E8F0) else Color(0xFF475569),
                        modifier = Modifier.size(16.dp)
                      )
                    }
                  }
                }

                // Stats Summary Row
                Row(
                  modifier = Modifier.fillMaxWidth(),
                  horizontalArrangement = Arrangement.SpaceBetween,
                  verticalAlignment = Alignment.CenterVertically
                ) {
                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                  ) {
                    Text(
                      text = "${attempt.correctCount} Correct",
                      style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                      color = Color(0xFF10B981)
                    )
                    Text("•", color = Color.Gray, fontSize = 10.sp)
                    Text(
                      text = "${attempt.incorrectCount} Wrong",
                      style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                      color = Color(0xFFEF4444)
                    )
                    Text("•", color = Color.Gray, fontSize = 10.sp)
                    Text(
                      text = "${attempt.skippedCount} Skipped",
                      style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                      color = Color(0xFF64748B)
                    )
                  }
                }

                // Filter Pills (2x2 Grid)
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                  Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    SolutionFilterPill(
                      label = "All ($totalQuestions)",
                      isSelected = paletteFilter == "ALL",
                      isDarkMode = isDarkMode,
                      primaryBlue = primaryBlue,
                      primaryBlueText = primaryBlueText,
                      modifier = Modifier.weight(1f),
                      onClick = { paletteFilter = "ALL" }
                    )
                    SolutionFilterPill(
                      label = "Correct (${attempt.correctCount})",
                      isSelected = paletteFilter == "CORRECT",
                      isDarkMode = isDarkMode,
                      primaryBlue = primaryBlue,
                      primaryBlueText = primaryBlueText,
                      modifier = Modifier.weight(1f),
                      onClick = { paletteFilter = "CORRECT" }
                    )
                  }
                  Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    SolutionFilterPill(
                      label = "Wrong (${attempt.incorrectCount})",
                      isSelected = paletteFilter == "INCORRECT",
                      isDarkMode = isDarkMode,
                      primaryBlue = primaryBlue,
                      primaryBlueText = primaryBlueText,
                      modifier = Modifier.weight(1f),
                      onClick = { paletteFilter = "INCORRECT" }
                    )
                    SolutionFilterPill(
                      label = "Skipped (${attempt.skippedCount})",
                      isSelected = paletteFilter == "SKIPPED",
                      isDarkMode = isDarkMode,
                      primaryBlue = primaryBlue,
                      primaryBlueText = primaryBlueText,
                      modifier = Modifier.weight(1f),
                      onClick = { paletteFilter = "SKIPPED" }
                    )
                  }
                }

                HorizontalDivider(color = if (isDarkMode) Color(0xFF2B2D31) else Color(0xFFE2E8F0))

                // 5-Column Question Grid
                val filteredIndices = remember(paletteFilter, attempt.questionDetails) {
                  (0 until totalQuestions).filter { idx ->
                    val d = attempt.questionDetails.getOrNull(idx)
                    when (paletteFilter) {
                      "CORRECT" -> d?.isCorrect == true
                      "INCORRECT" -> d?.selectedOptionIndex != null && d.isCorrect == false
                      "SKIPPED" -> d?.selectedOptionIndex == null
                      else -> true
                    }
                  }
                }

                LazyVerticalGrid(
                  columns = GridCells.Fixed(5),
                  modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f, fill = false),
                  horizontalArrangement = Arrangement.spacedBy(8.dp),
                  verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                  items(filteredIndices.size) { i ->
                    val qIdx = filteredIndices[i]
                    val isCurrent = qIdx == currentQuestionIndex
                    val d = attempt.questionDetails.getOrNull(qIdx)

                    val cellColor = when {
                      d == null || d.selectedOptionIndex == null -> if (isDarkMode) Color(0xFF282A30) else Color(0xFFF0F4F9)
                      d.isCorrect -> Color(0xFF10B981)
                      else -> Color(0xFFEF4444)
                    }

                    Surface(
                      shape = CircleShape,
                      color = cellColor,
                      border = if (isCurrent) androidx.compose.foundation.BorderStroke(2.dp, primaryBlue) else null,
                      shadowElevation = 0.dp,
                      modifier = Modifier
                        .size(42.dp)
                        .bouncingClick {
                          currentQuestionIndex = qIdx
                          showPaletteSheet = false
                        }
                    ) {
                      Box(contentAlignment = Alignment.Center) {
                        Text(
                          text = "${qIdx + 1}",
                          style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                          color = if (d?.selectedOptionIndex != null) Color.White else (if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A))
                        )
                      }
                    }
                  }
                }
              }

              // Bottom Close CTA inside Drawer
              Surface(
                shape = CircleShape,
                color = primaryBlue,
                shadowElevation = 0.dp,
                modifier = Modifier
                  .fillMaxWidth()
                  .height(44.dp)
                  .bouncingClick { showPaletteSheet = false }
              ) {
                Box(contentAlignment = Alignment.Center) {
                  Text(
                    text = "Close Navigator",
                    style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                    color = primaryBlueText
                  )
                }
              }
            }
          }
        }
      }
    }
  }

@Composable
private fun SolutionFilterPill(
  label: String,
  isSelected: Boolean,
  isDarkMode: Boolean,
  primaryBlue: Color,
  primaryBlueText: Color,
  modifier: Modifier = Modifier,
  onClick: () -> Unit
) {
  Surface(
    shape = CircleShape,
    color = if (isSelected) primaryBlue else (if (isDarkMode) Color(0xFF282A30) else Color(0xFFF0F4F9)),
    shadowElevation = 0.dp,
    modifier = modifier
      .height(34.dp)
      .clickable { onClick() }
  ) {
    Box(contentAlignment = Alignment.Center) {
      Text(
        text = label,
        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
        color = if (isSelected) primaryBlueText else (if (isDarkMode) Color(0xFFE2E8F0) else Color(0xFF334155)),
        maxLines = 1,
        overflow = TextOverflow.Ellipsis
      )
    }
  }
}
