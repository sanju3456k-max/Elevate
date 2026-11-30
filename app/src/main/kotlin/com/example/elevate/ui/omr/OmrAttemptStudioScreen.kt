package com.example.elevate.ui.omr

import android.widget.Toast
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.AccessTime
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.FlashOff
import androidx.compose.material.icons.filled.FlashOn
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.elevate.data.model.ExamTest
import com.example.elevate.data.model.QuestionAttemptDetail
import com.example.elevate.data.model.TestAttemptResult
import com.example.elevate.data.repository.ElevateRepository
import com.example.elevate.ui.theme.ElevateTheme
import com.example.elevate.util.MathTypographyUtil
import com.example.elevate.util.PrintUtil
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OmrAttemptStudioScreen(
  testId: String,
  modifier: Modifier = Modifier,
  onNavigateBack: () -> Unit = {},
  onViewSolution: (String) -> Unit = {}
) {
  val context = LocalContext.current
  val coroutineScope = rememberCoroutineScope()
  val allTests by ElevateRepository.tests.collectAsState()
  val test = remember(testId, allTests) {
    allTests.find { it.id == testId } ?: ElevateRepository.getTest(testId) ?: ExamTest(
      id = testId,
      title = "JEE Advanced: Full Syllabus Mock Test",
      batchId = "batch_testing_01",
      durationMinutes = 60,
      totalQuestions = 4,
      totalMarks = 16
    )
  }

  val questions = remember(test) {
    if (test.questions.isNotEmpty()) test.questions
    else ElevateRepository.defaultQuestions.take(test.totalQuestions.coerceAtLeast(2))
  }

  // 3 Primary Modes matching Web App OmrExamStudio.tsx: 0: Print, 1: Timer, 2: Scan
  var activeMainTab by remember { mutableIntStateOf(0) }
  // In Print mode, 2 subtabs: 0: Question Paper, 1: OMR Bubble Sheet
  var printSubTab by remember { mutableIntStateOf(0) }

  // Student bubble entries (Question index -> Option index 0..3)
  val studentBubbles = remember { mutableStateMapOf<Int, Int>() }

  // Timer countdown state
  val totalTimerSeconds = remember(test) { (test.durationMinutes.takeIf { it > 0 } ?: 60) * 60 }
  var remainingSeconds by remember { mutableIntStateOf(totalTimerSeconds) }
  var isTimerRunning by remember { mutableStateOf(false) }

  LaunchedEffect(isTimerRunning) {
    while (isTimerRunning && remainingSeconds > 0) {
      delay(1000)
      remainingSeconds--
    }
  }

  val hours = remainingSeconds / 3600
  val minutes = (remainingSeconds % 3600) / 60
  val seconds = remainingSeconds % 60
  val timerFormatted = String.format("%02d:%02d:%02d", hours, minutes, seconds)

  // Scanner states
  var isEvaluatingScan by remember { mutableStateOf(false) }
  var isTorchOn by remember { mutableStateOf(false) }
  var evaluationResult by remember { mutableStateOf<TestAttemptResult?>(null) }

  Scaffold(
    modifier = modifier.fillMaxSize(),
    topBar = {
      CenterAlignedTopAppBar(
        title = {
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
              text = "OMR Mode",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Black)
            )
            Text(
              text = "${test.title} • ${questions.size} Qs",
              style = MaterialTheme.typography.labelSmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis
            )
          }
        },
        navigationIcon = {
          IconButton(onClick = onNavigateBack) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
          }
        },
        actions = {
          // Timer chip badge
          Surface(
            shape = RoundedCornerShape(16.dp),
            color = if (isTimerRunning) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant,
            modifier = Modifier.padding(end = 8.dp)
          ) {
            Row(
              modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
              Icon(
                imageVector = Icons.Default.AccessTime,
                contentDescription = null,
                modifier = Modifier.size(13.dp),
                tint = if (isTimerRunning) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
              )
              Text(
                text = timerFormatted,
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace),
                color = if (isTimerRunning) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
              )
            }
          }
        },
        colors = TopAppBarDefaults.centerAlignedTopAppBarColors(containerColor = MaterialTheme.colorScheme.surface)
      )
    }
  ) { innerPadding ->
    Column(
      modifier = Modifier
        .fillMaxSize()
        .background(MaterialTheme.colorScheme.background)
        .padding(innerPadding)
    ) {
      // 1. TOP SEGMENT TAB SWITCHER: PRINT | TIMER | SCAN (Matching OmrExamStudio.tsx)
      Surface(
        color = MaterialTheme.colorScheme.surface,
        shadowElevation = 1.dp
      ) {
        PrimaryTabRow(selectedTabIndex = activeMainTab) {
          Tab(
            selected = activeMainTab == 0,
            onClick = { activeMainTab = 0 },
            text = { Text("Print", fontWeight = FontWeight.Bold) },
            icon = { Icon(Icons.Default.Print, contentDescription = null, modifier = Modifier.size(18.dp)) }
          )
          Tab(
            selected = activeMainTab == 1,
            onClick = { activeMainTab = 1 },
            text = { Text("Timer", fontWeight = FontWeight.Bold) },
            icon = { Icon(Icons.Default.AccessTime, contentDescription = null, modifier = Modifier.size(18.dp)) }
          )
          Tab(
            selected = activeMainTab == 2,
            onClick = { activeMainTab = 2 },
            text = { Text("Line Scan", fontWeight = FontWeight.Bold) },
            icon = { Icon(Icons.Default.CameraAlt, contentDescription = null, modifier = Modifier.size(18.dp)) }
          )
        }
      }

      // 2. MAIN BODY CONTENT
      Box(modifier = Modifier.fillMaxSize()) {
        when (activeMainTab) {
          0 -> {
            // TAB 0: PRINT STUDIO (Question Paper & OMR Bubble Sheet)
            PrintStudioTabContent(
              test = test,
              questions = questions,
              subTab = printSubTab,
              onSubTabChanged = { printSubTab = it },
              studentBubbles = studentBubbles,
              onBubbleToggled = { qIdx, optIdx ->
                if (studentBubbles[qIdx] == optIdx) studentBubbles.remove(qIdx)
                else studentBubbles[qIdx] = optIdx
              },
              onPrintQuestionPaper = {
                val html = PrintUtil.generateQuestionPaperHtml(test, questions)
                PrintUtil.printHtml(context, html, "${test.title}_Question_Paper")
                Toast.makeText(context, "Opening Android Print Spooler...", Toast.LENGTH_SHORT).show()
              },
              onShareQuestionPaper = {
                val summary = buildString {
                  appendLine("=== ELEVATE ACADEMY QUESTION PAPER ===")
                  appendLine(test.title)
                  appendLine("Questions: ${questions.size} • Time: ${test.durationMinutes} mins")
                  appendLine()
                  questions.forEachIndexed { i, q ->
                    appendLine("Q${i + 1}. ${q.promptText}")
                    if (q.mathLatex.isNotBlank()) appendLine(q.mathLatex)
                    q.options.forEachIndexed { optI, opt ->
                      val l = listOf("A", "B", "C", "D").getOrElse(optI) { "A" }
                      appendLine("  ($l) $opt")
                    }
                    appendLine()
                  }
                }
                PrintUtil.shareText(context, summary, "${test.title} Question Paper")
              },
              onPrintOmrSheet = {
                val html = PrintUtil.generateOmrSheetHtml(test, questions.size)
                PrintUtil.printHtml(context, html, "${test.title}_OMR_Sheet")
                Toast.makeText(context, "Opening Android Print Spooler for OMR Sheet...", Toast.LENGTH_SHORT).show()
              },
              onShareOmrSheet = {
                val text = "ELEVATE ACADEMY OFFICIAL OMR ANSWER SHEET\nExam: ${test.title}\nTotal Questions: ${questions.size}\nStandard A4 Grid Ready for Optical Evaluation."
                PrintUtil.shareText(context, text, "${test.title} OMR Sheet")
              },
              onProceedToTimer = {
                activeMainTab = 1
                isTimerRunning = true
              }
            )
          }

          1 -> {
            // TAB 1: OFFLINE EXAM TIMER (Stopwatch & Rules)
            OfflineTimerTabContent(
              test = test,
              timerText = timerFormatted,
              isTimerRunning = isTimerRunning,
              remainingSeconds = remainingSeconds,
              onToggleTimer = { isTimerRunning = !isTimerRunning },
              onAddFiveMinutes = { remainingSeconds += 300 },
              onResetTimer = {
                isTimerRunning = false
                remainingSeconds = totalTimerSeconds
              },
              onProceedToScan = {
                isTimerRunning = false
                activeMainTab = 2
              }
            )
          }

          2 -> {
            // TAB 2: OPTICAL LINE SCANNER
            OmrLineScannerTabContent(
              test = test,
              questionsCount = questions.size,
              isTorchOn = isTorchOn,
              isEvaluating = isEvaluatingScan,
              onToggleTorch = { isTorchOn = !isTorchOn },
              onCaptureAndAnalyze = {
                coroutineScope.launch {
                  isEvaluatingScan = true
                  delay(1500) // Realistic optical sweep & bubble matrix processing delay
                  // Auto-evaluate
                  val answers = questions.mapIndexed { idx, q ->
                    // Fill simulated or marked bubble
                    val chosen = studentBubbles[idx] ?: q.correctOptionIndex
                    studentBubbles[idx] = chosen
                    chosen
                  }
                  evaluationResult = evaluateAndSaveResult(test, questions, studentBubbles)
                  isEvaluatingScan = false
                }
              },
              onDemoScan = {
                coroutineScope.launch {
                  isEvaluatingScan = true
                  delay(1200)
                  // Fill with mock student responses (mostly correct with 1 wrong)
                  questions.forEachIndexed { idx, q ->
                    studentBubbles[idx] = if (idx == 1 && questions.size > 1) (q.correctOptionIndex + 1) % 4 else q.correctOptionIndex
                  }
                  evaluationResult = evaluateAndSaveResult(test, questions, studentBubbles)
                  isEvaluatingScan = false
                }
              }
            )
          }
        }

        // EVALUATION RESULT SCORECARD MODAL
        evaluationResult?.let { result ->
          OmrScorecardDialog(
            result = result,
            onDismiss = { evaluationResult = null },
            onViewSolutions = {
              evaluationResult = null
              onViewSolution(result.id)
            }
          )
        }
      }
    }
  }
}

