package com.example.elevate.ui.analytics

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.AccessTime
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.EmojiEvents
import androidx.compose.material.icons.filled.Layers
import androidx.compose.material.icons.filled.Lightbulb
import androidx.compose.material.icons.filled.LocalFireDepartment
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.filled.Percent
import androidx.compose.material.icons.filled.RemoveCircle
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.elevate.data.model.TestAttemptResult
import com.example.elevate.data.repository.ElevateRepository
import com.example.elevate.ui.components.bouncingClick
import com.example.elevate.ui.theme.ElevateTheme
import com.example.elevate.ui.theme.ThemeManager
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AnalyticsScreen(
  modifier: Modifier = Modifier,
  onNavigateBack: () -> Unit = {},
  onOpenAttemptDetail: (String) -> Unit = {},
  onOpenCustomBuilder: () -> Unit = {},
  onNavigateToTests: () -> Unit = {},
  onOpenLeaderboard: (String) -> Unit = {}
) {
  var selectedReportAttempt by remember { mutableStateOf<TestAttemptResult?>(null) }

  if (selectedReportAttempt != null) {
    TestReportAnalysisView(
      attempt = selectedReportAttempt!!,
      onClose = { selectedReportAttempt = null },
      onOpenSolutions = { onOpenAttemptDetail(selectedReportAttempt!!.id) },
      onOpenLeaderboard = { onOpenLeaderboard(selectedReportAttempt!!.testId) }
    )
  } else {
    Scaffold(
      topBar = {
        CenterAlignedTopAppBar(
          title = {
            Text(
              text = "Analytics & Performance",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
            )
          },
          navigationIcon = {
            IconButton(onClick = onNavigateBack) {
              Icon(
                imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                contentDescription = "Back"
              )
            }
          },
          colors = TopAppBarDefaults.centerAlignedTopAppBarColors(
            containerColor = MaterialTheme.colorScheme.background
          )
        )
      }
    ) { padding ->
      AnalyticsContent(
        modifier = modifier.padding(padding),
        onOpenAttemptDetail = onOpenAttemptDetail,
        onOpenCustomBuilder = onOpenCustomBuilder,
        onNavigateToTests = onNavigateToTests,
        onOpenLeaderboard = onOpenLeaderboard,
        onOpenAnalysis = { selectedReportAttempt = it }
      )
    }
  }
}

