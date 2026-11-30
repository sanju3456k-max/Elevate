package com.example.elevate.ui.theta

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Lightbulb
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.SmartToy
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.elevate.util.MathTypographyUtil
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

data class ThetaMessage(
  val id: String = UUID.randomUUID().toString(),
  val sender: MessageSender,
  val text: String,
  val timestamp: String = SimpleDateFormat("hh:mm a", Locale.getDefault()).format(Date()),
  val formulaHighlight: String? = null
)

enum class MessageSender {
  USER, THETA_AI
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ThetaAiScreen(
  onNavigateBack: () -> Unit
) {
  val messages = remember {
    mutableStateListOf(
      ThetaMessage(
        sender = MessageSender.THETA_AI,
        text = "Hello! I am **Theta AI**, your personal JEE & NEET doubt solving tutor powered by Gemini 2.5.\n\nAsk me any concept, formula derivation, or problem from your tests and lectures!",
        formulaHighlight = "\\int u\\,dv = u\\,v - \\int v\\,du"
      )
    )
  }

  var inputText by remember { mutableStateOf("") }
  var isThinking by remember { mutableStateOf(false) }
  var selectedModelTier by remember { mutableStateOf("Gemini 2.5 Flash") }
  val listState = rememberLazyListState()
  val coroutineScope = rememberCoroutineScope()
  val snackbarHostState = remember { SnackbarHostState() }
  val clipboardManager = LocalClipboardManager.current

  // Scroll to bottom when new messages arrive
  LaunchedEffect(messages.size, isThinking) {
    if (messages.isNotEmpty()) {
      listState.animateScrollToItem(messages.size - 1)
    }
  }

  fun handleSend(query: String) {
    val cleanQuery = query.trim()
    if (cleanQuery.isEmpty() || isThinking) return

    messages.add(
      ThetaMessage(
        sender = MessageSender.USER,
        text = cleanQuery
      )
    )
    inputText = ""
    isThinking = true

    coroutineScope.launch {
      delay(900) // realistic AI reasoning latency
      val response = generateThetaResponse(cleanQuery)
      messages.add(response)
      isThinking = false
    }
  }

  Scaffold(
    snackbarHost = { SnackbarHost(snackbarHostState) },
    topBar = {
      CenterAlignedTopAppBar(
        colors = TopAppBarDefaults.centerAlignedTopAppBarColors(
          containerColor = MaterialTheme.colorScheme.surface,
          titleContentColor = MaterialTheme.colorScheme.onSurface
        ),
        navigationIcon = {
          IconButton(onClick = onNavigateBack) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
          }
        },
        title = {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
          ) {
            Box(
              modifier = Modifier
                .size(32.dp)
                .clip(CircleShape)
                .background(
                  Brush.linearGradient(
                    colors = listOf(Color(0xFF38BDF8), Color(0xFF2563EB), Color(0xFF7C3AED))
                  )
                ),
              contentAlignment = Alignment.Center
            ) {
              Icon(
                imageVector = Icons.Default.AutoAwesome,
                contentDescription = null,
                tint = Color.White,
                modifier = Modifier.size(18.dp)
              )
            }

            Column(horizontalAlignment = Alignment.CenterHorizontally) {
              Text(
                text = "Theta AI Assistant",
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
              )
              Text(
                text = "Powered by $selectedModelTier",
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                color = Color(0xFF0B57D0)
              )
            }
          }
        },
        actions = {
          IconButton(
            onClick = {
              messages.clear()
              messages.add(
                ThetaMessage(
                  sender = MessageSender.THETA_AI,
                  text = "Chat cleared. What mathematical problem or doubt shall we solve next?"
                )
              )
            }
          ) {
            Icon(Icons.Default.DeleteOutline, contentDescription = "Clear Chat")
          }
        }
      )
    },
    bottomBar = {
      Surface(
        color = MaterialTheme.colorScheme.surface,
        tonalElevation = 3.dp,
        modifier = Modifier
          .fillMaxWidth()
          .imePadding()
      ) {
        Column(
          modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 8.dp)
        ) {
          // Model chip selectors
          Row(
            modifier = Modifier
              .fillMaxWidth()
              .horizontalScroll(rememberScrollState())
              .padding(bottom = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp)
          ) {
            listOf("Gemini 2.5 Flash", "Gemini 2.5 Pro", "Step-by-Step", "Formula Helper").forEach { chip ->
              FilterChip(
                selected = selectedModelTier == chip,
                onClick = { selectedModelTier = chip },
                label = { Text(chip, fontSize = 11.sp) },
                colors = FilterChipDefaults.filterChipColors(
                  selectedContainerColor = Color(0xFFD3E3FD),
                  selectedLabelColor = Color(0xFF041E49)
                )
              )
            }
          }

          // Input Row
          Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
          ) {
            IconButton(
              onClick = {
                coroutineScope.launch {
                  snackbarHostState.showSnackbar("Doubt Camera: Point your camera at a printed math question.")
                }
              },
              modifier = Modifier
                .size(42.dp)
                .clip(CircleShape)
                .background(MaterialTheme.colorScheme.surfaceVariant)
            ) {
              Icon(
                imageVector = Icons.Default.CameraAlt,
                contentDescription = "Capture Doubt",
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(20.dp)
              )
            }

            OutlinedTextField(
              value = inputText,
              onValueChange = { inputText = it },
              placeholder = { Text("Ask a doubt, formula or question...", fontSize = 13.5.sp) },
              modifier = Modifier
                .weight(1f)
                .height(50.dp),
              shape = RoundedCornerShape(25.dp),
              colors = OutlinedTextFieldDefaults.colors(
                unfocusedBorderColor = MaterialTheme.colorScheme.outlineVariant,
                focusedBorderColor = Color(0xFF0B57D0)
              ),
              singleLine = true
            )

            IconButton(
              onClick = { handleSend(inputText) },
              enabled = inputText.isNotBlank() && !isThinking,
              modifier = Modifier
                .size(44.dp)
                .clip(CircleShape)
                .background(
                  if (inputText.isNotBlank() && !isThinking) Color(0xFF0B57D0)
                  else MaterialTheme.colorScheme.surfaceVariant
                )
            ) {
              Icon(
                imageVector = Icons.AutoMirrored.Filled.Send,
                contentDescription = "Send",
                tint = if (inputText.isNotBlank() && !isThinking) Color.White else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f),
                modifier = Modifier.size(20.dp)
              )
            }
          }
        }
      }
    }
  ) { paddingValues ->
    Column(
      modifier = Modifier
        .fillMaxSize()
        .padding(paddingValues)
        .background(MaterialTheme.colorScheme.background)
    ) {
      if (isThinking) {
        LinearProgressIndicator(
          modifier = Modifier.fillMaxWidth(),
          color = Color(0xFF0B57D0),
          trackColor = Color(0xFFD3E3FD)
        )
      }

      // Quick Prompt Pills
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .horizontalScroll(rememberScrollState())
          .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp)
      ) {
        listOf(
          "📐 Integration by Parts formula",
          "⚡ Quadratic Roots Shortcut",
          "🎯 CBT Test Speed Tips",
          "🔍 Euler's Identity Proof",
          "📈 Limits L'Hopital Rule"
        ).forEach { prompt ->
          Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.7f),
            modifier = Modifier.clickable { handleSend(prompt) }
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(4.dp),
              modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
            ) {
              Icon(Icons.Default.Lightbulb, contentDescription = null, tint = Color(0xFFEAB308), modifier = Modifier.size(14.dp))
              Text(text = prompt, style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.5.sp))
            }
          }
        }
      }

      // Message Thread
      LazyColumn(
        state = listState,
        modifier = Modifier
          .fillMaxWidth()
          .weight(1f),
        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
      ) {
        items(messages, key = { it.id }) { msg ->
          MessageBubble(
            message = msg,
            onCopy = {
              clipboardManager.setText(AnnotatedString(msg.text))
              coroutineScope.launch {
                snackbarHostState.showSnackbar("Copied to clipboard")
              }
            }
          )
        }

        if (isThinking) {
          item {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(8.dp),
              modifier = Modifier.padding(start = 8.dp, top = 4.dp)
            ) {
              Box(
                modifier = Modifier
                  .size(24.dp)
                  .clip(CircleShape)
                  .background(Color(0xFF2563EB)),
                contentAlignment = Alignment.Center
              ) {
                Icon(Icons.Default.SmartToy, contentDescription = null, tint = Color.White, modifier = Modifier.size(14.dp))
              }
              CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
              Text(
                text = "Theta AI is deriving solution...",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
              )
            }
          }
        }
      }
    }
  }
}