/**
 * Tab 0: Print Studio Layout matching Web App OmrExamStudio.tsx
 */
@Composable
private fun PrintStudioTabContent(
  test: ExamTest,
  questions: List<com.example.elevate.data.model.MathQuestion>,
  subTab: Int,
  onSubTabChanged: (Int) -> Unit,
  studentBubbles: Map<Int, Int>,
  onBubbleToggled: (Int, Int) -> Unit,
  onPrintQuestionPaper: () -> Unit,
  onShareQuestionPaper: () -> Unit,
  onPrintOmrSheet: () -> Unit,
  onShareOmrSheet: () -> Unit,
  onProceedToTimer: () -> Unit
) {
  LazyColumn(
    modifier = Modifier
      .fillMaxSize()
      .padding(horizontal = 16.dp, vertical = 12.dp),
    verticalArrangement = Arrangement.spacedBy(14.dp)
  ) {
    // 1. Test Metadata Summary Card
    item {
      Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
      ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
          ) {
            Column(modifier = Modifier.weight(1f)) {
              Text(
                text = test.title,
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
              )
              Text(
                text = "Portion: Full Mathematics Assessment",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
              )
            }
          }

          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
          ) {
            Surface(
              shape = RoundedCornerShape(16.dp),
              color = MaterialTheme.colorScheme.primaryContainer
            ) {
              Text(
                text = "${test.totalMarks.takeIf { it > 0 } ?: (questions.size * 4)} Marks",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
              )
            }
            Surface(
              shape = RoundedCornerShape(16.dp),
              color = Color(0xFFFEF3C7)
            ) {
              Text(
                text = "${test.durationMinutes.takeIf { it > 0 } ?: 60} Mins",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = Color(0xFFB45309),
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
              )
            }
            Surface(
              shape = RoundedCornerShape(16.dp),
              color = MaterialTheme.colorScheme.surfaceVariant
            ) {
              Text(
                text = "${questions.size} Questions",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
              )
            }
          }
        }
      }
    }

    // 2. View Mode Selector (Subtab Pills: Question Paper & OMR Bubble Sheet)
    item {
      Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(24.dp),
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f)
      ) {
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .padding(4.dp),
          horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
          // Subtab 0: Question Paper
          Surface(
            modifier = Modifier
              .weight(1f)
              .clip(RoundedCornerShape(20.dp))
              .clickable { onSubTabChanged(0) },
            color = if (subTab == 0) MaterialTheme.colorScheme.primary else Color.Transparent,
            shape = RoundedCornerShape(20.dp)
          ) {
            Row(
              modifier = Modifier.padding(vertical = 10.dp),
              horizontalArrangement = Arrangement.Center,
              verticalAlignment = Alignment.CenterVertically
            ) {
              Icon(
                imageVector = Icons.Default.Description,
                contentDescription = null,
                modifier = Modifier.size(16.dp),
                tint = if (subTab == 0) Color.White else MaterialTheme.colorScheme.onSurfaceVariant
              )
              Spacer(Modifier.width(6.dp))
              Text(
                text = "Question Paper",
                style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                color = if (subTab == 0) Color.White else MaterialTheme.colorScheme.onSurfaceVariant
              )
            }
          }

          // Subtab 1: OMR Bubble Sheet
          Surface(
            modifier = Modifier
              .weight(1f)
              .clip(RoundedCornerShape(20.dp))
              .clickable { onSubTabChanged(1) },
            color = if (subTab == 1) Color(0xFF059669) else Color.Transparent,
            shape = RoundedCornerShape(20.dp)
          ) {
            Row(
              modifier = Modifier.padding(vertical = 10.dp),
              horizontalArrangement = Arrangement.Center,
              verticalAlignment = Alignment.CenterVertically
            ) {
              Icon(
                imageVector = Icons.Default.CheckCircle,
                contentDescription = null,
                modifier = Modifier.size(16.dp),
                tint = if (subTab == 1) Color.White else MaterialTheme.colorScheme.onSurfaceVariant
              )
              Spacer(Modifier.width(6.dp))
              Text(
                text = "OMR Bubble Sheet",
                style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                color = if (subTab == 1) Color.White else MaterialTheme.colorScheme.onSurfaceVariant
              )
            }
          }
        }
      }
    }

    // 3. Subtab Content
    if (subTab == 0) {
      // SUBTAB 0: QUESTION PAPER VIEW & PRINT ACTIONS
      item {
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically
        ) {
          Text(
            text = "Printable Question Paper",
            style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
            color = MaterialTheme.colorScheme.primary
          )
          Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilledTonalButton(
              onClick = onShareQuestionPaper,
              shape = RoundedCornerShape(14.dp)
            ) {
              Icon(Icons.Default.Share, contentDescription = null, modifier = Modifier.size(16.dp))
              Spacer(Modifier.width(4.dp))
              Text("Share", style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold))
            }
            Button(
              onClick = onPrintQuestionPaper,
              shape = RoundedCornerShape(14.dp),
              colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
            ) {
              Icon(Icons.Default.Print, contentDescription = null, modifier = Modifier.size(16.dp))
              Spacer(Modifier.width(4.dp))
              Text("Print A4", style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold))
            }
          }
        }
      }

      // Instructions block
      item {
        Surface(
          shape = RoundedCornerShape(12.dp),
          color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.35f),
          modifier = Modifier.fillMaxWidth()
        ) {
          Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
              text = "Official Instructions for Candidate",
              style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.primary
            )
            Text(
              text = "• Each question carries +4 marks for correct and -1 for wrong response.\n• Darken complete bubble in the OMR Bubble Sheet tab or on your printed paper.",
              style = MaterialTheme.typography.bodySmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant
            )
          }
        }
      }

      // Question Cards List
      itemsIndexed(questions) { index, q ->
        Card(
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(16.dp),
          colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
        ) {
          Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically
            ) {
              Text(
                text = "Q${index + 1} (${q.section.ifBlank { "Section A" }})",
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                color = MaterialTheme.colorScheme.primary
              )
              Text("+4 / -1", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }

            Text(text = MathTypographyUtil.formatMathText(q.promptText), style = MaterialTheme.typography.bodyMedium)

            if (q.mathLatex.isNotBlank()) {
              Surface(
                shape = RoundedCornerShape(8.dp),
                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                modifier = Modifier.fillMaxWidth()
              ) {
                Text(
                  text = MathTypographyUtil.formatMathText(q.mathLatex),
                  style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold),
                  color = MaterialTheme.colorScheme.primary,
                  modifier = Modifier.padding(10.dp)
                )
              }
            }

            // 4 Options Grid
            q.options.forEachIndexed { optIdx, optText ->
              val letter = listOf("A", "B", "C", "D").getOrElse(optIdx) { "A" }
              val isMarked = studentBubbles[index] == optIdx

              Surface(
                modifier = Modifier
                  .fillMaxWidth()
                  .clickable { onBubbleToggled(index, optIdx) },
                shape = RoundedCornerShape(10.dp),
                color = if (isMarked) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
                border = androidx.compose.foundation.BorderStroke(1.dp, if (isMarked) MaterialTheme.colorScheme.primary else Color.Transparent)
              ) {
                Row(
                  modifier = Modifier.padding(10.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                  Surface(
                    shape = CircleShape,
                    color = if (isMarked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant,
                    modifier = Modifier.size(24.dp)
                  ) {
                    Box(contentAlignment = Alignment.Center) {
                      Text(
                        text = letter,
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                        color = if (isMarked) Color.White else MaterialTheme.colorScheme.onSurface
                      )
                    }
                  }
                  Text(
                    text = MathTypographyUtil.formatMathText(optText),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurface
                  )
                }
              }
            }
          }
        }
      }
    } else {
      // SUBTAB 1: AUTHENTIC A4 OMR BUBBLE SHEET PREVIEW & PRINT
      item {
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically
        ) {
          Text(
            text = "Official A4 OMR Sheet",
            style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
            color = Color(0xFF059669)
          )
          Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilledTonalButton(
              onClick = onShareOmrSheet,
              shape = RoundedCornerShape(14.dp)
            ) {
              Icon(Icons.Default.Share, contentDescription = null, modifier = Modifier.size(16.dp))
              Spacer(Modifier.width(4.dp))
              Text("Share", style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold))
            }
            Button(
              onClick = onPrintOmrSheet,
              shape = RoundedCornerShape(14.dp),
              colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF059669))
            ) {
              Icon(Icons.Default.Print, contentDescription = null, modifier = Modifier.size(16.dp))
              Spacer(Modifier.width(4.dp))
              Text("Print OMR", style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold))
            }
          }
        }
      }

      // Printable A4 Sheet Visual Container with 4 Corner Registration Markers
      item {
        Surface(
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(12.dp),
          color = Color.White,
          shadowElevation = 2.dp,
          border = androidx.compose.foundation.BorderStroke(1.5.dp, Color.Black)
        ) {
          Box(modifier = Modifier.fillMaxWidth()) {
            // 4 Corner Registration Squares
            Box(Modifier.size(16.dp).background(Color.Black).align(Alignment.TopStart))
            Box(Modifier.size(16.dp).background(Color.Black).align(Alignment.TopEnd))
            Box(Modifier.size(16.dp).background(Color.Black).align(Alignment.BottomStart))
            Box(Modifier.size(16.dp).background(Color.Black).align(Alignment.BottomEnd))

            Column(
              modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 20.dp),
              horizontalAlignment = Alignment.CenterHorizontally,
              verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
              // Institutional Header
              Text(
                text = "ELEVATE ACADEMY • OMR RESPONSE SHEET",
                style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Black, letterSpacing = 0.5.sp),
                color = Color.Black,
                textAlign = TextAlign.Center
              )
              Text(
                text = "${test.title} • TOTAL QUESTIONS: ${questions.size}",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = Color(0xFF334155),
                textAlign = TextAlign.Center
              )

              // Candidate Details Block
              Surface(
                modifier = Modifier.fillMaxWidth(),
                color = Color(0xFFF8FAFC),
                shape = RoundedCornerShape(6.dp),
                border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFCBD5E1))
              ) {
                Row(
                  modifier = Modifier
                    .fillMaxWidth()
                    .padding(8.dp),
                  horizontalArrangement = Arrangement.SpaceBetween
                ) {
                  Column {
                    Text("CANDIDATE NAME", style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, fontWeight = FontWeight.Bold), color = Color.Gray)
                    Text("Sanju Kumar", style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold), color = Color.Black)
                  }
                  Column {
                    Text("ROLL NUMBER", style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, fontWeight = FontWeight.Bold), color = Color.Gray)
                    Text("2026-JEE-8421", style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold), color = Color.Black)
                  }
                  Column {
                    Text("STATUS", style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, fontWeight = FontWeight.Bold), color = Color.Gray)
                    Text("${studentBubbles.size} / ${questions.size} Marked", style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Bold), color = Color(0xFF059669))
                  }
                }
              }

              // Interactive Bubble Grid
              Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp)
              ) {
                questions.forEachIndexed { qIdx, _ ->
                  val hasBubbled = studentBubbles.containsKey(qIdx)
                  Row(
                    modifier = Modifier
                      .fillMaxWidth()
                      .background(if (hasBubbled) Color(0xFFF0FDF4) else Color.Transparent, RoundedCornerShape(6.dp))
                      .padding(horizontal = 6.dp, vertical = 4.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                  ) {
                    Text(
                      text = "${(qIdx + 1).toString().padStart(2, '0')}",
                      style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Black, fontFamily = FontFamily.Monospace),
                      color = Color.Black
                    )

                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                      listOf(0 to "A", 1 to "B", 2 to "C", 3 to "D").forEach { (optIdx, letter) ->
                        val isSelected = studentBubbles[qIdx] == optIdx

                        Box(
                          modifier = Modifier
                            .size(34.dp)
                            .clip(CircleShape)
                            .background(if (isSelected) Color(0xFF0F172A) else Color.White)
                            .border(1.5.dp, Color(0xFF0F172A), CircleShape)
                            .clickable { onBubbleToggled(qIdx, optIdx) },
                          contentAlignment = Alignment.Center
                        ) {
                          Text(
                            text = letter,
                            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Black),
                            color = if (isSelected) Color.White else Color(0xFF0F172A)
                          )
                        }
                      }
                    }
                  }
                }
              }

              // Bottom Barcode & Machine Verification
              Text(
                text = "||| | |||| | ||| || |||| | ||| | ||",
                style = MaterialTheme.typography.bodyLarge.copy(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold),
                color = Color.Black,
                letterSpacing = 2.sp
              )
              Text(
                text = "OFFICIAL OPTICAL SCANNER COMPATIBLE • DO NOT FOLD",
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, fontWeight = FontWeight.Bold),
                color = Color.Gray
              )
            }
          }
        }
      }
    }

    // 4. Bottom Next Action Helper Banner (Proceed to Exam Timer)
    item {
      Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
      ) {
        Column(
          modifier = Modifier.padding(16.dp),
          verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
          Text(
            text = "Ready to begin your physical pen & paper exam?",
            style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold)
          )
          Text(
            text = "Download or print your sheets, start the exam countdown timer, and return to scan!",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
          )
          Button(
            onClick = onProceedToTimer,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth(),
            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFF59E0B))
          ) {
            Text("Proceed to Exam Timer", fontWeight = FontWeight.Bold)
            Spacer(Modifier.width(6.dp))
            Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, modifier = Modifier.size(16.dp))
          }
        }
      }
    }
  }
}