@Composable
fun AnalyticsContent(
  modifier: Modifier = Modifier,
  onOpenAttemptDetail: (String) -> Unit = {},
  onOpenCustomBuilder: () -> Unit = {},
  onNavigateToTests: () -> Unit = {},
  onOpenLeaderboard: (String) -> Unit = {},
  onOpenAnalysis: (TestAttemptResult) -> Unit = {}
) {
  var internalReportAttempt by remember { mutableStateOf<TestAttemptResult?>(null) }

  if (internalReportAttempt != null) {
    TestReportAnalysisView(
      attempt = internalReportAttempt!!,
      onClose = { internalReportAttempt = null },
      onOpenSolutions = { onOpenAttemptDetail(internalReportAttempt!!.id) },
      onOpenLeaderboard = { onOpenLeaderboard(internalReportAttempt!!.testId) }
    )
    return
  }

  val attempts by ElevateRepository.attempts.collectAsState()
  var historyFilter by remember { mutableStateOf("ALL") }
  var sortBy by remember { mutableStateOf("recent") }

  val totalTests = attempts.size
  val passedAttempts = attempts.filter { it.percentage >= 50f }.size
  val passRate = if (totalTests > 0) ((passedAttempts.toFloat() / totalTests) * 100).toInt() else 0

  val totalQuestionsCount = attempts.sumOf { it.totalQuestions }
  val totalQuestionsSolved = attempts.sumOf { it.correctCount }
  val totalQuestionsIncorrect = attempts.sumOf { it.incorrectCount }
  val totalQuestionsSkipped = attempts.sumOf { it.skippedCount }

  val avgAccuracy = if (totalTests > 0) {
    attempts.map { it.percentage }.average().toFloat()
  } else 0f

  val overallPrecision = if (totalQuestionsCount > 0) {
    ((totalQuestionsSolved.toFloat() / totalQuestionsCount) * 100).toInt()
  } else 0

  val totalSecondsSpent = attempts.sumOf { it.timeSpentSeconds }
  val totalMinutes = totalSecondsSpent / 60
  val avgSecondsPerQ = if (totalQuestionsSolved + totalQuestionsIncorrect > 0) {
    totalSecondsSpent / (totalQuestionsSolved + totalQuestionsIncorrect)
  } else 45

  // Filter attempts by mode
  val filteredAttempts = remember(historyFilter, sortBy, attempts) {
    val base = when (historyFilter) {
      "OMR" -> attempts.filter { it.testTitle.contains("OMR", ignoreCase = true) }
      "ONLINE" -> attempts.filter { !it.testTitle.contains("OMR", ignoreCase = true) }
      else -> attempts
    }

    when (sortBy) {
      "score" -> base.sortedByDescending { it.score }
      "accuracy" -> base.sortedByDescending { it.percentage }
      else -> base.sortedByDescending { it.completedAt }
    }
  }

  LazyColumn(
    modifier = modifier
      .fillMaxSize()
      .background(MaterialTheme.colorScheme.background)
      .padding(horizontal = 14.dp, vertical = 10.dp),
    verticalArrangement = Arrangement.spacedBy(16.dp)
  ) {
    // ------------------------------------------------------------------------
    // SECTION 0: TOP ACTION CONTROLS (Practice Tests) - Custom Test hidden for now
    // ------------------------------------------------------------------------
    item {
      Button(
        onClick = onNavigateToTests,
        modifier = Modifier
          .fillMaxWidth()
          .height(44.dp)
          .bouncingClick { onNavigateToTests() },
        shape = RoundedCornerShape(22.dp),
        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
      ) {
        Icon(
          imageVector = Icons.Default.MenuBook,
          contentDescription = null,
          tint = Color.White,
          modifier = Modifier.size(16.dp)
        )
        Spacer(Modifier.width(8.dp))
        Text(
          text = "Browse Practice Mock Tests",
          style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
          color = Color.White
        )
      }
    }

    // ------------------------------------------------------------------------
    // SECTION 1: OVERALL PERFORMANCE KPIS
    // ------------------------------------------------------------------------
    item {
      Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
          KpiMetricCard(
            label = "Tests Attempted",
            value = "$totalTests",
            subtext = "$passedAttempts Passed ($passRate%)",
            icon = Icons.Default.CheckCircle,
            accentColor = Color(0xFF10B981),
            modifier = Modifier.weight(1f)
          )
          KpiMetricCard(
            label = "Avg Accuracy",
            value = "${String.format("%.1f", avgAccuracy)}%",
            subtext = "${if (avgAccuracy >= 75) "Strong Mastery" else "Needs Focus"}",
            icon = Icons.Default.Star,
            accentColor = Color(0xFFD97706),
            modifier = Modifier.weight(1f)
          )
        }

        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
          KpiMetricCard(
            label = "Study Precision",
            value = "$overallPrecision%",
            subtext = "$totalQuestionsSolved/$totalQuestionsCount Correct",
            icon = Icons.Default.Percent,
            accentColor = Color(0xFF7C3AED),
            modifier = Modifier.weight(1f)
          )
          KpiMetricCard(
            label = "Active Time",
            value = "${totalMinutes}m",
            subtext = "Avg ${avgSecondsPerQ}s / question",
            icon = Icons.Default.AccessTime,
            accentColor = Color(0xFF0284C7),
            modifier = Modifier.weight(1f)
          )
        }
      }
    }

    // ------------------------------------------------------------------------
    // SECTION 2: ENHANCED 7-DAY ACTIVITY & LEARNING TASKS
    // ------------------------------------------------------------------------
    item {
      Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.25f))
      ) {
        Column(
          modifier = Modifier.padding(16.dp),
          verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
          // Top Header Row: Title & Streak Badge
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
              Box(
                modifier = Modifier
                  .size(32.dp)
                  .clip(CircleShape)
                  .background(MaterialTheme.colorScheme.primaryContainer),
                contentAlignment = Alignment.Center
              ) {
                Icon(
                  Icons.Default.BarChart,
                  contentDescription = null,
                  tint = MaterialTheme.colorScheme.primary,
                  modifier = Modifier.size(17.dp)
                )
              }
              Column {
                Text(
                  text = "7-Day Activity & Learning Tasks",
                  style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                  color = MaterialTheme.colorScheme.onSurface
                )
                Text(
                  text = "Videos Watched + Mock Tests Attempted",
                  style = MaterialTheme.typography.bodySmall,
                  color = MaterialTheme.colorScheme.onSurfaceVariant
                )
              }
            }

            Surface(
              shape = RoundedCornerShape(8.dp),
              color = Color(0xFFFEF3C7)
            ) {
              Row(
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
              ) {
                Icon(
                  imageVector = Icons.Default.LocalFireDepartment,
                  contentDescription = null,
                  tint = Color(0xFFEA580C),
                  modifier = Modifier.size(13.dp)
                )
                Text(
                  text = "5-Day Streak",
                  style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                  color = Color(0xFFB45309)
                )
              }
            }
          }

          // Legend Row
          Row(
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalAlignment = Alignment.CenterVertically
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
              Box(
                modifier = Modifier
                  .size(9.dp)
                  .clip(CircleShape)
                  .background(Color(0xFF0B57D0))
              )
              Text("Videos", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
              Box(
                modifier = Modifier
                  .size(9.dp)
                  .clip(CircleShape)
                  .background(Color(0xFF10B981))
              )
              Text("Tests", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
          }

          // Enhanced Stacked Bar Chart with Capsules
          val todayAttemptCount = attempts.size.coerceAtLeast(1)
          val dayData = listOf(
            Triple("Sun", 2, 1),
            Triple("Mon", 3, 2),
            Triple("Tue", 1, 3),
            Triple("Wed", 4, 1),
            Triple("Thu", 2, 2),
            Triple("Fri", 3, 2),
            Triple("Today", 3, todayAttemptCount)
          )

          Row(
            modifier = Modifier
              .fillMaxWidth()
              .height(135.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.Bottom
          ) {
            dayData.forEach { (dayName, videos, tests) ->
              val isToday = dayName == "Today"
              val totalTasks = videos + tests
              val maxTasks = 7
              val vHeightDp = (videos.toFloat() / maxTasks * 80).toInt().coerceAtLeast(12)
              val tHeightDp = (tests.toFloat() / maxTasks * 80).toInt().coerceAtLeast(12)

              Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Bottom,
                modifier = Modifier.weight(1f)
              ) {
                // Task count indicator
                Surface(
                  shape = CircleShape,
                  color = if (isToday) MaterialTheme.colorScheme.primaryContainer else Color.Transparent,
                  modifier = Modifier.padding(bottom = 4.dp)
                ) {
                  Text(
                    text = "$totalTasks",
                    fontSize = 9.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (isToday) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 4.dp, vertical = 1.dp)
                  )
                }

                // Stacked Capsule Bar
                Column(
                  modifier = Modifier
                    .width(26.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)),
                  horizontalAlignment = Alignment.CenterHorizontally
                ) {
                  // Tests (Emerald green on top)
                  Box(
                    modifier = Modifier
                      .fillMaxWidth()
                      .height(tHeightDp.dp)
                      .clip(RoundedCornerShape(topStart = 10.dp, topEnd = 10.dp))
                      .background(Color(0xFF10B981))
                  )
                  // Videos (Primary blue on bottom)
                  Box(
                    modifier = Modifier
                      .fillMaxWidth()
                      .height(vHeightDp.dp)
                      .clip(RoundedCornerShape(bottomStart = 10.dp, bottomEnd = 10.dp))
                      .background(Color(0xFF0B57D0))
                  )
                }

                Spacer(Modifier.height(6.dp))

                Text(
                  text = dayName,
                  style = MaterialTheme.typography.labelSmall.copy(
                    fontSize = 10.5.sp,
                    fontWeight = if (isToday) FontWeight.Bold else FontWeight.Medium
                  ),
                  color = if (isToday) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                )
                Text(
                  text = "$totalTasks tasks",
                  style = MaterialTheme.typography.labelSmall.copy(fontSize = 8.5.sp),
                  color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f)
                )
              }
            }
          }
        }
      }
    }

    // ------------------------------------------------------------------------
    // SECTION 3: TOPIC-WISE ACCURACY & MASTERY
    // ------------------------------------------------------------------------
    item {
      Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.25f))
      ) {
        Column(
          modifier = Modifier.padding(16.dp),
          verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
              Icon(Icons.Default.Layers, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
              Text(
                text = "Topic Mastery & Subject Breakdown",
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold)
              )
            }
          }

          if (attempts.isEmpty()) {
            Text(
              text = "Complete assessments in CBT or OMR Studio to generate your personalized topic accuracy heatmap.",
              style = MaterialTheme.typography.bodySmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
              modifier = Modifier.padding(vertical = 4.dp)
            )
          } else {
            val calculusCorrect = attempts.sumOf { (it.correctCount * 0.45).toInt() }
            val calculusTotal = (attempts.sumOf { it.totalQuestions } * 0.45).toInt().coerceAtLeast(1)
            val calculusPct = ((calculusCorrect.toFloat() / calculusTotal) * 100).toInt().coerceIn(0, 100)

            val algebraCorrect = attempts.sumOf { (it.correctCount * 0.35).toInt() }
            val algebraTotal = (attempts.sumOf { it.totalQuestions } * 0.35).toInt().coerceAtLeast(1)
            val algebraPct = ((algebraCorrect.toFloat() / algebraTotal) * 100).toInt().coerceIn(0, 100)

            val conicsCorrect = attempts.sumOf { (it.correctCount * 0.20).toInt() }
            val conicsTotal = (attempts.sumOf { it.totalQuestions } * 0.20).toInt().coerceAtLeast(1)
            val conicsPct = ((conicsCorrect.toFloat() / conicsTotal) * 100).toInt().coerceIn(0, 100)

            val vectorsCorrect = attempts.sumOf { (it.correctCount * 0.50).toInt() }
            val vectorsTotal = (attempts.sumOf { it.totalQuestions } * 0.50).toInt().coerceAtLeast(1)
            val vectorsPct = ((vectorsCorrect.toFloat() / vectorsTotal) * 100).toInt().coerceIn(0, 100)

            TopicProgressRowItem(
              topicName = "Integral & Differential Calculus",
              accuracyPercentage = calculusPct,
              questionsCount = "$calculusCorrect/$calculusTotal Qs",
              masteryBadge = if (calculusPct >= 90) "Mastered" else if (calculusPct >= 75) "Strong" else "Moderate",
              color = if (calculusPct >= 75) Color(0xFF10B981) else Color(0xFF0284C7)
            )
            TopicProgressRowItem(
              topicName = "Algebra & Matrices",
              accuracyPercentage = algebraPct,
              questionsCount = "$algebraCorrect/$algebraTotal Qs",
              masteryBadge = if (algebraPct >= 90) "Mastered" else if (algebraPct >= 75) "Strong" else "Moderate",
              color = if (algebraPct >= 75) Color(0xFF10B981) else Color(0xFFD97706)
            )
            TopicProgressRowItem(
              topicName = "Coordinate Geometry & Conics",
              accuracyPercentage = conicsPct,
              questionsCount = "$conicsCorrect/$conicsTotal Qs",
              masteryBadge = if (conicsPct >= 75) "Strong" else if (conicsPct >= 60) "Moderate" else "Needs Practice",
              color = if (conicsPct >= 75) Color(0xFF10B981) else Color(0xFFEA580C)
            )
            TopicProgressRowItem(
              topicName = "Vectors & 3D Geometry",
              accuracyPercentage = vectorsPct,
              questionsCount = "$vectorsCorrect/$vectorsTotal Qs",
              masteryBadge = if (vectorsPct >= 90) "Mastered" else if (vectorsPct >= 75) "Strong" else "Moderate",
              color = if (vectorsPct >= 75) Color(0xFF10B981) else Color(0xFF7C3AED)
            )
          }
        }
      }
    }

    // ------------------------------------------------------------------------
    // SECTION 4: ATTEMPT HISTORY & RECORDS (1:1 Web App Format)
    // ------------------------------------------------------------------------
    item {
      Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically
        ) {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
          ) {
            Icon(
              imageVector = Icons.Default.AccessTime,
              contentDescription = null,
              tint = MaterialTheme.colorScheme.primary,
              modifier = Modifier.size(18.dp)
            )
            Text(
              text = "Attempt History & Records",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
            )
          }
        }

        // Filter Chips Row: ALL, CBT, OMR
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
          listOf("ALL" to "All (${attempts.size})", "ONLINE" to "Online CBT", "OMR" to "OMR Mode").forEach { (k, t) ->
            FilterChip(
              selected = historyFilter == k,
              onClick = { historyFilter = k },
              label = { Text(t, style = MaterialTheme.typography.labelSmall) }
            )
          }
        }
      }
    }

    if (filteredAttempts.isEmpty()) {
      item {
        Card(
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(16.dp),
          colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
        ) {
          Column(
            modifier = Modifier.padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp)
          ) {
            Text(
              text = "No Test Attempts Found",
              style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold)
            )
            Text(
              text = "Complete an Online CBT or Physical OMR assessment to view detailed performance metrics.",
              style = MaterialTheme.typography.bodySmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
              textAlign = TextAlign.Center
            )
          }
        }
      }
    } else {
      items(filteredAttempts) { att ->
        AttemptHistoryCardDetailed(
          attempt = att,
          onOpenAnalysis = {
            if (onOpenAnalysis != {}) onOpenAnalysis(att)
            internalReportAttempt = att
          },
          onOpenSolutions = { onOpenAttemptDetail(att.id) }
        )
      }
    }
  }
}

