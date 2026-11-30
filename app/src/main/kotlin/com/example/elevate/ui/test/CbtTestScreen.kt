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
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.EmojiEvents
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.elevate.data.model.ExamTest
import com.example.elevate.data.model.QuestionAttemptDetail
import com.example.elevate.data.model.TestAttemptResult
import com.example.elevate.data.repository.ElevateRepository
import com.example.elevate.ui.components.bouncingClick
import com.example.elevate.ui.theme.ThemeManager
import com.example.elevate.util.MathTypographyUtil
import kotlinx.coroutines.delay

/**
 * Android TestRunner Screen - 1:1 Parity with Web App `TestRunner.tsx`.
 * Zero shadows, borderless top & bottom floating pill buttons, and Right-Side Question Palette Drawer.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CbtTestScreen(
  testId: String,
  onBack: () -> Unit,
  onFinishTest: () -> Unit = onBack,
  onViewSolution: (String) -> Unit = {},
  onOpenLeaderboard: (String) -> Unit = {},
  modifier: Modifier = Modifier
) {
  val allTests by ElevateRepository.tests.collectAsState()
  val isDarkMode by ThemeManager.isDarkMode.collectAsState()

  val test = remember(testId, allTests) {
    allTests.find { it.id == testId } ?: ElevateRepository.getTest(testId) ?: ExamTest(
      id = testId,
      title = "Mathematics Mock Assessment",
      batchId = "batch_testing_01",
      durationMinutes = 50,
      totalQuestions = 50,
      totalMarks = 200
    )
  }

  val questions = remember(test) {
    if (test.questions.isNotEmpty()) test.questions
    else ElevateRepository.defaultQuestions
  }

  val totalQuestions = questions.size
  var remainingSeconds by remember(test) { mutableIntStateOf(test.durationMinutes * 60) }
  var currentQuestionIndex by remember { mutableIntStateOf(0) }
  var isSubmitted by remember { mutableStateOf(false) }
  var isPaused by remember { mutableStateOf(false) }

  var showExitConfirmDialog by remember { mutableStateOf(false) }
  var showSubmitConfirmDialog by remember { mutableStateOf(false) }
  var showPaletteSheet by remember { mutableStateOf(false) }
  var paletteFilter by remember { mutableStateOf("ALL") }

  val scrollState = rememberScrollState()

  // Student answer state: question index -> selected option index (0..3)
  val studentAnswers = remember { mutableStateMapOf<Int, Int>() }
  // Flagged for review: question index -> isMarked
  val markedForReview = remember { mutableStateMapOf<Int, Boolean>() }

  val currentQuestion = questions.getOrElse(currentQuestionIndex) { questions.first() }

  // 1-second Countdown Timer Hook (freezes when isPaused is true)
  LaunchedEffect(isSubmitted, isPaused) {
    while (!isSubmitted && !isPaused && remainingSeconds > 0) {
      delay(1000)
      remainingSeconds--
    }
    if (remainingSeconds == 0 && !isSubmitted) {
      isSubmitted = true
    }
  }

  // Format Timer String HH:MM:SS
  val hours = remainingSeconds / 3600
  val minutes = (remainingSeconds % 3600) / 60
  val seconds = remainingSeconds % 60
  val timerText = if (hours > 0) {
    String.format("%02d:%02d:%02d", hours, minutes, seconds)
  } else {
    String.format("%02d:%02d", minutes, seconds)
  }
  val isTimerWarning = remainingSeconds < 300 // < 5 mins remaining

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
        // 1. TOP HEADER BAR (1:1 Web App TestRunner.tsx)
        // No heavy shadows, borderless action pills
        // =========================================================
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 10.dp),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically
        ) {
          // Left: Blue Dot Indicator + Test Title (clickable for exit confirm)
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier
              .weight(1f, fill = false)
              .clickable { showExitConfirmDialog = true }
          ) {
            Box(
              modifier = Modifier
                .size(8.dp)
                .background(primaryBlue, CircleShape)
            )
            Text(
              text = test.title,
              style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
              color = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A),
              maxLines = 1,
              overflow = TextOverflow.Ellipsis
            )
          }

          // Right: Action controls group (Timer Pill, Pause, Theme Toggle, Palette)
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
          ) {
            // Stopwatch Pill - Zero Shadow, No Border Ring
            Surface(
              shape = CircleShape,
              color = cardBackground,
              shadowElevation = 0.dp
            ) {
              Row(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
              ) {
                Icon(
                  imageVector = Icons.Default.Schedule,
                  contentDescription = "Timer",
                  tint = if (isTimerWarning) Color(0xFFEF4444) else primaryBlue,
                  modifier = Modifier.size(16.dp)
                )
                Text(
                  text = timerText,
                  style = MaterialTheme.typography.labelMedium.copy(
                    fontWeight = FontWeight.Bold,
                    fontFamily = FontFamily.Monospace
                  ),
                  color = if (isTimerWarning) Color(0xFFEF4444) else (if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A))
                )
              }
            }

            // Pause Circular Button (38dp) - Zero Shadow, No Border Ring
            Surface(
              shape = CircleShape,
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier
                .size(38.dp)
                .bouncingClick { isPaused = true }
            ) {
              Box(contentAlignment = Alignment.Center) {
                Icon(
                  imageVector = Icons.Default.Pause,
                  contentDescription = "Pause Exam",
                  tint = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF475569),
                  modifier = Modifier.size(18.dp)
                )
              }
            }

            // Theme Toggle Circular Button (38dp) - Zero Shadow, No Border Ring
            Surface(
              shape = CircleShape,
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier
                .size(38.dp)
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

            // Question Palette Circular Button (38dp) - Zero Shadow, No Border Ring
            Surface(
              shape = CircleShape,
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier
                .size(38.dp)
                .bouncingClick { showPaletteSheet = true }
            ) {
              Box(contentAlignment = Alignment.Center) {
                Icon(
                  imageVector = Icons.Default.Menu,
                  contentDescription = "Question Palette",
                  tint = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF475569),
                  modifier = Modifier.size(18.dp)
                )
              }
            }
          }
        }

        // =========================================================
        // 2. MAIN QUESTION SCROLLABLE AREA
        // Zero Shadow on Cards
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
            // Main Question Card (24dp rounded corners, Zero Shadow)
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
                  val formattedPrompt = MathTypographyUtil.formatMathText(currentQuestion.promptText)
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
                if (currentQuestion.mathLatex.isNotBlank()) {
                  val formattedMath = MathTypographyUtil.formatMathText(currentQuestion.mathLatex)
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

                // MCQ Options List (20dp rounded corners, Zero Shadow)
                val optionLetters = listOf("A", "B", "C", "D")
                Column(
                  modifier = Modifier.fillMaxWidth(),
                  verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                  currentQuestion.options.forEachIndexed { optIndex, optRaw ->
                    val isSelected = studentAnswers[currentQuestionIndex] == optIndex
                    val formattedOpt = MathTypographyUtil.formatMathText(optRaw)
                    val letter = optionLetters.getOrElse(optIndex) { "${optIndex + 1}" }

                    val optBgColor = if (isSelected) {
                      if (isDarkMode) Color(0xFF004A77).copy(alpha = 0.6f) else Color(0xFFD3E3FD).copy(alpha = 0.8f)
                    } else {
                      if (isDarkMode) Color(0xFF16181F) else Color(0xFFF8FAFC)
                    }

                    // Pre-apply border rings as in WebApp: slate-300 / zinc-700 in idle, primaryBlue when selected
                    val optBorder = BorderStroke(
                      1.dp,
                      if (isSelected) primaryBlue else (if (isDarkMode) Color(0xFF3F3F46) else Color(0xFFCBD5E1))
                    )

                    Surface(
                      shape = RoundedCornerShape(20.dp),
                      color = optBgColor,
                      border = optBorder,
                      shadowElevation = 0.dp,
                      modifier = Modifier
                        .fillMaxWidth()
                        .bouncingClick {
                          // Double tap / re-tap clears selection
                          if (isSelected) {
                            studentAnswers.remove(currentQuestionIndex)
                          } else {
                            studentAnswers[currentQuestionIndex] = optIndex
                          }
                        }
                    ) {
                      Row(
                        modifier = Modifier
                          .fillMaxWidth()
                          .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                      ) {
                        // Letter badge (30dp)
                        Surface(
                          shape = CircleShape,
                          color = if (isSelected) primaryBlue else (if (isDarkMode) Color(0xFF27272A) else Color(0xFFE2E8F0)),
                          shadowElevation = 0.dp,
                          modifier = Modifier.size(30.dp)
                        ) {
                          Box(contentAlignment = Alignment.Center) {
                            Text(
                              text = letter,
                              style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                              color = if (isSelected) primaryBlueText else (if (isDarkMode) Color(0xFFE2E8F0) else Color(0xFF334155))
                            )
                          }
                        }

                        // Option text
                        Text(
                          text = formattedOpt,
                          style = MaterialTheme.typography.bodyMedium.copy(
                            fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal
                          ),
                          color = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A),
                          modifier = Modifier.weight(1f)
                        )

                        // Checkmark if selected
                        if (isSelected) {
                          Icon(
                            imageVector = Icons.Default.Check,
                            contentDescription = "Selected",
                            tint = primaryBlue,
                            modifier = Modifier.size(18.dp)
                          )
                        }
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
        // 3. FIXED FLOATING BOTTOM BAR (1:1 Web App TestRunner.tsx)
        // Zero Shadows, Without Border Rings, Pure Flat Floating Pills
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
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically
          ) {
            // Prev Button: width = 130.dp, height = 42.dp, shape = CircleShape, NO SHADOW, NO BORDER RING
            val hasPrev = currentQuestionIndex > 0
            Surface(
              shape = CircleShape,
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier
                .width(130.dp)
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
                  contentDescription = "Previous Question",
                  tint = if (hasPrev) (if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A)) else Color(0xFF94A3B8),
                  modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.width(6.dp))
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
                  contentDescription = "Mark for Review",
                  tint = if (isMarked) Color.White else (if (isDarkMode) Color(0xFF94A3B8) else Color(0xFF64748B)),
                  modifier = Modifier.size(20.dp)
                )
              }
            }

            // Next / Submit Button: width = 130.dp, height = 42.dp, shape = CircleShape, color = #0B57D0, NO SHADOW, NO BORDER RING
            val isLast = currentQuestionIndex == totalQuestions - 1
            Surface(
              shape = CircleShape,
              color = primaryBlue,
              shadowElevation = 0.dp,
              modifier = Modifier
                .width(130.dp)
                .height(42.dp)
                .bouncingClick {
                  if (!isLast) {
                    currentQuestionIndex++
                  } else {
                    showSubmitConfirmDialog = true
                  }
                }
            ) {
              Row(
                modifier = Modifier.fillMaxSize(),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically
              ) {
                Text(
                  text = if (isLast) "Submit" else "Next",
                  style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                  color = primaryBlueText
                )
                Spacer(modifier = Modifier.width(6.dp))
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
      // 4. PAUSE OVERLAY SHIELD (1:1 Web App TestRunner.tsx)
      // Zero Shadow Flat Shield
      // =========================================================
      if (isPaused) {
        Surface(
          modifier = Modifier.fillMaxSize(),
          color = Color.Black.copy(alpha = 0.75f)
        ) {
          Box(
            modifier = Modifier.fillMaxSize(),
            contentAlignment = Alignment.Center
          ) {
            Surface(
              shape = RoundedCornerShape(24.dp),
              color = cardBackground,
              shadowElevation = 0.dp,
              modifier = Modifier
                .fillMaxWidth(0.85f)
                .padding(24.dp)
            ) {
              Column(
                modifier = Modifier.padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp)
              ) {
                Surface(
                  shape = CircleShape,
                  color = Color(0xFFFEF3C7),
                  shadowElevation = 0.dp,
                  modifier = Modifier.size(60.dp)
                ) {
                  Box(contentAlignment = Alignment.Center) {
                    Icon(
                      imageVector = Icons.Default.Pause,
                      contentDescription = null,
                      tint = Color(0xFFD97706),
                      modifier = Modifier.size(32.dp)
                    )
                  }
                }

                Text(
                  text = "Exam Paused",
                  style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Black),
                  color = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A)
                )

                Text(
                  text = "The countdown timer is safely frozen. Take a quick breath and click resume whenever you are ready.",
                  style = MaterialTheme.typography.bodyMedium,
                  color = if (isDarkMode) Color(0xFF94A3B8) else Color(0xFF64748B),
                  textAlign = TextAlign.Center
                )

                Surface(
                  shape = CircleShape,
                  color = primaryBlue,
                  shadowElevation = 0.dp,
                  modifier = Modifier
                    .fillMaxWidth()
                    .height(44.dp)
                    .clickable { isPaused = false }
                ) {
                  Row(
                    modifier = Modifier.fillMaxSize(),
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically
                  ) {
                    Icon(
                      imageVector = Icons.Default.PlayArrow,
                      contentDescription = null,
                      tint = primaryBlueText,
                      modifier = Modifier.size(20.dp)
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                      text = "Resume Exam",
                      style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold),
                      color = primaryBlueText
                    )
                  }
                }
              }
            }
          }
        }
      }

      // =========================================================
      // 5. RIGHT-SIDE QUESTION PALETTE DRAWER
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
              .clickable(enabled = false) {} // Prevent click-through to backdrop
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
                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                  ) {
                    Text(
                      text = "Question Palette",
                      style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                      color = if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A)
                    )
                    val progressPct = if (totalQuestions > 0) ((studentAnswers.size.toFloat() / totalQuestions) * 100).toInt() else 0
                    Surface(
                      shape = CircleShape,
                      color = if (isDarkMode) Color(0xFF004A77) else Color(0xFFD3E3FD),
                      shadowElevation = 0.dp
                    ) {
                      Text(
                        text = "$progressPct%",
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace),
                        color = primaryBlue,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                      )
                    }
                  }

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
                        contentDescription = "Close Panel",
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
                      text = "${studentAnswers.size} Done",
                      style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                      color = primaryBlue
                    )
                    Text("•", color = Color.Gray, fontSize = 10.sp)
                    Text(
                      text = "${totalQuestions - studentAnswers.size} Left",
                      style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                      color = Color(0xFFEF4444)
                    )
                    if (markedForReview.isNotEmpty()) {
                      Text("•", color = Color.Gray, fontSize = 10.sp)
                      Text(
                        text = "${markedForReview.size} Marked",
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                        color = Color(0xFFF97316)
                      )
                    }
                  }

                  Text(
                    text = "${studentAnswers.size}/$totalQuestions",
                    style = MaterialTheme.typography.labelSmall.copy(
                      fontWeight = FontWeight.Bold,
                      fontFamily = FontFamily.Monospace
                    ),
                    color = primaryBlue
                  )
                }

                // Filter Pills (2x2 Grid matching web app)
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                  Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PaletteFilterPill(
                      label = "All ($totalQuestions)",
                      isSelected = paletteFilter == "ALL",
                      isDarkMode = isDarkMode,
                      primaryBlue = primaryBlue,
                      primaryBlueText = primaryBlueText,
                      modifier = Modifier.weight(1f),
                      onClick = { paletteFilter = "ALL" }
                    )
                    PaletteFilterPill(
                      label = "Attempted (${studentAnswers.size})",
                      isSelected = paletteFilter == "ATTEMPTED",
                      isDarkMode = isDarkMode,
                      primaryBlue = primaryBlue,
                      primaryBlueText = primaryBlueText,
                      modifier = Modifier.weight(1f),
                      onClick = { paletteFilter = "ATTEMPTED" }
                    )
                  }
                  Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    PaletteFilterPill(
                      label = "Left (${totalQuestions - studentAnswers.size})",
                      isSelected = paletteFilter == "UNATTEMPTED",
                      isDarkMode = isDarkMode,
                      primaryBlue = primaryBlue,
                      primaryBlueText = primaryBlueText,
                      modifier = Modifier.weight(1f),
                      onClick = { paletteFilter = "UNATTEMPTED" }
                    )
                    PaletteFilterPill(
                      label = "Marked (${markedForReview.size})",
                      isSelected = paletteFilter == "MARKED",
                      isDarkMode = isDarkMode,
                      primaryBlue = primaryBlue,
                      primaryBlueText = primaryBlueText,
                      modifier = Modifier.weight(1f),
                      onClick = { paletteFilter = "MARKED" }
                    )
                  }
                }

                HorizontalDivider(color = if (isDarkMode) Color(0xFF2B2D31) else Color(0xFFE2E8F0))

                // 5-Column Question Grid
                val filteredIndices = remember(paletteFilter, studentAnswers, markedForReview) {
                  (0 until totalQuestions).filter { idx ->
                    when (paletteFilter) {
                      "ATTEMPTED" -> studentAnswers.containsKey(idx)
                      "UNATTEMPTED" -> !studentAnswers.containsKey(idx)
                      "MARKED" -> markedForReview[idx] == true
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
                    val isAnswered = studentAnswers.containsKey(qIdx)
                    val isMarked = markedForReview[qIdx] == true

                    val cellColor = when {
                      isMarked -> Color(0xFFF97316)
                      isAnswered -> Color(0xFF10B981)
                      qIdx < currentQuestionIndex -> Color(0xFFEF4444)
                      else -> if (isDarkMode) Color(0xFF282A30) else Color(0xFFF0F4F9)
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
                          color = if (isAnswered || isMarked || qIdx < currentQuestionIndex) Color.White else (if (isDarkMode) Color(0xFFF8FAFC) else Color(0xFF0F172A))
                        )
                      }
                    }
                  }
                }
              }

              // Bottom Submit Assessment CTA inside Drawer
              Surface(
                shape = CircleShape,
                color = primaryBlue,
                shadowElevation = 0.dp,
                modifier = Modifier
                  .fillMaxWidth()
                  .height(44.dp)
                  .bouncingClick {
                    showPaletteSheet = false
                    showSubmitConfirmDialog = true
                  }
              ) {
                Box(contentAlignment = Alignment.Center) {
                  Text(
                    text = "Submit Assessment (${studentAnswers.size}/$totalQuestions)",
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

  // =========================================================
  // 6. EXIT EXAM CONFIRMATION DIALOG
  // =========================================================
  if (showExitConfirmDialog) {
    AlertDialog(
      onDismissRequest = { showExitConfirmDialog = false },
      title = { Text("Exit Assessment?", fontWeight = FontWeight.Bold) },
      text = { Text("Your answers will be saved in your session, but the assessment will be paused. Do you want to exit?") },
      confirmButton = {
        Button(
          onClick = {
            showExitConfirmDialog = false
            onBack()
          },
          colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error)
        ) {
          Text("Exit Exam")
        }
      },
      dismissButton = {
        TextButton(onClick = { showExitConfirmDialog = false }) {
          Text("Resume")
        }
      }
    )
  }

  // =========================================================
  // 7. SUBMIT CONFIRMATION SUMMARY DIALOG
  // =========================================================
  if (showSubmitConfirmDialog) {
    val attemptedCount = studentAnswers.size
    val unattemptedCount = totalQuestions - attemptedCount
    val markedCount = markedForReview.size

    AlertDialog(
      onDismissRequest = { showSubmitConfirmDialog = false },
      title = { Text("Submit Exam Assessment?", fontWeight = FontWeight.Bold) },
      text = {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
          Text("Are you sure you want to finalize and submit this exam?")
          HorizontalDivider(modifier = Modifier.padding(vertical = 4.dp))
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
          ) {
            Text("Total Questions:", color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text("$totalQuestions", fontWeight = FontWeight.Bold)
          }
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
          ) {
            Text("Attempted:", color = Color(0xFF16A34A))
            Text("$attemptedCount", fontWeight = FontWeight.Bold, color = Color(0xFF16A34A))
          }
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
          ) {
            Text("Marked for Review:", color = Color(0xFFF97316))
            Text("$markedCount", fontWeight = FontWeight.Bold, color = Color(0xFFF97316))
          }
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
          ) {
            Text("Unattempted:", color = Color(0xFFDC2626))
            Text("$unattemptedCount", fontWeight = FontWeight.Bold, color = Color(0xFFDC2626))
          }
        }
      },
      confirmButton = {
        Button(
          onClick = {
            showSubmitConfirmDialog = false
            isSubmitted = true
          },
          colors = ButtonDefaults.buttonColors(containerColor = primaryBlue)
        ) {
          Text("Yes, Submit Now", color = primaryBlueText)
        }
      },
      dismissButton = {
        OutlinedButton(onClick = { showSubmitConfirmDialog = false }) {
          Text("Keep Testing")
        }
      }
    )
  }

  // =========================================================
  // 8. ASSESSMENT SUBMITTED & GRADING RESULTS
  // =========================================================
  if (isSubmitted) {
    val totalQ = questions.size
    var correctCount = 0
    var incorrectCount = 0
    var skippedCount = 0
    var totalScore = 0

    val details = questions.mapIndexed { index, q ->
      val selected = studentAnswers[index]
      val isCorrect = selected != null && selected == q.correctOptionIndex
      val marks = when {
        selected == null -> {
          skippedCount++
          0
        }
        isCorrect -> {
          correctCount++
          q.positiveMarks
        }
        else -> {
          incorrectCount++
          -q.negativeMarks
        }
      }
      totalScore += marks

      QuestionAttemptDetail(
        questionId = q.id,
        questionNumber = index + 1,
        promptText = q.promptText,
        mathLatex = q.mathLatex,
        options = q.options,
        selectedOptionIndex = selected,
        correctOptionIndex = q.correctOptionIndex,
        isCorrect = isCorrect,
        marksObtained = marks,
        explanationLatex = if (q.explanationLatex.isNotBlank()) q.explanationLatex else "Detailed step-by-step mathematical solution.",
        shortcutTip = q.shortcutTip
      )
    }

    val maxScore = questions.sumOf { it.positiveMarks }.coerceAtLeast(1)
    val percentage = if (maxScore > 0) ((totalScore.toFloat() / maxScore.toFloat()) * 100f).coerceIn(0f, 100f) else 0f
    val attemptResult = remember {
      val res = TestAttemptResult(
        id = "attempt-${System.currentTimeMillis()}",
        testId = testId,
        testTitle = test.title,
        score = totalScore,
        maxScore = maxScore,
        percentage = percentage,
        totalQuestions = totalQ,
        correctCount = correctCount,
        incorrectCount = incorrectCount,
        skippedCount = skippedCount,
        timeSpentSeconds = (test.durationMinutes * 60 - remainingSeconds).coerceAtLeast(10),
        questionDetails = details
      )
      ElevateRepository.saveAttempt(res)
      res
    }

    AlertDialog(
      onDismissRequest = {},
      icon = {
        Icon(Icons.Default.CheckCircle, contentDescription = null, tint = Color(0xFF10B981), modifier = Modifier.size(52.dp))
      },
      title = {
        Text("Assessment Submitted!", textAlign = TextAlign.Center, fontWeight = FontWeight.Bold)
      },
      text = {
        Column(
          modifier = Modifier.fillMaxWidth(),
          verticalArrangement = Arrangement.spacedBy(8.dp),
          horizontalAlignment = Alignment.CenterHorizontally
        ) {
          Text(
            text = "Score: ${attemptResult.score} / ${attemptResult.maxScore} (${String.format("%.1f", attemptResult.percentage)}%)",
            fontWeight = FontWeight.Bold,
            style = MaterialTheme.typography.titleMedium,
            color = primaryBlue
          )
          Text(
            text = "Correct: ${attemptResult.correctCount} • Incorrect: ${attemptResult.incorrectCount} • Skipped: ${attemptResult.skippedCount}",
            style = MaterialTheme.typography.bodyMedium
          )
          Text(
            text = "Your attempt has been saved to Cloud Firestore. Detailed step-by-step solutions and analysis are ready.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
          )
        }
      },
      confirmButton = {
        Button(
          onClick = { onViewSolution(attemptResult.id) },
          modifier = Modifier.fillMaxWidth(),
          colors = ButtonDefaults.buttonColors(containerColor = primaryBlue)
        ) {
          Text("View Detailed Solutions & Analysis", color = primaryBlueText)
        }
      },
      dismissButton = {
        OutlinedButton(
          onClick = onFinishTest,
          modifier = Modifier.fillMaxWidth()
        ) {
          Text("Return to Dashboard")
        }
      }
    )
  }
}

@Composable
private fun PaletteFilterPill(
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