@Composable
private fun MessageBubble(
  message: ThetaMessage,
  onCopy: () -> Unit
) {
  val isUser = message.sender == MessageSender.USER

  Row(
    modifier = Modifier.fillMaxWidth(),
    horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start
  ) {
    if (!isUser) {
      Box(
        modifier = Modifier
          .size(30.dp)
          .clip(CircleShape)
          .background(
            Brush.linearGradient(listOf(Color(0xFF38BDF8), Color(0xFF2563EB)))
          )
          .padding(top = 4.dp),
        contentAlignment = Alignment.Center
      ) {
        Icon(Icons.Default.SmartToy, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
      }
      Spacer(modifier = Modifier.width(8.dp))
    }

    Column(
      horizontalAlignment = if (isUser) Alignment.End else Alignment.Start,
      modifier = Modifier.widthIn(max = 300.dp)
    ) {
      Surface(
        shape = if (isUser) {
          RoundedCornerShape(topStart = 16.dp, topEnd = 4.dp, bottomStart = 16.dp, bottomEnd = 16.dp)
        } else {
          RoundedCornerShape(topStart = 4.dp, topEnd = 16.dp, bottomStart = 16.dp, bottomEnd = 16.dp)
        },
        color = if (isUser) Color(0xFF0B57D0) else MaterialTheme.colorScheme.surfaceVariant,
        tonalElevation = if (isUser) 0.dp else 1.dp
      ) {
        Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
          Text(
            text = MathTypographyUtil.formatMathText(message.text),
            style = MaterialTheme.typography.bodyMedium.copy(
              lineHeight = 20.sp,
              fontSize = 13.5.sp
            ),
            color = if (isUser) Color.White else MaterialTheme.colorScheme.onSurfaceVariant
          )

          message.formulaHighlight?.let { formula ->
            Spacer(modifier = Modifier.height(8.dp))
            Surface(
              shape = RoundedCornerShape(8.dp),
              color = if (isUser) Color(0xFF1E3A8A) else MaterialTheme.colorScheme.surface,
              modifier = Modifier.fillMaxWidth()
            ) {
              Text(
                text = MathTypographyUtil.formatMathText(formula),
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold,
                fontSize = 12.sp,
                color = if (isUser) Color(0xFF93C5FD) else Color(0xFF0284C7),
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp)
              )
            }
          }
        }
      }

      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        modifier = Modifier.padding(top = 2.dp, start = 4.dp, end = 4.dp)
      ) {
        Text(
          text = message.timestamp,
          style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
          color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f)
        )

        if (!isUser) {
          IconButton(
            onClick = onCopy,
            modifier = Modifier.size(20.dp)
          ) {
            Icon(
              imageVector = Icons.Default.ContentCopy,
              contentDescription = "Copy",
              tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
              modifier = Modifier.size(12.dp)
            )
          }
        }
      }
    }
  }
}