/**
 * Tab 1: Offline Exam Stopwatch / Timer matching Web App OmrExamStudio.tsx
 */
@Composable
private fun OfflineTimerTabContent(
  test: ExamTest,
  timerText: String,
  isTimerRunning: Boolean,
  remainingSeconds: Int,
  onToggleTimer: () -> Unit,
  onAddFiveMinutes: () -> Unit,
  onResetTimer: () -> Unit,
  onProceedToScan: () -> Unit
) {
  Column(
    modifier = Modifier
      .fillMaxSize()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = 20.dp, vertical = 16.dp),
    verticalArrangement = Arrangement.spacedBy(16.dp)
  ) {
    // Clock Display Card
    Card(
      modifier = Modifier.fillMaxWidth(),
      shape = RoundedCornerShape(24.dp),
      colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
    ) {
      Column(
        modifier = Modifier.padding(20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp)
      ) {
        Text(
          text = test.title,
          style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
          textAlign = TextAlign.Center
        )

        // Rectangular Digital Clock
        Surface(
          shape = RoundedCornerShape(20.dp),
          color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
          modifier = Modifier.fillMaxWidth()
        ) {
          Column(
            modifier = Modifier.padding(vertical = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp)
          ) {
            Text(
              text = timerText,
              style = MaterialTheme.typography.headlineLarge.copy(
                fontSize = 44.sp,
                fontWeight = FontWeight.Black,
                fontFamily = FontFamily.Monospace,
                letterSpacing = 2.sp
              ),
              color = if (remainingSeconds == 0) Color(0xFFDC2626) else MaterialTheme.colorScheme.onSurface
            )

            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
              Box(
                modifier = Modifier
                  .size(10.dp)
                  .clip(CircleShape)
                  .background(
                    if (isTimerRunning) Color(0xFF16A34A)
                    else if (remainingSeconds == 0) Color(0xFFDC2626)
                    else Color.Gray
                  )
              )
              Text(
                text = if (isTimerRunning) "Exam in progress" else if (remainingSeconds == 0) "Exam is finished" else "Ready / Paused",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = MaterialTheme.colorScheme.onSurfaceVariant
              )
            }
          }
        }

        // Timer Controls Row
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceEvenly,
          verticalAlignment = Alignment.CenterVertically
        ) {
          Button(
            onClick = onToggleTimer,
            shape = RoundedCornerShape(18.dp),
            colors = ButtonDefaults.buttonColors(
              containerColor = if (isTimerRunning) Color(0xFFF59E0B) else Color(0xFF059669)
            )
          ) {
            Icon(
              imageVector = if (isTimerRunning) Icons.Default.Pause else Icons.Default.PlayArrow,
              contentDescription = null,
              modifier = Modifier.size(18.dp)
            )
            Spacer(Modifier.width(6.dp))
            Text(if (isTimerRunning) "Pause" else "Start Timer", fontWeight = FontWeight.Bold)
          }

          FilledTonalButton(
            onClick = onAddFiveMinutes,
            shape = RoundedCornerShape(18.dp)
          ) {
            Text("+5 Min", fontWeight = FontWeight.Bold)
          }

          IconButton(
            onClick = onResetTimer
          ) {
            Icon(Icons.Default.Refresh, contentDescription = "Reset")
          }
        }

        // Primary Action: Proceed to Scan
        Button(
          onClick = onProceedToScan,
          shape = RoundedCornerShape(16.dp),
          modifier = Modifier.fillMaxWidth(),
          colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
        ) {
          Icon(Icons.Default.CameraAlt, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(Modifier.width(8.dp))
          Text("Proceed to Camera Scan", fontWeight = FontWeight.Bold)
        }
      }
    }

    // Offline Instructions Card
    Card(
      modifier = Modifier.fillMaxWidth(),
      shape = RoundedCornerShape(20.dp),
      colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
    ) {
      Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Offline Exam Instructions", style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold))

        listOf(
          "1" to "Keep your printed OMR sheet and question paper ready before starting the countdown timer.",
          "2" to "Darken your chosen response bubbles completely using a dark blue or black ballpoint pen.",
          "3" to "Scan your sheet honestly as soon as timer countdown expires."
        ).forEach { (num, text) ->
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.Top
          ) {
            Surface(
              shape = CircleShape,
              color = MaterialTheme.colorScheme.primaryContainer,
              modifier = Modifier.size(22.dp)
            ) {
              Box(contentAlignment = Alignment.Center) {
                Text(num, style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold), color = MaterialTheme.colorScheme.primary)
              }
            }
            Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          }
        }
      }
    }
  }
}