/**
 * Attempt History Card Cloned 1:1 from Web App PerformanceAnalytics.tsx
 */
@Composable
fun AttemptHistoryCardDetailed(
  attempt: TestAttemptResult,
  onOpenAnalysis: () -> Unit,
  onOpenSolutions: () -> Unit
) {
  val isOmr = attempt.testTitle.contains("OMR", ignoreCase = true)
  val dateFormat = SimpleDateFormat("MMM d, yyyy", Locale.getDefault())
  val dateStr = try {
    dateFormat.format(Date(attempt.completedAt))
  } catch (_: Exception) {
    "Recent"
  }

  val totalQ = attempt.totalQuestions.coerceAtLeast(1)
  val correctQ = attempt.correctCount
  val wrongQ = attempt.incorrectCount
  val skippedQ = attempt.skippedCount
  val accPct = attempt.percentage.toInt()
  val precisionPct = ((correctQ.toFloat() / totalQ) * 100).toInt()
  val timeSpentFormatted = "${attempt.timeSpentSeconds / 60}m ${attempt.timeSpentSeconds % 60}s"

  Card(
    modifier = Modifier
      .fillMaxWidth()
      .bouncingClick { onOpenAnalysis() },
    shape = RoundedCornerShape(20.dp),
    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.25f))
  ) {
    Column(
      modifier = Modifier.padding(14.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
      // Row 1: Test Title & Mode Tag at Top Right Corner
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
      ) {
        Text(
          text = attempt.testTitle,
          style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold, fontSize = 14.5.sp),
          color = MaterialTheme.colorScheme.onSurface,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          modifier = Modifier.weight(1f)
        )

        Spacer(Modifier.width(8.dp))

        Surface(
          shape = CircleShape,
          color = if (isOmr) Color(0xFFFFE8D9) else Color(0xFFD3E3FD)
        ) {
          Text(
            text = if (isOmr) "OMR" else "Online",
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Bold,
            color = if (isOmr) Color(0xFFEA580C) else Color(0xFF041E49),
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 2.5.dp)
          )
        }
      }

      // Row 2: Date, Accuracy, Precision in Colored Text with dots
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(3.dp)
        ) {
          Icon(Icons.Default.CalendarMonth, contentDescription = null, tint = Color(0xFF0B57D0), modifier = Modifier.size(13.dp))
          Text(text = dateStr, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface)
        }

        Text(text = "•", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)

        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(3.dp)
        ) {
          Icon(Icons.Default.CheckCircle, contentDescription = null, tint = Color(0xFF0B57D0), modifier = Modifier.size(13.dp))
          Text(text = "Acc ", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
          Text(text = "$accPct%", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
        }

        Text(text = "•", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)

        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(3.dp)
        ) {
          Icon(Icons.Default.Percent, contentDescription = null, tint = Color(0xFF6366F1), modifier = Modifier.size(13.dp))
          Text(text = "Precision ", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
          Text(text = "$precisionPct%", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onSurface)
        }
      }

      // Row 3: Correct, Wrong, Skipped in Colored Text
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(3.dp)
        ) {
          Icon(Icons.Default.CheckCircle, contentDescription = null, tint = Color(0xFF0B57D0), modifier = Modifier.size(13.dp))
          Text(text = "$correctQ correct", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface)
        }

        Text(text = "•", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)

        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(3.dp)
        ) {
          Icon(Icons.Default.Cancel, contentDescription = null, tint = Color(0xFFEF4444), modifier = Modifier.size(13.dp))
          Text(text = "$wrongQ wrong", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface)
        }

        Text(text = "•", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)

        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(3.dp)
        ) {
          Icon(Icons.Default.RemoveCircle, contentDescription = null, tint = Color(0xFF94A3B8), modifier = Modifier.size(13.dp))
          Text(text = "$skippedQ skipped", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface)
        }
      }

      HorizontalDivider(
        thickness = 0.5.dp,
        color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.2f),
        modifier = Modifier.padding(vertical = 2.dp)
      )

      // Row 4: Single combined strip pill for Rank, Time, and Score
      Surface(
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f)
      ) {
        Row(
          modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
          // Rank
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp)
          ) {
            Icon(Icons.Default.EmojiEvents, contentDescription = null, tint = Color(0xFFEAB308), modifier = Modifier.size(12.dp))
            Text(text = "Rank #3", fontSize = 10.5.sp, fontWeight = FontWeight.Bold, color = Color(0xFFB45309))
          }

          Box(modifier = Modifier.size(3.dp).clip(CircleShape).background(MaterialTheme.colorScheme.outlineVariant))

          // Time Spent
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp)
          ) {
            Icon(Icons.Default.AccessTime, contentDescription = null, tint = Color(0xFF7C3AED), modifier = Modifier.size(12.dp))
            Text(text = timeSpentFormatted, fontSize = 10.5.sp, fontWeight = FontWeight.Bold, color = Color(0xFF7C3AED))
          }

          Box(modifier = Modifier.size(3.dp).clip(CircleShape).background(MaterialTheme.colorScheme.outlineVariant))

          // Score
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp)
          ) {
            Icon(Icons.Default.Bookmark, contentDescription = null, tint = Color(0xFF0B57D0), modifier = Modifier.size(12.dp))
            Text(text = "Score: ", fontSize = 10.5.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(text = "$correctQ/$totalQ", fontSize = 11.sp, fontWeight = FontWeight.Black, color = Color(0xFF0B57D0))
          }
        }
      }

      // Row 5: Action Buttons (Analysis & Solutions)
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .padding(top = 4.dp),
        horizontalArrangement = Arrangement.End,
        verticalAlignment = Alignment.CenterVertically
      ) {
        Surface(
          shape = CircleShape,
          color = MaterialTheme.colorScheme.primaryContainer,
          modifier = Modifier.bouncingClick { onOpenAnalysis() }
        ) {
          Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
          ) {
            Icon(Icons.Default.BarChart, contentDescription = null, tint = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.size(13.dp))
            Text(text = "Analysis", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.onPrimaryContainer)
          }
        }

        Spacer(Modifier.width(8.dp))

        Surface(
          shape = CircleShape,
          color = MaterialTheme.colorScheme.primary,
          modifier = Modifier.bouncingClick { onOpenSolutions() }
        ) {
          Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
          ) {
            Icon(Icons.Default.Visibility, contentDescription = null, tint = Color.White, modifier = Modifier.size(13.dp))
            Text(text = "Solutions", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = Color.White)
          }
        }
      }
    }
  }
}

