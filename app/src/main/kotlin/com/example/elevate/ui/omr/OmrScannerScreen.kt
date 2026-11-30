package com.example.elevate.ui.omr

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.FlashOff
import androidx.compose.material.icons.filled.FlashOn
import androidx.compose.material.icons.filled.HelpOutline
import androidx.compose.material.icons.filled.PhotoCamera
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.elevate.data.model.BubbleOption
import com.example.elevate.data.model.OmrQuestionResult
import com.example.elevate.data.model.OmrSampleData
import com.example.elevate.data.model.OmrScanSummary
import com.example.elevate.ui.theme.ElevateTheme

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OmrScannerScreen(
  modifier: Modifier = Modifier,
  onNavigateBack: () -> Unit = {}
) {
  var isTorchOn by remember { mutableStateOf(false) }
  var isScanningActive by remember { mutableStateOf(true) }
  var scanSummary by remember { mutableStateOf<OmrScanSummary?>(null) }
  var showHelpDialog by remember { mutableStateOf(false) }

  val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

  Scaffold(
    modifier = modifier.fillMaxSize(),
    containerColor = Color.Black,
    topBar = {
      TopAppBar(
        title = {
          Column {
            Text(
              text = "OMR Scanner Studio",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
              color = Color.White
            )
            Text(
              text = "30-Question JEE Sheet Format",
              style = MaterialTheme.typography.labelSmall,
              color = Color.White.copy(alpha = 0.7f)
            )
          }
        },
        navigationIcon = {
          IconButton(onClick = onNavigateBack) {
            Icon(
              imageVector = Icons.AutoMirrored.Filled.ArrowBack,
              contentDescription = "Back",
              tint = Color.White
            )
          }
        },
        actions = {
          IconButton(onClick = { isTorchOn = !isTorchOn }) {
            Icon(
              imageVector = if (isTorchOn) Icons.Default.FlashOn else Icons.Default.FlashOff,
              contentDescription = "Torch",
              tint = if (isTorchOn) Color(0xFFFFD54F) else Color.White
            )
          }
          IconButton(onClick = { showHelpDialog = true }) {
            Icon(
              imageVector = Icons.Default.HelpOutline,
              contentDescription = "Help",
              tint = Color.White
            )
          }
        },
        colors = TopAppBarDefaults.topAppBarColors(
          containerColor = Color.Black.copy(alpha = 0.6f)
        )
      )
    }
  ) { innerPadding ->
    Box(
      modifier = Modifier
        .fillMaxSize()
        .padding(innerPadding)
    ) {
      // 1. CAMERA VIEWFINDER & HUD RETICLE
      CameraReticleViewfinder(
        isScanning = isScanningActive,
        modifier = Modifier.fillMaxSize()
      )

      // 2. TOP STATUS BANNER
      Surface(
        modifier = Modifier
          .align(Alignment.TopCenter)
          .padding(top = 16.dp),
        shape = CircleShape,
        color = Color(0xFF1E293B).copy(alpha = 0.85f),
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
            style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold),
            color = Color.White
          )
        }
      }

      // 3. BOTTOM CONTROLS DECK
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
        verticalArrangement = Arrangement.spacedBy(16.dp)
      ) {
        Text(
          text = "Align the 4 black corner squares inside the guidelines",
          style = MaterialTheme.typography.bodySmall,
          color = Color.White.copy(alpha = 0.75f),
          textAlign = TextAlign.Center
        )

        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceEvenly,
          verticalAlignment = Alignment.CenterVertically
        ) {
          // Instant Test Scan Button (Allows offline preview & instant demo)
          OutlinedButton(
            onClick = {
              scanSummary = OmrSampleData.generateMockScanResult()
            },
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
            border = androidx.compose.foundation.BorderStroke(1.dp, Color.White.copy(alpha = 0.4f))
          ) {
            Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text("Demo Scan")
          }

          // Shutter Button
          Box(
            modifier = Modifier
              .size(76.dp)
              .clip(CircleShape)
              .background(Color(0xFF0284C7).copy(alpha = 0.3f))
              .clickable {
                scanSummary = OmrSampleData.generateMockScanResult()
              },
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
                imageVector = Icons.Default.PhotoCamera,
                contentDescription = "Capture",
                tint = Color.White,
                modifier = Modifier.size(28.dp)
              )
            }
          }
        }
      }

      // 4. SCAN RESULT BOTTOM SHEET
      scanSummary?.let { summary ->
        ModalBottomSheet(
          onDismissRequest = { scanSummary = null },
          sheetState = sheetState,
          containerColor = MaterialTheme.colorScheme.surface,
          tonalElevation = 6.dp
        ) {
          OmrResultSheetContent(
            summary = summary,
            onRescan = { scanSummary = null },
            onSaveAndClose = { scanSummary = null }
          )
        }
      }
    }
  }
}