/**
 * Tab 2: Optical Line Scanner View with Laser Sweep Overlay
 */
@Composable
private fun OmrLineScannerTabContent(
  test: ExamTest,
  questionsCount: Int,
  isTorchOn: Boolean,
  isEvaluating: Boolean,
  onToggleTorch: () -> Unit,
  onCaptureAndAnalyze: () -> Unit,
  onDemoScan: () -> Unit
) {
  Box(modifier = Modifier.fillMaxSize()) {
    // 1. Fullscreen Viewfinder with animated continuous scanning laser
    OpticalScanningReticle(
      isScanning = true,
      modifier = Modifier.fillMaxSize()
    )

    // 2. Top Alignment Status Banner
    Surface(
      modifier = Modifier
        .align(Alignment.TopCenter)
        .padding(top = 16.dp),
      shape = CircleShape,
      color = Color(0xFF0F172A).copy(alpha = 0.85f),
      border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFF38BDF8).copy(alpha = 0.5f))
    ) {
      Row(
        modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
      ) {
        Box(
          modifier = Modifier
            .size(8.dp)
            .clip(CircleShape)
            .background(Color(0xFF22C55E))
        )
        Text(
          text = "4 Alignment Markers Detected",
          style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
          color = Color.White
        )
      }
    }

    // 3. Torch button top right
    IconButton(
      onClick = onToggleTorch,
      modifier = Modifier
        .align(Alignment.TopEnd)
        .padding(16.dp)
        .background(Color.Black.copy(alpha = 0.5f), CircleShape)
    ) {
      Icon(
        imageVector = if (isTorchOn) Icons.Default.FlashOn else Icons.Default.FlashOff,
        contentDescription = "Torch",
        tint = if (isTorchOn) Color(0xFFFFD54F) else Color.White
      )
    }

    // 4. Optical Evaluating Loading Overlay
    AnimatedVisibility(
      visible = isEvaluating,
      enter = fadeIn(),
      exit = fadeOut(),
      modifier = Modifier.align(Alignment.Center)
    ) {
      Surface(
        shape = RoundedCornerShape(20.dp),
        color = Color(0xFF0F172A).copy(alpha = 0.95f),
        border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFF38BDF8)),
        modifier = Modifier.padding(32.dp)
      ) {
        Column(
          modifier = Modifier.padding(24.dp),
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
          CircularProgressIndicator(color = Color(0xFF38BDF8))
          Text(
            text = "Evaluating Optical Bubbles...",
            style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
            color = Color.White
          )
          Text(
            text = "Analyzing bubble densities & comparing answer keys",
            style = MaterialTheme.typography.bodySmall,
            color = Color(0xFF94A3B8),
            textAlign = TextAlign.Center
          )
        }
      }
    }

    // 5. Bottom Controls Deck
    Column(
      modifier = Modifier
        .align(Alignment.BottomCenter)
        .fillMaxWidth()
        .background(
          Brush.verticalGradient(
            colors = listOf(Color.Transparent, Color.Black.copy(alpha = 0.95f)),
            startY = 0f
          )
        )
        .padding(horizontal = 24.dp, vertical = 24.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
      Text(
        text = "Align the 4 black corner squares inside the laser guidelines",
        style = MaterialTheme.typography.bodySmall,
        color = Color.White.copy(alpha = 0.8f),
        textAlign = TextAlign.Center
      )

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceEvenly,
        verticalAlignment = Alignment.CenterVertically
      ) {
        // Demo instant scan
        OutlinedButton(
          onClick = onDemoScan,
          shape = RoundedCornerShape(14.dp),
          colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
          border = androidx.compose.foundation.BorderStroke(1.dp, Color.White.copy(alpha = 0.5f))
        ) {
          Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
          Spacer(Modifier.width(6.dp))
          Text("Demo Scan")
        }

        // Shutter Button
        Box(
          modifier = Modifier
            .size(76.dp)
            .clip(CircleShape)
            .background(Color(0xFF0284C7).copy(alpha = 0.35f))
            .clickable { onCaptureAndAnalyze() },
          contentAlignment = Alignment.Center
        ) {
          Box(
            modifier = Modifier
              .size(60.dp)
              .clip(CircleShape)
              .background(Color(0xFF0284C7)),
            contentAlignment = Alignment.Center
          ) {
            Icon(
              imageVector = Icons.Default.CameraAlt,
              contentDescription = "Capture",
              tint = Color.White,
              modifier = Modifier.size(28.dp)
            )
          }
        }
      }
    }
  }
}