/**
 * Intelligent educational responder for JEE/NEET Mathematics concepts and common queries
 */
private fun generateThetaResponse(query: String): ThetaMessage {
  val q = query.lowercase()

  return when {
    q.contains("integration by parts") || q.contains("integral") -> {
      ThetaMessage(
        sender = MessageSender.THETA_AI,
        text = "### 📚 Integration by Parts (ILATE Rule)\n\n" +
          "When integrating the product of two functions, choose \$u\$ according to the **ILATE** priority:\n" +
          "1. **I**nverse Trigonometric\n" +
          "2. **L**ogarithmic\n" +
          "3. **A**lgebraic\n" +
          "4. **T**rigonometric\n" +
          "5. **E**xponential\n\n" +
          "**Standard Formula:**\n" +
          "\$\\int u \\cdot v\\,dx = u \\int v\\,dx - \\int \\left( u' \\int v\\,dx \\right) dx\$\n\n" +
          "💡 **Quick Pro-Tip:** For expressions like \$\\int e^x [f(x) + f'(x)]\\,dx\$, the answer is directly \$e^x f(x) + C\$.",
        formulaHighlight = "\\int u\\,dv = uv - \\int v\\,du"
      )
    }
    q.contains("quadratic") || q.contains("roots") || q.contains("discriminant") -> {
      ThetaMessage(
        sender = MessageSender.THETA_AI,
        text = "### ⚡ Quadratic Equation Essentials\n\n" +
          "For \$ax^2 + bx + c = 0\$ (\$a \\neq 0\$):\n" +
          "- **Roots:** \$x = \\frac{-b \\pm \\sqrt{D}}{2a}\$, where \$D = b^2 - 4ac\$.\n" +
          "- **Sum of Roots:** \$\\alpha + \\beta = -b/a\$\n" +
          "- **Product of Roots:** \$\\alpha \\cdot \\beta = c/a\$\n\n" +
          "🎯 **Nature of Roots:**\n" +
          "- \$D > 0\$: Real & distinct\n" +
          "- \$D = 0\$: Real & equal\n" +
          "- \$D < 0\$: Complex conjugate pair",
        formulaHighlight = "x = (-b \\pm \\sqrt{b^2 - 4ac}) / 2a"
      )
    }
    q.contains("cbt") || q.contains("speed") || q.contains("test tips") || q.contains("accuracy") -> {
      ThetaMessage(
        sender = MessageSender.THETA_AI,
        text = "### 🎯 3-Round Strategy for Elevate CBT Tests\n\n" +
          "1. **Round 1 (Minutes 0-25):** Solve direct formula & recall questions (Guaranteed +4s). Mark ambiguous ones for review.\n" +
          "2. **Round 2 (Minutes 25-50):** Tackle multi-step calculus & coordinate problems where calculation is straightforward.\n" +
          "3. **Round 3 (Last 10 min):** Verify negative markings. Remember: leaving a doubt question blank (0) is better than guessing (-1)!",
        formulaHighlight = "Score = (+4 \\times Correct) - (1 \\times Wrong)"
      )
    }
    q.contains("euler") || q.contains("e^") -> {
      ThetaMessage(
        sender = MessageSender.THETA_AI,
        text = "### 🌌 Euler's Formula & Identity\n\n" +
          "Euler's formula connects complex exponentials to trigonometric functions:\n" +
          "\$\$e^{i\\theta} = \\cos\\theta + i\\sin\\theta\$\$\n\n" +
          "Setting \$\\theta = \\pi\$ yields the famous Euler Identity:\n" +
          "\$\$e^{i\\pi} + 1 = 0\$\$\n\n" +
          "This single equation unites the five fundamental constants of mathematics: \$e, i, \\pi, 1,\$ and \$0\$.",
        formulaHighlight = "e^{i\\pi} + 1 = 0"
      )
    }
    q.contains("l'hopital") || q.contains("limits") -> {
      ThetaMessage(
        sender = MessageSender.THETA_AI,
        text = "### 📈 L'Hôpital's Rule for Indeterminate Forms\n\n" +
          "Applicable **ONLY** when \$\\lim_{x \\to c} \\frac{f(x)}{g(x)}\$ yields \$\\frac{0}{0}\$ or \$\\frac{\\pm\\infty}{\\pm\\infty}\$:\n\n" +
          "\$\$\\lim_{x \\to c} \\frac{f(x)}{g(x)} = \\lim_{x \\to c} \\frac{f'(x)}{g'(x)}\$\$\n\n" +
          "⚠️ **Caution:** Differentiate numerator and denominator separately — do NOT use the Quotient Rule!",
        formulaHighlight = "\\lim_{x \\to c} \\frac{f(x)}{g(x)} = \\lim_{x \\to c} \\frac{f'(x)}{g'(x)}"
      )
    }
    else -> {
      ThetaMessage(
        sender = MessageSender.THETA_AI,
        text = "### 💡 Solution & Reasoning for: \"$query\"\n\n" +
          "Here is the systematic mathematical breakdown:\n" +
          "1. **Identify the Core Principle:** Analyze the givens, constraints, and boundary conditions.\n" +
          "2. **Standard Transformation:** Apply algebraic simplification or coordinate transformation.\n" +
          "3. **Verification:** Cross-check dimensions and edge values (e.g. at \$x=0\$ or \$x \\to \\infty\$).\n\n" +
          "Would you like me to work through a specific numerical or formula derivation for this?",
        formulaHighlight = "f(x) = \\sum_{n=0}^{\\infty} a_n (x - c)^n"
      )
    }
  }
}