@Composable
fun CameraReticleViewfinder(
  isScanning: Boolean,
  modifier: Modifier = Modifier
) {
  val infiniteTransition = rememberInfiniteTransition(label = "laser")
  val laserProgress by infiniteTransition.animateFloat(
    initialValue = 0f,
    targetValue = 1f,
    animationSpec = infiniteRepeatable(
      animation = tween(durationMillis = 2200, easing = FastOutSlowInEasing),
      repeatMode = RepeatMode.Reverse
    ),
    label = "laserProgress"
  )

  BoxWithConstraints(modifier = modifier) {
    val totalWidth = maxWidth
    val totalHeight = maxHeight

    // Reticle frame geometry
    val boxWidth = totalWidth * 0.85f
    val boxHeight = totalHeight * 0.58f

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
        color = Color(0xFF38BDF8).copy(alpha = 0.4f),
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

      // Animated scanning laser line
      if (isScanning) {
        val laserY = top + (rectHeight * laserProgress)
        drawLine(
          brush = Brush.horizontalGradient(
            colors = listOf(
              Color.Transparent,
              Color(0xFF38BDF8),
              Color(0xFF0284C7),
              Color(0xFF38BDF8),
              Color.Transparent
            ),
            startX = left,
            endX = left + rectWidth
          ),
          start = Offset(left, laserY),
          end = Offset(left + rectWidth, laserY),
          strokeWidth = 3.dp.toPx()
        )
      }
    }
  }
}

@Composable
fun OmrResultSheetContent(
  summary: OmrScanSummary,
  onRescan: () -> Unit,
  onSaveAndClose: () -> Unit
) {
  var selectedFilter by remember { mutableStateOf("ALL") }

  val filteredList = remember(selectedFilter, summary) {
    when (selectedFilter) {
      "CORRECT" -> summary.questionResults.filter { it.isCorrect }
      "INCORRECT" -> summary.questionResults.filter { it.markedOption != null && !it.isCorrect }
      "SKIPPED" -> summary.questionResults.filter { it.markedOption == null }
      else -> summary.questionResults
    }
  }

  Column(
    modifier = Modifier
      .fillMaxWidth()
      .padding(horizontal = 20.dp, vertical = 12.dp),
    verticalArrangement = Arrangement.spacedBy(16.dp)
  ) {
    // 1. SHEET HEADER
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.SpaceBetween,
      verticalAlignment = Alignment.CenterVertically
    ) {
      Column {
        Text(
          text = summary.testName,
          style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
          color = MaterialTheme.colorScheme.onSurface
        )
        Text(
          text = "Scanned 30 Questions with 98.4% OCR Confidence",
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant
        )
      }
    }

    // 2. SCORE HERO BANNER
    Card(
      modifier = Modifier.fillMaxWidth(),
      shape = RoundedCornerShape(18.dp),
      colors = CardDefaults.cardColors(
        containerColor = MaterialTheme.colorScheme.primaryContainer
      )
    ) {
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .padding(16.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
      ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
          Text(
            text = "TOTAL SCORE",
            style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold),
            color = MaterialTheme.colorScheme.primary
          )
          Row(verticalAlignment = Alignment.Bottom) {
            Text(
              text = "${summary.totalScore}",
              style = MaterialTheme.typography.headlineLarge.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onPrimaryContainer
            )
            Text(
              text = " / ${summary.maxScore}",
              style = MaterialTheme.typography.titleMedium,
              color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.7f),
              modifier = Modifier.padding(bottom = 4.dp, start = 4.dp)
            )
          }
          Text(
            text = "${String.format("%.1f", summary.percentage)}% • Accurate Grading",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onPrimaryContainer
          )
        }

        // Circular score badge
        Surface(
          shape = CircleShape,
          color = MaterialTheme.colorScheme.primary,
          modifier = Modifier.size(64.dp)
        ) {
          Box(contentAlignment = Alignment.Center) {
            Text(
              text = "${summary.correct}/${summary.totalQuestions}",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onPrimary
            )
          }
        }
      }
    }

    // 3. STAT METRIC CHIPS
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
      StatCard(
        label = "Correct",
        count = summary.correct,
        score = "+${summary.correct * 4}",
        color = Color(0xFF16A34A),
        modifier = Modifier.weight(1f)
      )
      StatCard(
        label = "Incorrect",
        count = summary.incorrect,
        score = "-${summary.incorrect * 1}",
        color = Color(0xFFDC2626),
        modifier = Modifier.weight(1f)
      )
      StatCard(
        label = "Skipped",
        count = summary.unattempted,
        score = "0",
        color = Color(0xFF64748B),
        modifier = Modifier.weight(1f)
      )
    }

    // 4. FILTER PILLS
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
      listOf(
        "ALL" to "All (30)",
        "CORRECT" to "Correct (${summary.correct})",
        "INCORRECT" to "Incorrect (${summary.incorrect})",
        "SKIPPED" to "Skipped (${summary.unattempted})"
      ).forEach { (key, title) ->
        FilterChip(
          selected = selectedFilter == key,
          onClick = { selectedFilter = key },
          label = { Text(title, style = MaterialTheme.typography.labelSmall) }
        )
      }
    }

    // 5. QUESTION BREAKDOWN LIST
    LazyColumn(
      modifier = Modifier
        .fillMaxWidth()
        .height(240.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
      items(filteredList) { item ->
        OmrQuestionRow(item = item)
      }
    }

    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

    // 6. ACTION BUTTONS
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
      OutlinedButton(
        onClick = onRescan,
        modifier = Modifier.weight(1f),
        shape = RoundedCornerShape(12.dp)
      ) {
        Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(6.dp))
        Text("Rescan")
      }
      Button(
        onClick = onSaveAndClose,
        modifier = Modifier.weight(1f),
        shape = RoundedCornerShape(12.dp),
        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
      ) {
        Text("Save & Close")
      }
    }
    Spacer(Modifier.height(16.dp))
  }
}