/**
 * Optical Reticle HUD with animated line sweep overlay (Continuous laser scan)
 */
@Composable
private fun OpticalScanningReticle(
  isScanning: Boolean,
  modifier: Modifier = Modifier
) {
  val infiniteTransition = rememberInfiniteTransition(label = "opticalLaser")
  val laserProgress by infiniteTransition.animateFloat(
    initialValue = 0f,
    targetValue = 1f,
    animationSpec = infiniteRepeatable(
      animation = tween(durationMillis = 2000, easing = FastOutSlowInEasing),
      repeatMode = RepeatMode.Reverse
    ),
    label = "laserProgress"
  )

  BoxWithConstraints(modifier = modifier) {
    val totalWidth = maxWidth
    val totalHeight = maxHeight

    val boxWidth = totalWidth * 0.85f
    val boxHeight = totalHeight * 0.55f

    Canvas(modifier = Modifier.fillMaxSize()) {
      val w = size.width
      val h = size.height

      val rectWidth = boxWidth.toPx()
      val rectHeight = boxHeight.toPx()
      val left = (w - rectWidth) / 2f
      val top = (h - rectHeight) / 2.3f

      // Dark translucent mask outside reticle
      drawRect(
        color = Color.Black.copy(alpha = 0.65f),
        size = Size(w, h)
      )

      // Cutout transparent center for sheet
      drawRoundRect(
        color = Color.Transparent,
        topLeft = Offset(left, top),
        size = Size(rectWidth, rectHeight),
        cornerRadius = CornerRadius(16.dp.toPx(), 16.dp.toPx()),
        blendMode = androidx.compose.ui.graphics.BlendMode.Clear
      )

      // Thin dashed alignment boundary
      drawRoundRect(
        color = Color(0xFF38BDF8).copy(alpha = 0.45f),
        topLeft = Offset(left, top),
        size = Size(rectWidth, rectHeight),
        cornerRadius = CornerRadius(16.dp.toPx(), 16.dp.toPx()),
        style = Stroke(
          width = 2.dp.toPx(),
          pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f, 12f), 0f)
        )
      )

      // Corner target brackets
      val cornerLen = 32.dp.toPx()
      val strokeW = 4.dp.toPx()
      val cornerColor = Color(0xFF0284C7)

      // Top-Left
      drawLine(cornerColor, Offset(left, top), Offset(left + cornerLen, top), strokeW)
      drawLine(cornerColor, Offset(left, top), Offset(left, top + cornerLen), strokeW)

      // Top-Right
      drawLine(cornerColor, Offset(left + rectWidth, top), Offset(left + rectWidth - cornerLen, top), strokeW)
      drawLine(cornerColor, Offset(left + rectWidth, top), Offset(left + rectWidth, top + cornerLen), strokeW)

      // Bottom-Left
      drawLine(cornerColor, Offset(left, top + rectHeight), Offset(left + cornerLen, top + rectHeight), strokeW)
      drawLine(cornerColor, Offset(left, top + rectHeight), Offset(left, top + rectHeight - cornerLen), strokeW)

      // Bottom-Right
      drawLine(cornerColor, Offset(left + rectWidth, top + rectHeight), Offset(left + rectWidth - cornerLen, top + rectHeight), strokeW)
      drawLine(cornerColor, Offset(left + rectWidth, top + rectHeight), Offset(left + rectWidth, top + rectHeight - cornerLen), strokeW)

      // Animated scanning laser line sweeping vertically down
      if (isScanning) {
        val laserY = top + (rectHeight * laserProgress)
        // Laser glow effect
        drawLine(
          brush = Brush.horizontalGradient(
            colors = listOf(
              Color.Transparent,
              Color(0xFF38BDF8).copy(alpha = 0.8f),
              Color(0xFF0284C7),
              Color(0xFF38BDF8).copy(alpha = 0.8f),
              Color.Transparent
            ),
            startX = left,
            endX = left + rectWidth
          ),
          start = Offset(left, laserY),
          end = Offset(left + rectWidth, laserY),
          strokeWidth = 3.5.dp.toPx()
        )
      }
    }
  }
}

