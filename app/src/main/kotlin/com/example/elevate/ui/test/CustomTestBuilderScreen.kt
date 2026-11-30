package com.example.elevate.ui.test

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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.filled.Monitor
import androidx.compose.material.icons.filled.Save
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.elevate.data.model.ExamTest
import com.example.elevate.data.model.MathQuestion
import com.example.elevate.data.model.QuestionType
import com.example.elevate.data.repository.ElevateRepository
import com.example.elevate.ui.theme.ElevateTheme

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CustomTestBuilderScreen(
  modifier: Modifier = Modifier,
  onNavigateBack: () -> Unit = {},
  onStartCbtTest: (String) -> Unit = {},
  onStartOmrTest: (String) -> Unit = {}
) {
  val existingTests by ElevateRepository.tests.collectAsState()
  val allAvailableQuestions = remember(existingTests) {
    existingTests.flatMap { it.questions }.distinctBy { it.id }
  }

  var customTitle by remember { mutableStateOf("Custom Revision Drill") }
  var durationMinutes by remember { mutableIntStateOf(15) }
  var selectedCategoryFilter by remember { mutableStateOf("ALL") }

  // Map of question id -> Boolean (is selected)
  val selectedQuestionIds = remember {
    mutableStateMapOf<String, Boolean>().apply {
      // Pre-select first 3 questions
      allAvailableQuestions.take(3).forEach { put(it.id, true) }
    }
  }

  val selectedCount = selectedQuestionIds.count { it.value }

  // Automatically update duration (1 min per question unless manually edited)
  LaunchedEffect(selectedCount) {
    if (selectedCount > 0) {
      durationMinutes = selectedCount * 3
    }
  }

  val filteredPool = remember(selectedCategoryFilter, allAvailableQuestions) {
    when (selectedCategoryFilter) {
      "CALCULUS" -> allAvailableQuestions.filter { it.section.contains("Calculus", ignoreCase = true) }
      "GEOMETRY" -> allAvailableQuestions.filter { it.section.contains("Geometry", ignoreCase = true) }
      "VECTORS" -> allAvailableQuestions.filter { it.section.contains("Vector", ignoreCase = true) }
      else -> allAvailableQuestions
    }
  }

  Scaffold(
    modifier = modifier.fillMaxSize(),
    topBar = {
      CenterAlignedTopAppBar(
        title = {
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
              text = "Custom Test Builder",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
            )
            Text(
              text = "$selectedCount Questions Selected • ${durationMinutes}m",
              style = MaterialTheme.typography.labelSmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant
            )
          }
        },
        navigationIcon = {
          IconButton(onClick = onNavigateBack) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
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
        .padding(horizontal = 16.dp, vertical = 12.dp),
      verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
      // 1. CONFIGURATION HEADER CARD
      Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
      ) {
        Column(
          modifier = Modifier.padding(14.dp),
          verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
          OutlinedTextField(
            value = customTitle,
            onValueChange = { customTitle = it },
            label = { Text("Custom Test Title") },
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp)
          )

          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
          ) {
            Surface(
              shape = RoundedCornerShape(8.dp),
              color = MaterialTheme.colorScheme.primaryContainer
            ) {
              Text(
                text = "$selectedCount Questions Selected",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = MaterialTheme.colorScheme.onPrimaryContainer,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
              )
            }
            Text(
              text = "Time Limit: ${durationMinutes}m",
              style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold),
              color = MaterialTheme.colorScheme.primary
            )
          }
        }
      }

      // 2. TOPIC FILTER CHIPS
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp)
      ) {
        listOf(
          "ALL" to "All (${allAvailableQuestions.size})",
          "CALCULUS" to "Calculus",
          "GEOMETRY" to "Geometry",
          "VECTORS" to "Vectors"
        ).forEach { (key, title) ->
          FilterChip(
            selected = selectedCategoryFilter == key,
            onClick = { selectedCategoryFilter = key },
            label = { Text(title, style = MaterialTheme.typography.labelSmall) }
          )
        }
      }

      // 3. SELECTABLE QUESTIONS LIST
      LazyColumn(
        modifier = Modifier
          .fillMaxWidth()
          .weight(1f),
        verticalArrangement = Arrangement.spacedBy(10.dp)
      ) {
        itemsIndexed(filteredPool) { idx, q ->
          val isChecked = selectedQuestionIds[q.id] ?: false

          Card(
            modifier = Modifier
              .fillMaxWidth()
              .clickable { selectedQuestionIds[q.id] = !isChecked },
            shape = RoundedCornerShape(14.dp),
            colors = CardDefaults.cardColors(
              containerColor = if (isChecked) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.35f)
              else MaterialTheme.colorScheme.surface
            ),
            border = if (isChecked) androidx.compose.foundation.BorderStroke(1.5.dp, MaterialTheme.colorScheme.primary) else null
          ) {
            Row(
              modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
              verticalAlignment = Alignment.Top,
              horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
              Checkbox(
                checked = isChecked,
                onCheckedChange = { selectedQuestionIds[q.id] = it }
              )
              Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(4.dp)
              ) {
                Row(
                  modifier = Modifier.fillMaxWidth(),
                  horizontalArrangement = Arrangement.SpaceBetween
                ) {
                  Text(
                    text = "Q${idx + 1} • ${q.section}",
                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                    color = MaterialTheme.colorScheme.primary
                  )
                  Text("+4 / -1 Marks", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }

                Text(
                  text = q.promptText,
                  style = MaterialTheme.typography.bodySmall,
                  color = MaterialTheme.colorScheme.onSurface
                )

                Surface(
                  shape = RoundedCornerShape(8.dp),
                  color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                  modifier = Modifier.fillMaxWidth()
                ) {
                  Text(
                    text = q.mathLatex,
                    style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold),
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(8.dp)
                  )
                }
              }
            }
          }
        }
      }

      // 4. ACTION BAR (Start Online CBT vs Start OMR Exam vs Save)
      val saveAndGetTestId = {
        val selectedQuestions = allAvailableQuestions.filter { selectedQuestionIds[it.id] == true }
        val newTestId = "custom-test-${System.currentTimeMillis()}"
        val newTest = ExamTest(
          id = newTestId,
          title = customTitle.ifBlank { "Custom Test" },
          batchId = "batch-zenith-2026",
          durationMinutes = durationMinutes,
          totalQuestions = selectedQuestions.size,
          totalMarks = selectedQuestions.size * 4,
          questions = selectedQuestions
        )
        ElevateRepository.saveCustomTest(newTest)
        newTestId
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp)
      ) {
        OutlinedButton(
          onClick = {
            if (selectedCount > 0) {
              val testId = saveAndGetTestId()
              onStartOmrTest(testId)
            }
          },
          enabled = selectedCount > 0,
          shape = RoundedCornerShape(12.dp),
          modifier = Modifier.weight(1f)
        ) {
          Icon(Icons.Default.CameraAlt, contentDescription = null, modifier = Modifier.size(16.dp))
          Spacer(Modifier.width(4.dp))
          Text("OMR Mode", fontSize = 12.sp)
        }

        Button(
          onClick = {
            if (selectedCount > 0) {
              val testId = saveAndGetTestId()
              onStartCbtTest(testId)
            }
          },
          enabled = selectedCount > 0,
          shape = RoundedCornerShape(12.dp),
          modifier = Modifier.weight(1f),
          colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
        ) {
          Icon(Icons.Default.Monitor, contentDescription = null, modifier = Modifier.size(16.dp))
          Spacer(Modifier.width(4.dp))
          Text("Start CBT", fontSize = 12.sp)
        }
      }
    }
  }
}

@Preview(name = "Custom Test Builder Light", showBackground = true)
@Composable
fun CustomTestBuilderScreenLightPreview() {
  ElevateTheme(darkTheme = false) {
    CustomTestBuilderScreen()
  }
}