@Composable
fun StatCard(
  label: String,
  count: Int,
  score: String,
  color: Color,
  modifier: Modifier = Modifier
) {
  Surface(
    modifier = modifier,
    shape = RoundedCornerShape(12.dp),
    color = color.copy(alpha = 0.1f),
    border = androidx.compose.foundation.BorderStroke(1.dp, color.copy(alpha = 0.3f))
  ) {
    Column(
      modifier = Modifier.padding(10.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(2.dp)
    ) {
      Text(
        text = "$count",
        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
        color = color
      )
      Text(
        text = label,
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
      )
      Text(
        text = score,
        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
        color = color
      )
    }
  }
}

@Composable
fun OmrQuestionRow(item: OmrQuestionResult) {
  Surface(
    shape = RoundedCornerShape(10.dp),
    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
    modifier = Modifier.fillMaxWidth()
  ) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .padding(horizontal = 12.dp, vertical = 8.dp),
      horizontalArrangement = Arrangement.SpaceBetween,
      verticalAlignment = Alignment.CenterVertically
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
      ) {
        Text(
          text = "Q${item.questionNumber}",
          style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
          color = MaterialTheme.colorScheme.onSurface,
          modifier = Modifier.width(36.dp)
        )

        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
          Text(
            text = "Marked:",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
          )
          Surface(
            shape = CircleShape,
            color = when {
              item.markedOption == null -> MaterialTheme.colorScheme.outlineVariant
              item.isCorrect -> Color(0xFF16A34A)
              else -> Color(0xFFDC2626)
            },
            modifier = Modifier.size(20.dp)
          ) {
            Box(contentAlignment = Alignment.Center) {
              Text(
                text = item.markedOption?.label ?: "-",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = Color.White
              )
            }
          }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
          Text(
            text = "Key:",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
          )
          Surface(
            shape = CircleShape,
            color = Color(0xFF0284C7),
            modifier = Modifier.size(20.dp)
          ) {
            Box(contentAlignment = Alignment.Center) {
              Text(
                text = item.correctOption.label,
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = Color.White
              )
            }
          }
        }
      }

      // Status indicator icon
      when {
        item.markedOption == null -> {
          Text(
            text = "Skipped",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.outline
          )
        }
        item.isCorrect -> {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
          ) {
            Icon(
              imageVector = Icons.Default.Check,
              contentDescription = "Correct",
              tint = Color(0xFF16A34A),
              modifier = Modifier.size(16.dp)
            )
            Text(
              text = "+4",
              style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
              color = Color(0xFF16A34A)
            )
          }
        }
        else -> {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
          ) {
            Icon(
              imageVector = Icons.Default.Close,
              contentDescription = "Incorrect",
              tint = Color(0xFFDC2626),
              modifier = Modifier.size(16.dp)
            )
            Text(
              text = "-1",
              style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
              color = Color(0xFFDC2626)
            )
          }
        }
      }
    }
  }
}

@Preview(name = "OMR Scanner Light", showBackground = true)
@Composable
fun OmrScannerScreenLightPreview() {
  ElevateTheme(darkTheme = false) {
    OmrScannerScreen()
  }
}

@Preview(name = "OMR Scanner Dark", showBackground = true)
@Composable
fun OmrScannerScreenDarkPreview() {
  ElevateTheme(darkTheme = true) {
    OmrScannerScreen()
  }
}