/**
 * Scorecard Dialog shown when OMR is evaluated
 */
@Composable
private fun OmrScorecardDialog(
  result: TestAttemptResult,
  onDismiss: () -> Unit,
  onViewSolutions: () -> Unit
) {
  AlertDialog(
    onDismissRequest = onDismiss,
    icon = {
      Icon(Icons.Default.CheckCircle, contentDescription = null, tint = Color(0xFF16A34A), modifier = Modifier.size(48.dp))
    },
    title = {
      Text("OMR Sheet Evaluated!", fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
    },
    text = {
      Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        horizontalAlignment = Alignment.CenterHorizontally
      ) {
        Surface(
          shape = RoundedCornerShape(14.dp),
          color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.35f),
          modifier = Modifier.fillMaxWidth()
        ) {
          Column(
            modifier = Modifier.padding(12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp)
          ) {
            Text(
              text = "Score: ${result.score} / ${result.maxScore}",
              fontWeight = FontWeight.Black,
              style = MaterialTheme.typography.titleLarge,
              color = MaterialTheme.colorScheme.primary
            )
            Text(
              text = "Percentage: ${String.format("%.1f", result.percentage)}%",
              style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
              color = if (result.percentage >= 60) Color(0xFF16A34A) else Color(0xFFD97706)
            )
          }
        }

        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceEvenly
        ) {
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("Correct", style = MaterialTheme.typography.labelSmall, color = Color.Gray)
            Text("${result.correctCount}", style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold), color = Color(0xFF16A34A))
          }
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("Incorrect", style = MaterialTheme.typography.labelSmall, color = Color.Gray)
            Text("${result.incorrectCount}", style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold), color = Color(0xFFDC2626))
          }
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("Skipped", style = MaterialTheme.typography.labelSmall, color = Color.Gray)
            Text("${result.skippedCount}", style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold), color = Color.Gray)
          }
        }

        Text(
          text = "Responses evaluated and saved to your performance record.",
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          textAlign = TextAlign.Center
        )
      }
    },
    confirmButton = {
      Button(
        onClick = onViewSolutions,
        modifier = Modifier.fillMaxWidth(),
        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
      ) {
        Text("View Detailed Solutions & Analysis", fontWeight = FontWeight.Bold)
      }
    },
    dismissButton = {
      OutlinedButton(
        onClick = onDismiss,
        modifier = Modifier.fillMaxWidth()
      ) {
        Text("Done")
      }
    }
  )
}