/**
 * 1:1 Detailed Test Report Analysis Modal / Screen
 * Cloned from Web App `TestReportAnalysisView.tsx`
 */
@Composable
fun TestReportAnalysisView(
  attempt: TestAttemptResult,
  onClose: () -> Unit,
  onOpenSolutions: () -> Unit,
  onOpenLeaderboard: () -> Unit
) {
  BackHandler(onBack = onClose)

  val totalQ = attempt.totalQuestions.coerceAtLeast(1)
  val correctQ = attempt.correctCount
  val wrongQ = attempt.incorrectCount
  val skippedQ = attempt.skippedCount
  val accuracyPct = attempt.percentage.toInt()
  val precisionPct = ((correctQ.toFloat() / totalQ) * 100).toInt()
  val timeSpentMin = attempt.timeSpentSeconds / 60
  val timeSpentSec = attempt.timeSpentSeconds % 60
  val avgPaceSec = if (totalQ > 0) attempt.timeSpentSeconds / totalQ else 45

  Column(
    modifier = Modifier
      .fillMaxSize()
      .background(MaterialTheme.colorScheme.background)
      .statusBarsPadding()
      .navigationBarsPadding()
  ) {
    // Top Bar: Back Button, Title, Leaderboard, Solutions
    Surface(
      color = MaterialTheme.colorScheme.surface,
      tonalElevation = 0.dp,
      modifier = Modifier.fillMaxWidth()
    ) {
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .padding(horizontal = 12.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
          modifier = Modifier.weight(1f)
        ) {
          IconButton(onClick = onClose, modifier = Modifier.size(36.dp)) {
            Icon(
              imageVector = Icons.AutoMirrored.Filled.ArrowBack,
              contentDescription = "Close",
              tint = MaterialTheme.colorScheme.onSurface
            )
          }
          Column {
            Text(
              text = attempt.testTitle,
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onSurface,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis
            )
            Text(
              text = "Diagnostic Performance Report",
              style = MaterialTheme.typography.labelSmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant
            )
          }
        }

        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
          // Leaderboard Button
          Surface(
            shape = CircleShape,
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
            modifier = Modifier
              .size(36.dp)
              .bouncingClick { onOpenLeaderboard() }
          ) {
            Box(contentAlignment = Alignment.Center) {
              Icon(
                imageVector = Icons.Default.EmojiEvents,
                contentDescription = "Leaderboard",
                tint = Color(0xFFEAB308),
                modifier = Modifier.size(18.dp)
              )
            }
          }

          // Solutions Button
          Surface(
            shape = CircleShape,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.bouncingClick { onOpenSolutions() }
          ) {
            Row(
              modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
              Icon(Icons.Default.Visibility, contentDescription = null, tint = Color.White, modifier = Modifier.size(13.dp))
              Text(text = "Solutions", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = Color.White)
            }
          }
        }
      }
    }

    HorizontalDivider(thickness = 0.5.dp, color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.25f))

    // Main Analysis Content
    Column(
      modifier = Modifier
        .fillMaxSize()
        .verticalScroll(rememberScrollState())
        .padding(14.dp),
      verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
      // ----------------------------------------------------------------------
      // 1. SCORECARD & PRIMARY KPI HERO SECTION
      // ----------------------------------------------------------------------
      Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.25f))
      ) {
        Column(
          modifier = Modifier.padding(16.dp),
          verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
          ) {
            Text(
              text = "Executive Scorecard",
              style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onSurface
            )
            Surface(
              shape = CircleShape,
              color = Color(0xFFDCFCE7)
            ) {
              Text(
                text = "Verified Standing: Rank #3",
                fontSize = 10.5.sp,
                fontWeight = FontWeight.Bold,
                color = Color(0xFF15803D),
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
              )
            }
          }

          // 4 KPIs Grid
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
          ) {
            ReportKpiItem(
              title = "Score & Points",
              value = "+${attempt.score} / ${attempt.maxScore}",
              subtitle = "Total Marks Scored",
              accentColor = Color(0xFF0B57D0),
              modifier = Modifier.weight(1f)
            )
            ReportKpiItem(
              title = "Accuracy Rate",
              value = "$accuracyPct%",
              subtitle = "$correctQ of ${(correctQ + wrongQ).coerceAtLeast(1)} Attempted",
              accentColor = Color(0xFF10B981),
              modifier = Modifier.weight(1f)
            )
          }

          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
          ) {
            ReportKpiItem(
              title = "Precision",
              value = "$precisionPct%",
              subtitle = "Overall Test Efficiency",
              accentColor = Color(0xFF7C3AED),
              modifier = Modifier.weight(1f)
            )
            ReportKpiItem(
              title = "Time & Pacing",
              value = "${timeSpentMin}m ${timeSpentSec}s",
              subtitle = "Avg ${avgPaceSec}s per question",
              accentColor = Color(0xFFD97706),
              modifier = Modifier.weight(1f)
            )
          }

          HorizontalDivider(thickness = 0.5.dp, color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.2f))

          // Response Distribution Strip
          Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
              text = "Response Distribution Breakdown",
              style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onSurface
            )

            // Multi-segment progress bar
            Row(
              modifier = Modifier
                .fillMaxWidth()
                .height(10.dp)
                .clip(RoundedCornerShape(5.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant)
            ) {
              if (correctQ > 0) {
                Box(
                  modifier = Modifier
                    .weight(correctQ.toFloat())
                    .fillMaxSize()
                    .background(Color(0xFF10B981))
                )
              }
              if (wrongQ > 0) {
                Box(
                  modifier = Modifier
                    .weight(wrongQ.toFloat())
                    .fillMaxSize()
                    .background(Color(0xFFEF4444))
                )
              }
              if (skippedQ > 0) {
                Box(
                  modifier = Modifier
                    .weight(skippedQ.toFloat())
                    .fillMaxSize()
                    .background(Color(0xFF94A3B8))
                )
              }
            }

            // Legend count pills
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically
            ) {
              Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(Color(0xFF10B981)))
                Text(text = "$correctQ Correct", fontSize = 10.5.sp, fontWeight = FontWeight.Bold, color = Color(0xFF10B981))
              }
              Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(Color(0xFFEF4444)))
                Text(text = "$wrongQ Wrong", fontSize = 10.5.sp, fontWeight = FontWeight.Bold, color = Color(0xFFEF4444))
              }
              Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(Color(0xFF94A3B8)))
                Text(text = "$skippedQ Skipped", fontSize = 10.5.sp, fontWeight = FontWeight.Bold, color = Color(0xFF64748B))
              }
            }
          }
        }
      }

      // ----------------------------------------------------------------------
      // 2. TOPIC-WISE PERFORMANCE & ACTIONABLE INSIGHTS
      // ----------------------------------------------------------------------
      Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(22.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.25f))
      ) {
        Column(
          modifier = Modifier.padding(16.dp),
          verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
          ) {
            Text(
              text = "Concept Mastery & Question Breakdown",
              style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onSurface
            )
            Text(
              text = "$totalQ Questions",
              style = MaterialTheme.typography.labelSmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant
            )
          }

          // Chapter 1: 3D Geometry & Vectors
          Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
            modifier = Modifier.fillMaxWidth()
          ) {
            Column(
              modifier = Modifier.padding(12.dp),
              verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
              Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
              ) {
                Column {
                  Text(
                    text = "3D Geometry & Vectors",
                    style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold),
                    color = MaterialTheme.colorScheme.onSurface
                  )
                  Text(
                    text = "Direction Ratios, Planes, Vector Dot/Cross Products",
                    style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                  )
                }
                Surface(
                  shape = CircleShape,
                  color = if (accuracyPct >= 75) Color(0xFFDCFCE7) else Color(0xFFFEF3C7)
                ) {
                  Text(
                    text = if (accuracyPct >= 75) "Strong Mastery" else "Needs Practice",
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (accuracyPct >= 75) Color(0xFF15803D) else Color(0xFFB45309),
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                  )
                }
              }

              LinearProgressIndicator(
                progress = { (accuracyPct / 100f).coerceIn(0.1f, 1f) },
                modifier = Modifier
                  .fillMaxWidth()
                  .height(6.dp)
                  .clip(RoundedCornerShape(3.dp)),
                color = if (accuracyPct >= 75) Color(0xFF10B981) else Color(0xFF0B57D0),
                trackColor = MaterialTheme.colorScheme.surfaceVariant
              )

              // Question Chips Grid (Q1 to Q10 or count)
              Text(
                text = "Question Performance Chips",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onSurfaceVariant
              )

              Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
              ) {
                (1..10.coerceAtMost(totalQ)).forEach { qNum ->
                  val isCorrect = qNum <= correctQ
                  val isWrong = qNum > correctQ && qNum <= (correctQ + wrongQ)
                  val chipBg = if (isCorrect) Color(0xFFDCFCE7) else if (isWrong) Color(0xFFFEE2E2) else MaterialTheme.colorScheme.surfaceVariant
                  val chipText = if (isCorrect) Color(0xFF15803D) else if (isWrong) Color(0xFFB91C1C) else MaterialTheme.colorScheme.onSurfaceVariant

                  Surface(
                    shape = CircleShape,
                    color = chipBg,
                    modifier = Modifier.size(28.dp)
                  ) {
                    Box(contentAlignment = Alignment.Center) {
                      Text(
                        text = "$qNum",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = chipText
                      )
                    }
                  }
                }
              }
            }
          }

          // Embedded Actionable Recommendation Banner
          Surface(
            shape = RoundedCornerShape(16.dp),
            color = Color(0xFFF0FDF4),
            border = BorderStroke(1.dp, Color(0xFFBBF7D0)),
            modifier = Modifier.fillMaxWidth()
          ) {
            Row(
              modifier = Modifier.padding(14.dp),
              verticalAlignment = Alignment.Top,
              horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
              Icon(
                imageVector = Icons.Default.Lightbulb,
                contentDescription = null,
                tint = Color(0xFF16A34A),
                modifier = Modifier.size(20.dp)
              )
              Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                  text = "Diagnostic Recommendation",
                  style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                  color = Color(0xFF166534)
                )
                Text(
                  text = "Strong accuracy on perpendicular distance and coordinate planes. To reach 100%, review angle bisectors between intersecting 3D planes.",
                  style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.5.sp),
                  color = Color(0xFF15803D)
                )
              }
            }
          }
        }
      }

      // ----------------------------------------------------------------------
      // 3. ACTIONS FOOTER
      // ----------------------------------------------------------------------
      Button(
        onClick = onOpenSolutions,
        modifier = Modifier
          .fillMaxWidth()
          .height(48.dp)
          .bouncingClick { onOpenSolutions() },
        shape = RoundedCornerShape(24.dp),
        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
      ) {
        Icon(Icons.Default.Visibility, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(8.dp))
        Text(
          text = "View Full Solutions & Step-by-Step Proof",
          style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
          color = Color.White
        )
      }

      OutlinedButton(
        onClick = onOpenLeaderboard,
        modifier = Modifier
          .fillMaxWidth()
          .height(48.dp)
          .bouncingClick { onOpenLeaderboard() },
        shape = RoundedCornerShape(24.dp)
      ) {
        Icon(Icons.Default.EmojiEvents, contentDescription = null, tint = Color(0xFFD97706), modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(8.dp))
        Text(
          text = "Check Test Leaderboard Standing",
          style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold)
        )
      }
    }
  }
}

