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
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Save
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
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
fun TestCreatorStudioScreen(
  modifier: Modifier = Modifier,
  onNavigateBack: () -> Unit = {},
  onTestSaved: (String) -> Unit = {}
) {
  var testTitle by remember { mutableStateOf("Custom Math Mock Test") }
  var durationMinutes by remember { mutableIntStateOf(45) }
  var topic by remember { mutableStateOf("Calculus & Algebra") }

  // Question editing state
  var promptText by remember { mutableStateOf("Evaluate the standard limit expression:") }
  var mathLatex by remember { mutableStateOf("\\lim_{x \\to 0} \\frac{\\sin(3x)}{x}") }
  var optA by remember { mutableStateOf("3") }
  var optB by remember { mutableStateOf("1") }
  var optC by remember { mutableStateOf("0") }
  var optD by remember { mutableStateOf("\\frac{1}{3}") }
  var correctIndex by remember { mutableIntStateOf(0) }
  var explanation by remember { mutableStateOf("Multiply numerator and denominator by 3: 3 * sin(3x)/(3x) = 3 * 1 = 3.") }
  var shortcutTip by remember { mutableStateOf("For small angles, sin(kx) ~ kx.") }

  val questions = remember {
    mutableStateListOf<MathQuestion>(
      MathQuestion(
        id = "custom-q-01",
        questionNumber = 1,
        section = "Calculus & Algebra",
        type = QuestionType.SINGLE_CHOICE,
        promptText = promptText,
        mathLatex = mathLatex,
        options = listOf(optA, optB, optC, optD),
        correctOptionIndex = correctIndex,
        positiveMarks = 4,
        negativeMarks = 1,
        explanationLatex = explanation,
        shortcutTip = shortcutTip
      )
    )
  }

  Scaffold(
    modifier = modifier.fillMaxSize(),
    topBar = {
      CenterAlignedTopAppBar(
        title = {
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
              text = "Test Creator Studio",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
            )
            Text(
              text = "${questions.size} Questions Configured",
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
        actions = {
          IconButton(onClick = {
            val newTestId = "test-custom-${System.currentTimeMillis()}"
            val newTest = ExamTest(
              id = newTestId,
              title = testTitle.ifBlank { "Custom Practice Test" },
              batchId = "batch-zenith-2026",
              durationMinutes = durationMinutes,
              totalQuestions = questions.size,
              totalMarks = questions.size * 4,
              questions = questions.toList()
            )
            ElevateRepository.saveCustomTest(newTest)
            onTestSaved(newTestId)
          }) {
            Icon(Icons.Default.Save, contentDescription = "Save Test", tint = MaterialTheme.colorScheme.primary)
          }
        },
        colors = TopAppBarDefaults.centerAlignedTopAppBarColors(containerColor = MaterialTheme.colorScheme.surface)
      )
    }
  ) { innerPadding ->
    LazyColumn(
      modifier = Modifier
        .fillMaxSize()
        .background(MaterialTheme.colorScheme.background)
        .padding(innerPadding)
        .padding(horizontal = 16.dp, vertical = 12.dp),
      verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
      // 1. TEST METADATA CARD
      item {
        Card(
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(16.dp),
          colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
        ) {
          Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
          ) {
            Text(
              text = "Test Settings",
              style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.primary
            )
            OutlinedTextField(
              value = testTitle,
              onValueChange = { testTitle = it },
              label = { Text("Test Title") },
              modifier = Modifier.fillMaxWidth(),
              shape = RoundedCornerShape(12.dp)
            )
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
              OutlinedTextField(
                value = "$durationMinutes",
                onValueChange = { durationMinutes = it.toIntOrNull() ?: 45 },
                label = { Text("Duration (Mins)") },
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(12.dp)
              )
              OutlinedTextField(
                value = topic,
                onValueChange = { topic = it },
                label = { Text("Subject Topic") },
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(12.dp)
              )
            }
          }
        }
      }

      // 2. QUESTION EDITOR SECTION
      item {
        Text(
          text = "Add / Edit Question",
          style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
          color = MaterialTheme.colorScheme.onBackground
        )
      }

      item {
        Card(
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(16.dp),
          colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
        ) {
          Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
          ) {
            OutlinedTextField(
              value = promptText,
              onValueChange = { promptText = it },
              label = { Text("Question Prompt") },
              modifier = Modifier.fillMaxWidth(),
              shape = RoundedCornerShape(12.dp)
            )

            OutlinedTextField(
              value = mathLatex,
              onValueChange = { mathLatex = it },
              label = { Text("KaTeX / LaTeX Math Formula") },
              modifier = Modifier.fillMaxWidth(),
              shape = RoundedCornerShape(12.dp)
            )

            // Live LaTeX Preview Pill
            Surface(
              modifier = Modifier.fillMaxWidth(),
              shape = RoundedCornerShape(10.dp),
              color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.5f)
            ) {
              Row(
                modifier = Modifier.padding(10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
              ) {
                Icon(Icons.Default.Visibility, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(16.dp))
                Text(
                  text = "Preview: $mathLatex",
                  style = MaterialTheme.typography.bodySmall.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace),
                  color = MaterialTheme.colorScheme.primary
                )
              }
            }

            // Options A, B, C, D
            Text(
              text = "Options & Correct Key",
              style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold)
            )

            listOf(
              Triple(0, "A", optA) to { v: String -> optA = v },
              Triple(1, "B", optB) to { v: String -> optB = v },
              Triple(2, "C", optC) to { v: String -> optC = v },
              Triple(3, "D", optD) to { v: String -> optD = v }
            ).forEach { (meta, setter) ->
              val (idx, label, currentVal) = meta
              Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
              ) {
                RadioButton(
                  selected = correctIndex == idx,
                  onClick = { correctIndex = idx }
                )
                OutlinedTextField(
                  value = currentVal,
                  onValueChange = setter,
                  label = { Text("Option $label") },
                  modifier = Modifier.weight(1f),
                  shape = RoundedCornerShape(10.dp)
                )
              }
            }

            OutlinedTextField(
              value = explanation,
              onValueChange = { explanation = it },
              label = { Text("Step-by-Step Derivation Explanation") },
              modifier = Modifier.fillMaxWidth(),
              shape = RoundedCornerShape(12.dp)
            )

            OutlinedTextField(
              value = shortcutTip,
              onValueChange = { shortcutTip = it },
              label = { Text("Faculty Shortcut Tip") },
              modifier = Modifier.fillMaxWidth(),
              shape = RoundedCornerShape(12.dp)
            )

            Button(
              onClick = {
                val newQ = MathQuestion(
                  id = "custom-q-${System.currentTimeMillis()}",
                  questionNumber = questions.size + 1,
                  section = topic,
                  type = QuestionType.SINGLE_CHOICE,
                  promptText = promptText,
                  mathLatex = mathLatex,
                  options = listOf(optA, optB, optC, optD),
                  correctOptionIndex = correctIndex,
                  positiveMarks = 4,
                  negativeMarks = 1,
                  explanationLatex = explanation,
                  shortcutTip = shortcutTip
                )
                questions.add(newQ)
                promptText = "Evaluate the next math problem:"
                mathLatex = "\\int x e^x \\, dx"
                optA = "e^x(x - 1) + C"
                optB = "e^x(x + 1) + C"
                optC = "x e^x + C"
                optD = "e^x + C"
                correctIndex = 0
              },
              modifier = Modifier.fillMaxWidth(),
              shape = RoundedCornerShape(12.dp),
              colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
            ) {
              Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(18.dp))
              Spacer(Modifier.width(6.dp))
              Text("Add Question to Test")
            }
          }
        }
      }

      // 3. CONFIGURED QUESTIONS LIST
      item {
        Text(
          text = "Configured Questions (${questions.size})",
          style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
          color = MaterialTheme.colorScheme.onBackground
        )
      }

      itemsIndexed(questions) { index, item ->
        Card(
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(14.dp),
          colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
        ) {
          Row(
            modifier = Modifier
              .fillMaxWidth()
              .padding(14.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
          ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
              Text(
                text = "Q${index + 1}: ${item.promptText}",
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold)
              )
              Text(
                text = item.mathLatex,
                style = MaterialTheme.typography.bodySmall.copy(
                  fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace,
                  color = MaterialTheme.colorScheme.primary
                )
              )
              Text(
                text = "Key: Option ${listOf("A", "B", "C", "D").getOrNull(item.correctOptionIndex)} (+4 / -1)",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
              )
            }
            if (questions.size > 1) {
              IconButton(onClick = { questions.removeAt(index) }) {
                Icon(Icons.Default.Delete, contentDescription = "Delete", tint = MaterialTheme.colorScheme.error)
              }
            }
          }
        }
      }
    }
  }
}

@Preview(name = "Test Creator Light", showBackground = true)
@Composable
fun TestCreatorStudioScreenLightPreview() {
  ElevateTheme(darkTheme = false) {
    TestCreatorStudioScreen()
  }
}