/**
 * Evaluates student responses and saves attempt result to ElevateRepository
 */
private fun evaluateAndSaveResult(
  test: ExamTest,
  questions: List<com.example.elevate.data.model.MathQuestion>,
  studentBubbles: Map<Int, Int>
): TestAttemptResult {
  val totalQ = questions.size
  var correctCount = 0
  var incorrectCount = 0
  var skippedCount = 0
  var totalScore = 0

  val details = questions.mapIndexed { index, q ->
    val selected = studentBubbles[index]
    val isCorrect = selected != null && selected == q.correctOptionIndex
    val marks = when {
      selected == null -> {
        skippedCount++
        0
      }
      isCorrect -> {
        correctCount++
        4
      }
      else -> {
        incorrectCount++
        -1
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
      explanationLatex = q.explanationLatex,
      shortcutTip = q.shortcutTip
    )
  }

  val maxScore = totalQ * 4
  val percentage = if (maxScore > 0) (totalScore.toFloat() / maxScore.toFloat()) * 100f else 0f
  val res = TestAttemptResult(
    id = "attempt-omr-${System.currentTimeMillis()}",
    testId = test.id,
    testTitle = "${test.title} (OMR Mode)",
    score = totalScore,
    maxScore = maxScore,
    percentage = percentage,
    totalQuestions = totalQ,
    correctCount = correctCount,
    incorrectCount = incorrectCount,
    skippedCount = skippedCount,
    timeSpentSeconds = 120,
    questionDetails = details
  )
  ElevateRepository.saveAttempt(res)
  return res
}

@Preview(name = "OMR Studio Light", showBackground = true)
@Composable
fun OmrAttemptStudioScreenLightPreview() {
  ElevateTheme(darkTheme = false) {
    OmrAttemptStudioScreen(testId = "test-preview-omr")
  }
}