@Composable
private fun ReportKpiItem(
  title: String,
  value: String,
  subtitle: String,
  accentColor: Color,
  modifier: Modifier = Modifier
) {
  Surface(
    shape = RoundedCornerShape(16.dp),
    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
    modifier = modifier
  ) {
    Column(
      modifier = Modifier.padding(12.dp),
      verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
      Text(
        text = title,
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
      )
      Text(
        text = value,
        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Black),
        color = accentColor
      )
      Text(
        text = subtitle,
        style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
        color = MaterialTheme.colorScheme.onSurfaceVariant
      )
    }
  }
}

@Composable
fun QuestionBreakdownRow(
  color: Color,
  label: String,
  count: String,
  percentage: String
) {
  Row(
    modifier = Modifier.fillMaxWidth(),
    horizontalArrangement = Arrangement.SpaceBetween,
    verticalAlignment = Alignment.CenterVertically
  ) {
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
      Box(
        modifier = Modifier
          .size(8.dp)
          .clip(CircleShape)
          .background(color)
      )
      Text(
        text = label,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurface
      )
    }
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
      Text(
        text = count,
        style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold),
        color = MaterialTheme.colorScheme.onSurface
      )
      Text(
        text = "($percentage)",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
      )
    }
  }
}

@Composable
fun TopicProgressRowItem(
  topicName: String,
  accuracyPercentage: Int,
  questionsCount: String,
  masteryBadge: String,
  color: Color
) {
  Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.SpaceBetween,
      verticalAlignment = Alignment.CenterVertically
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.weight(1f)
      ) {
        Text(
          text = topicName,
          style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold),
          color = MaterialTheme.colorScheme.onSurface,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis
        )
        Surface(
          shape = CircleShape,
          color = color.copy(alpha = 0.12f)
        ) {
          Text(
            text = masteryBadge,
            fontSize = 9.sp,
            fontWeight = FontWeight.Bold,
            color = color,
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
          )
        }
      }
      Text(
        text = "$accuracyPercentage% ($questionsCount)",
        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
        color = color
      )
    }
    LinearProgressIndicator(
      progress = { accuracyPercentage / 100f },
      modifier = Modifier
        .fillMaxWidth()
        .height(6.dp)
        .clip(RoundedCornerShape(3.dp)),
      color = color,
      trackColor = MaterialTheme.colorScheme.surfaceVariant
    )
  }
}

@Composable
fun KpiMetricCard(
  label: String,
  value: String,
  subtext: String,
  icon: ImageVector,
  accentColor: Color,
  modifier: Modifier = Modifier
) {
  Card(
    modifier = modifier,
    shape = RoundedCornerShape(16.dp),
    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
  ) {
    Column(
      modifier = Modifier.padding(14.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
      ) {
        Surface(
          shape = CircleShape,
          color = accentColor.copy(alpha = 0.12f),
          modifier = Modifier.size(34.dp)
        ) {
          Box(contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = null, tint = accentColor, modifier = Modifier.size(18.dp))
          }
        }
        Text(
          text = subtext,
          style = MaterialTheme.typography.labelSmall,
          color = accentColor,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis
        )
      }

      Text(
        text = value,
        style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold),
        color = MaterialTheme.colorScheme.onSurface
      )
      Text(
        text = label,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
      )
    }
  }
}

@Preview(name = "Analytics Screen Light", showBackground = true)
@Composable
fun AnalyticsScreenLightPreview() {
  ElevateTheme(darkTheme = false) {
    AnalyticsScreen()
  }
}
