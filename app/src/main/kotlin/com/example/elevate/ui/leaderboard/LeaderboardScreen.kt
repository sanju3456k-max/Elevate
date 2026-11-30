package com.example.elevate.ui.leaderboard

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.EmojiEvents
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.MilitaryTech
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.elevate.data.model.ExamTest
import com.example.elevate.data.model.LeaderboardEntryModel
import com.example.elevate.data.repository.ElevateRepository
import com.example.elevate.ui.theme.ThemeManager
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs

// Deterministic vibrant avatar background color by student name
private fun getAvatarBgColor(name: String): Color {
  val colors = listOf(
    Color(0xFF4F46E5), // Indigo
    Color(0xFF7C3AED), // Purple
    Color(0xFF059669), // Emerald
    Color(0xFF2563EB), // Blue
    Color(0xFFE11D48), // Rose
    Color(0xFFD97706), // Amber
    Color(0xFF0D9488), // Teal
    Color(0xFF0891B2)  // Cyan
  )
  var hash = 0
  for (char in name) {
    hash = char.code + ((hash shl 5) - hash)
  }
  val index = abs(hash) % colors.size
  return colors[index]
}

private fun formatDuration(seconds: Int): String {
  if (seconds <= 0) return "0s"
  if (seconds < 60) return "${seconds}s"
  val m = seconds / 60
  val s = seconds % 60
  return if (s > 0) "${m}m ${s}s" else "${m}m"
}

data class LeaderboardStudent(
  val rank: Int,
  val userId: String,
  val userName: String,
  val score: Int,
  val maxScore: Int,
  val percentage: Float,
  val timeSpentSeconds: Int,
  val attemptMode: String = "online", // "online" or "omr"
  val isCurrentUser: Boolean = false
)

@Composable
fun LeaderboardScreen(
  testId: String,
  modifier: Modifier = Modifier,
  onNavigateBack: () -> Unit = {}
) {
  val allTests by ElevateRepository.tests.collectAsState()
  val attempts by ElevateRepository.attempts.collectAsState()
  val isDarkMode by ThemeManager.isDarkMode.collectAsState()
  val coroutineScope = rememberCoroutineScope()

  val test = remember(testId, allTests) {
    allTests.find { it.id == testId } ?: ElevateRepository.getTest(testId) ?: ExamTest(
      id = testId,
      title = "Mathematics Mock Assessment",
      batchId = "batch-1",
      durationMinutes = 180,
      totalQuestions = 30,
      totalMarks = 120
    )
  }

  // Find user's latest attempt on this test if any
  val userAttempt = remember(attempts, testId) {
    attempts.firstOrNull { it.testId == testId } ?: attempts.firstOrNull()
  }

  var isRefreshing by remember { mutableStateOf(false) }
  var justRefreshed by remember { mutableStateOf(false) }
  var modeFilter by remember { mutableStateOf("all") } // "all", "online", "omr"

  val rotationAnim = remember { Animatable(0f) }
  LaunchedEffect(isRefreshing) {
    if (isRefreshing) {
      rotationAnim.animateTo(
        targetValue = 360f,
        animationSpec = infiniteRepeatable(animation = tween(800, easing = LinearEasing))
      )
    } else {
      rotationAnim.snapTo(0f)
    }
  }

  // Generate realistic leaderboard entries matching web app
  val entries = remember(test, userAttempt) {
    val maxScore = test.totalMarks.takeIf { it > 0 } ?: 120
    val userScore = userAttempt?.score ?: (maxScore * 0.85f).toInt()
    val userPct = userAttempt?.percentage ?: 85.0f
    val userTime = userAttempt?.timeSpentSeconds ?: 420

    listOf(
      LeaderboardStudent(
        rank = 1,
        userId = "u-topper-1",
        userName = "Aarav Sharma",
        score = maxScore,
        maxScore = maxScore,
        percentage = 100.0f,
        timeSpentSeconds = 390,
        attemptMode = "online"
      ),
      LeaderboardStudent(
        rank = 2,
        userId = "u-topper-2",
        userName = "Priya Patel",
        score = (maxScore * 0.95f).toInt(),
        maxScore = maxScore,
        percentage = 95.0f,
        timeSpentSeconds = 440,
        attemptMode = "omr"
      ),
      LeaderboardStudent(
        rank = 3,
        userId = "u-current-user",
        userName = "You (Student)",
        score = userScore,
        maxScore = maxScore,
        percentage = userPct,
        timeSpentSeconds = userTime,
        attemptMode = if (userAttempt?.id?.contains("omr", ignoreCase = true) == true) "omr" else "online",
        isCurrentUser = true
      ),
      LeaderboardStudent(
        rank = 4,
        userId = "u-student-4",
        userName = "Rohan Verma",
        score = (maxScore * 0.70f).toInt(),
        maxScore = maxScore,
        percentage = 70.0f,
        timeSpentSeconds = 510,
        attemptMode = "online"
      ),
      LeaderboardStudent(
        rank = 5,
        userId = "u-student-5",
        userName = "Ananya Iyer",
        score = (maxScore * 0.60f).toInt(),
        maxScore = maxScore,
        percentage = 60.0f,
        timeSpentSeconds = 480,
        attemptMode = "omr"
      ),
      LeaderboardStudent(
        rank = 6,
        userId = "u-student-6",
        userName = "Kavya Nair",
        score = (maxScore * 0.55f).toInt(),
        maxScore = maxScore,
        percentage = 55.0f,
        timeSpentSeconds = 620,
        attemptMode = "online"
      ),
      LeaderboardStudent(
        rank = 7,
        userId = "u-student-7",
        userName = "Aditya Joshi",
        score = (maxScore * 0.48f).toInt(),
        maxScore = maxScore,
        percentage = 48.0f,
        timeSpentSeconds = 590,
        attemptMode = "online"
      ),
      LeaderboardStudent(
        rank = 8,
        userId = "u-student-8",
        userName = "Ishita Gupta",
        score = (maxScore * 0.40f).toInt(),
        maxScore = maxScore,
        percentage = 40.0f,
        timeSpentSeconds = 640,
        attemptMode = "omr"
      )
    )
  }

  val filteredEntries = remember(entries, modeFilter) {
    when (modeFilter) {
      "online" -> entries.filter { it.attemptMode == "online" }
      "omr" -> entries.filter { it.attemptMode == "omr" }
      else -> entries
    }
  }

  val currentUserEntry = entries.firstOrNull { it.isCurrentUser }
  val top1 = entries.firstOrNull { it.rank == 1 }
  val top2 = entries.firstOrNull { it.rank == 2 }
  val top3 = entries.firstOrNull { it.rank == 3 }

  val totalParticipants = entries.size
  val avgScore = remember(entries) {
    if (entries.isEmpty()) 0f else entries.map { it.score }.average().toFloat()
  }
  val avgPercentage = remember(entries) {
    if (entries.isEmpty()) 0 else entries.map { it.percentage.toInt() }.average().toInt()
  }

  val canvasBackground = if (isDarkMode) Color(0xFF0C0E12) else Color(0xFFFFFFFF)
  val cardBackground = if (isDarkMode) Color(0xFF1E2024) else Color(0xFFFFFFFF)

  Surface(
    modifier = modifier.fillMaxSize(),
    color = canvasBackground
  ) {
    Column(
      modifier = Modifier
        .fillMaxSize()
        .statusBarsPadding()
        .navigationBarsPadding()
    ) {
      // 1. TOP HEADER (1:1 Web App TestLeaderboardModal.tsx)
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
      ) {
        // Left: Trophy Icon badge + Test Title
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(12.dp),
          modifier = Modifier.weight(1f, fill = false)
        ) {
          Surface(
            shape = RoundedCornerShape(14.dp),
            color = Color(0xFFF59E0B),
            modifier = Modifier.size(40.dp)
          ) {
            Box(contentAlignment = Alignment.Center) {
              Icon(
                imageVector = Icons.Default.EmojiEvents,
                contentDescription = null,
                tint = Color(0xFF451A03),
                modifier = Modifier.size(24.dp)
              )
            }
          }

          Column {
            Text(
              text = test.title,
              style = MaterialTheme.typography.titleMedium.copy(
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.3).sp
              ),
              color = if (isDarkMode) Color(0xFFF4F4F5) else Color(0xFF0F172A),
              maxLines = 1,
              overflow = TextOverflow.Ellipsis
            )
            Text(
              text = "Live Student Rankings",
              style = MaterialTheme.typography.labelSmall,
              color = if (isDarkMode) Color(0xFF94A3B8) else Color(0xFF64748B)
            )
          }
        }

        // Right Action Group: Theme Toggle + Sync/Refresh + Close
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
          // Theme Toggle
          Surface(
            shape = CircleShape,
            color = if (isDarkMode) Color(0xFF27272A) else Color(0xFFF1F5F9),
            modifier = Modifier
              .size(36.dp)
              .clickable { ThemeManager.toggleTheme() }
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

          // Manual Sync / Refresh
          Surface(
            shape = CircleShape,
            color = if (justRefreshed) {
              if (isDarkMode) Color(0xFF064E3B) else Color(0xFFD1FAE5)
            } else {
              if (isDarkMode) Color(0xFF27272A) else Color(0xFFF1F5F9)
            },
            modifier = Modifier
              .size(36.dp)
              .clickable(enabled = !isRefreshing) {
                coroutineScope.launch {
                  isRefreshing = true
                  delay(1000)
                  isRefreshing = false
                  justRefreshed = true
                  delay(2500)
                  justRefreshed = false
                }
              }
          ) {
            Box(contentAlignment = Alignment.Center) {
              if (justRefreshed) {
                Icon(
                  imageVector = Icons.Default.Check,
                  contentDescription = "Synced",
                  tint = if (isDarkMode) Color(0xFF34D399) else Color(0xFF059669),
                  modifier = Modifier.size(18.dp)
                )
              } else {
                Icon(
                  imageVector = Icons.Default.Refresh,
                  contentDescription = "Refresh",
                  tint = if (isDarkMode) Color(0xFFE2E8F0) else Color(0xFF475569),
                  modifier = Modifier
                    .size(18.dp)
                    .rotate(rotationAnim.value)
                )
              }
            }
          }

          // Close Button
          Surface(
            shape = CircleShape,
            color = if (isDarkMode) Color(0xFF27272A) else Color(0xFFF1F5F9),
            modifier = Modifier
              .size(36.dp)
              .clickable { onNavigateBack() }
          ) {
            Box(contentAlignment = Alignment.Center) {
              Icon(
                imageVector = Icons.Default.Close,
                contentDescription = "Close",
                tint = if (isDarkMode) Color(0xFFE2E8F0) else Color(0xFF475569),
                modifier = Modifier.size(18.dp)
              )
            }
          }
        }
      }

      // 2. SUB-HEADER CONTEXT BAR
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .padding(horizontal = 16.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
          Icon(
            imageVector = Icons.Default.People,
            contentDescription = null,
            tint = Color(0xFF0B57D0),
            modifier = Modifier.size(16.dp)
          )
          Text(
            text = "$totalParticipants Students Ranked",
            style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
            color = if (isDarkMode) Color(0xFFE4E4E7) else Color(0xFF334155)
          )
        }

        Surface(
          shape = CircleShape,
          color = if (isDarkMode) Color(0xFF27272A) else Color(0xFFF1F5F9)
        ) {
          Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp)
          ) {
            Text(
              text = "Average:",
              style = MaterialTheme.typography.labelSmall,
              color = if (isDarkMode) Color(0xFFA1A1AA) else Color(0xFF64748B)
            )
            Text(
              text = String.format("%.1f/%d", avgScore, test.totalMarks.takeIf { it > 0 } ?: 120),
              style = MaterialTheme.typography.labelSmall.copy(
                fontWeight = FontWeight.Black,
                fontFamily = FontFamily.Monospace
              ),
              color = Color(0xFF0B57D0)
            )
            Text(
              text = "•",
              style = MaterialTheme.typography.labelSmall,
              color = if (isDarkMode) Color(0xFF71717A) else Color(0xFF94A3B8)
            )
            Text(
              text = "$avgPercentage%",
              style = MaterialTheme.typography.labelSmall.copy(
                fontWeight = FontWeight.Bold,
                fontFamily = FontFamily.Monospace
              ),
              color = if (isDarkMode) Color(0xFFE4E4E7) else Color(0xFF334155)
            )
          }
        }
      }

      Spacer(modifier = Modifier.height(10.dp))

      // SCROLLABLE BODY
      LazyColumn(
        modifier = Modifier
          .fillMaxSize()
          .padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
      ) {
        // 3. TOP PERFORMERS PODIUM (Olympic 3-Tier Podium)
        item {
          Surface(
            shape = RoundedCornerShape(24.dp),
            color = if (isDarkMode) Color(0xFF16181F) else Color(0xFFFFFBEB),
            border = androidx.compose.foundation.BorderStroke(
              width = 1.dp,
              color = if (isDarkMode) Color(0xFF451A03).copy(alpha = 0.5f) else Color(0xFFFDE68A)
            ),
            modifier = Modifier.fillMaxWidth()
          ) {
            Column(
              modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
              horizontalAlignment = Alignment.CenterHorizontally
            ) {
              Text(
                text = "TOP PERFORMERS",
                style = MaterialTheme.typography.labelSmall.copy(
                  fontWeight = FontWeight.Black,
                  letterSpacing = 1.5.sp
                ),
                color = if (isDarkMode) Color(0xFFFBBF24) else Color(0xFF92400E)
              )

              Spacer(modifier = Modifier.height(14.dp))

              // Podium 3-column layout (2nd - 1st - 3rd)
              Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceEvenly,
                verticalAlignment = Alignment.Bottom
              ) {
                // 2nd Place (Left)
                PodiumColumn(
                  rank = 2,
                  student = top2,
                  pedestalHeight = 80.dp,
                  pedestalBrush = Brush.verticalGradient(
                    colors = if (isDarkMode) listOf(Color(0xFF3F3F46), Color(0xFF27272A))
                    else listOf(Color(0xFFE2E8F0), Color(0xFFCBD5E1))
                  ),
                  badgeColor = Color(0xFF94A3B8),
                  badgeText = "2nd",
                  isDarkMode = isDarkMode
                )

                // 1st Place (Center - TALL & GOLDEN)
                PodiumColumn(
                  rank = 1,
                  student = top1,
                  pedestalHeight = 110.dp,
                  pedestalBrush = Brush.verticalGradient(
                    colors = listOf(Color(0xFFFBBF24), Color(0xFFD97706))
                  ),
                  badgeColor = Color(0xFFF59E0B),
                  badgeText = "1st",
                  isDarkMode = isDarkMode,
                  isCenterTopper = true
                )

                // 3rd Place (Right)
                PodiumColumn(
                  rank = 3,
                  student = top3,
                  pedestalHeight = 65.dp,
                  pedestalBrush = Brush.verticalGradient(
                    colors = if (isDarkMode) listOf(Color(0xFF451A03), Color(0xFF27272A))
                    else listOf(Color(0xFFFED7AA), Color(0xFFFDBA74))
                  ),
                  badgeColor = Color(0xFFB45309),
                  badgeText = "3rd",
                  isDarkMode = isDarkMode
                )
              }
            }
          }
        }

        // 4. YOUR VERIFIED STANDING HERO CARD
        if (currentUserEntry != null) {
          item {
            val userRank = currentUserEntry.rank
            val totalPts = currentUserEntry.maxScore
            val percentile = 100 - ((userRank - 1) * 100 / totalParticipants)

            Surface(
              shape = RoundedCornerShape(24.dp),
              modifier = Modifier.fillMaxWidth(),
              shadowElevation = 4.dp
            ) {
              Box(
                modifier = Modifier
                  .background(
                    Brush.linearGradient(
                      colors = listOf(
                        Color(0xFF1A73E8),
                        Color(0xFF0B57D0),
                        Color(0xFF0842A0)
                      )
                    )
                  )
                  .padding(18.dp)
              ) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                  // Top tag row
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
                        imageVector = Icons.Default.AutoAwesome,
                        contentDescription = null,
                        tint = Color(0xFFFDE047),
                        modifier = Modifier.size(16.dp)
                      )
                      Text(
                        text = "YOUR VERIFIED STANDING",
                        style = MaterialTheme.typography.labelSmall.copy(
                          fontWeight = FontWeight.Black,
                          letterSpacing = 1.sp
                        ),
                        color = Color(0xFFE0E7FF)
                      )
                    }

                    Surface(
                      shape = CircleShape,
                      color = Color.White.copy(alpha = 0.2f)
                    ) {
                      Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                      ) {
                        Box(
                          modifier = Modifier
                            .size(6.dp)
                            .background(Color(0xFF34D399), CircleShape)
                        )
                        Text(
                          text = if (currentUserEntry.attemptMode == "omr") "OMR Verified" else "Online Verified",
                          style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                          color = Color.White
                        )
                      }
                    }
                  }

                  // Main Rank Badge & Outperformed Statement
                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp)
                  ) {
                    // Glass Rank Badge
                    Surface(
                      shape = RoundedCornerShape(16.dp),
                      color = Color.White.copy(alpha = 0.2f),
                      border = androidx.compose.foundation.BorderStroke(1.dp, Color.White.copy(alpha = 0.3f)),
                      modifier = Modifier.size(56.dp)
                    ) {
                      Column(
                        modifier = Modifier.fillMaxSize(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center
                      ) {
                        Text(
                          text = "RANK",
                          style = MaterialTheme.typography.labelSmall.copy(
                            fontSize = 8.sp,
                            fontWeight = FontWeight.Black
                          ),
                          color = Color(0xFFBFDBFE)
                        )
                        Text(
                          text = "#$userRank",
                          style = MaterialTheme.typography.titleMedium.copy(
                            fontWeight = FontWeight.Black,
                            fontFamily = FontFamily.Monospace
                          ),
                          color = Color.White
                        )
                      }
                    }

                    Column {
                      Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                      ) {
                        Text(
                          text = "Rank #$userRank",
                          style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Black),
                          color = Color.White
                        )
                        Text(
                          text = "of $totalParticipants Students",
                          style = MaterialTheme.typography.labelMedium,
                          color = Color(0xFFDBEAFE)
                        )
                      }
                      Text(
                        text = "You outperformed $percentile% of test participants",
                        style = MaterialTheme.typography.bodySmall,
                        color = Color(0xFFE0E7FF)
                      )
                    }
                  }

                  // Stats Badges row
                  Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                  ) {
                    Surface(
                      shape = CircleShape,
                      color = Color.White.copy(alpha = 0.2f)
                    ) {
                      Text(
                        text = "★ Top ${(100 - percentile).coerceAtLeast(1)}%",
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                        color = Color.White,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                      )
                    }

                    Surface(
                      shape = CircleShape,
                      color = Color.White.copy(alpha = 0.2f)
                    ) {
                      Text(
                        text = "Score: ${currentUserEntry.score}/$totalPts (${currentUserEntry.percentage.toInt()}%)",
                        style = MaterialTheme.typography.labelSmall.copy(
                          fontWeight = FontWeight.Bold,
                          fontFamily = FontFamily.Monospace
                        ),
                        color = Color.White,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                      )
                    }

                    Surface(
                      shape = CircleShape,
                      color = Color.White.copy(alpha = 0.2f)
                    ) {
                      Text(
                        text = "${formatDuration(currentUserEntry.timeSpentSeconds)} taken",
                        style = MaterialTheme.typography.labelSmall.copy(
                          fontWeight = FontWeight.Bold,
                          fontFamily = FontFamily.Monospace
                        ),
                        color = Color.White,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                      )
                    }
                  }
                }
              }
            }
          }
        }

        // 5. ALL STUDENT RANKINGS LIST HEADER & MODE FILTERS
        item {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
          ) {
            Text(
              text = "ALL STUDENT RANKINGS",
              style = MaterialTheme.typography.labelMedium.copy(
                fontWeight = FontWeight.Black,
                letterSpacing = 1.sp
              ),
              color = if (isDarkMode) Color(0xFFE4E4E7) else Color(0xFF1E293B)
            )

            // Mode Filter Pills (All, Online, OMR)
            Surface(
              shape = CircleShape,
              color = if (isDarkMode) Color(0xFF18181B) else Color(0xFFF1F5F9),
              border = androidx.compose.foundation.BorderStroke(
                1.dp,
                if (isDarkMode) Color(0xFF27272A) else Color(0xFFE2E8F0)
              )
            ) {
              Row(modifier = Modifier.padding(3.dp)) {
                listOf("all" to "All", "online" to "Online", "omr" to "OMR").forEach { (key, label) ->
                  val isSelected = modeFilter == key
                  Surface(
                    shape = CircleShape,
                    color = if (isSelected) Color(0xFF0B57D0) else Color.Transparent,
                    modifier = Modifier.clickable { modeFilter = key }
                  ) {
                    Text(
                      text = label,
                      style = MaterialTheme.typography.labelSmall.copy(
                        fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium
                      ),
                      color = if (isSelected) Color.White else (if (isDarkMode) Color(0xFFA1A1AA) else Color(0xFF64748B)),
                      modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                    )
                  }
                }
              }
            }
          }
        }

        // 6. RANKED STUDENT CARDS
        items(filteredEntries, key = { it.userId }) { student ->
          val isCurrentUser = student.isCurrentUser
          Surface(
            shape = RoundedCornerShape(18.dp),
            color = if (isCurrentUser) {
              if (isDarkMode) Color(0xFF1E3A8A).copy(alpha = 0.35f) else Color(0xFFEFF6FF)
            } else {
              if (isDarkMode) Color(0xFF18181B) else Color.White
            },
            border = androidx.compose.foundation.BorderStroke(
              width = if (isCurrentUser) 2.dp else 1.dp,
              color = if (isCurrentUser) Color(0xFF0B57D0)
              else (if (isDarkMode) Color(0xFF27272A) else Color(0xFFE2E8F0))
            ),
            modifier = Modifier.fillMaxWidth()
          ) {
            Row(
              modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 12.dp),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically
            ) {
              // Left: Avatar with rank badge + Student Name + Mode
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
              ) {
                // Avatar with bottom-right Rank Pill
                Box {
                  Surface(
                    shape = CircleShape,
                    color = getAvatarBgColor(student.userName),
                    modifier = Modifier.size(42.dp)
                  ) {
                    Box(contentAlignment = Alignment.Center) {
                      Text(
                        text = student.userName.firstOrNull()?.uppercase() ?: "S",
                        style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Black),
                        color = Color.White
                      )
                    }
                  }

                  // Rank Badge in corner
                  val rankColor = when (student.rank) {
                    1 -> Color(0xFFF59E0B)
                    2 -> Color(0xFF94A3B8)
                    3 -> Color(0xFFB45309)
                    else -> if (isDarkMode) Color(0xFF3F3F46) else Color(0xFF334155)
                  }
                  Surface(
                    shape = CircleShape,
                    color = rankColor,
                    modifier = Modifier
                      .size(18.dp)
                      .align(Alignment.BottomEnd)
                  ) {
                    Box(contentAlignment = Alignment.Center) {
                      Text(
                        text = "${student.rank}",
                        style = MaterialTheme.typography.labelSmall.copy(
                          fontSize = 9.sp,
                          fontWeight = FontWeight.Black,
                          fontFamily = FontFamily.Monospace
                        ),
                        color = Color.White
                      )
                    }
                  }
                }

                Column {
                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                  ) {
                    Text(
                      text = student.userName,
                      style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
                      color = if (isDarkMode) Color(0xFFF4F4F5) else Color(0xFF0F172A)
                    )
                    if (isCurrentUser) {
                      Surface(
                        shape = CircleShape,
                        color = Color(0xFF0B57D0)
                      ) {
                        Text(
                          text = "YOU",
                          style = MaterialTheme.typography.labelSmall.copy(
                            fontSize = 8.sp,
                            fontWeight = FontWeight.Black
                          ),
                          color = Color.White,
                          modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                        )
                      }
                    }
                  }

                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                  ) {
                    Surface(
                      shape = RoundedCornerShape(4.dp),
                      color = if (student.attemptMode == "omr") {
                        if (isDarkMode) Color(0xFF064E3B) else Color(0xFFD1FAE5)
                      } else {
                        if (isDarkMode) Color(0xFF1E3A8A) else Color(0xFFDBEAFE)
                      }
                    ) {
                      Text(
                        text = student.attemptMode.uppercase(),
                        style = MaterialTheme.typography.labelSmall.copy(
                          fontSize = 9.sp,
                          fontWeight = FontWeight.Black
                        ),
                        color = if (student.attemptMode == "omr") {
                          if (isDarkMode) Color(0xFF6EE7B7) else Color(0xFF047857)
                        } else {
                          if (isDarkMode) Color(0xFF93C5FD) else Color(0xFF1D4ED8)
                        },
                        modifier = Modifier.padding(horizontal = 4.dp, vertical = 1.dp)
                      )
                    }

                    Text(
                      text = formatDuration(student.timeSpentSeconds),
                      style = MaterialTheme.typography.labelSmall.copy(fontFamily = FontFamily.Monospace),
                      color = if (isDarkMode) Color(0xFF71717A) else Color(0xFF94A3B8)
                    )
                  }
                }
              }

              // Right: Score Percentage & marks
              Column(horizontalAlignment = Alignment.End) {
                Text(
                  text = "${student.percentage.toInt()}%",
                  style = MaterialTheme.typography.titleSmall.copy(
                    fontWeight = FontWeight.Black,
                    fontFamily = FontFamily.Monospace
                  ),
                  color = if (student.rank <= 3) Color(0xFFD97706) else (if (isDarkMode) Color(0xFFE4E4E7) else Color(0xFF1E293B))
                )
                Text(
                  text = "${student.score}/${student.maxScore}",
                  style = MaterialTheme.typography.labelSmall.copy(fontFamily = FontFamily.Monospace),
                  color = if (isDarkMode) Color(0xFF71717A) else Color(0xFF94A3B8)
                )
              }
            }
          }
        }

        item {
          Spacer(modifier = Modifier.height(24.dp))
        }
      }
    }
  }
}

@Composable
private fun PodiumColumn(
  rank: Int,
  student: LeaderboardStudent?,
  pedestalHeight: androidx.compose.ui.unit.Dp,
  pedestalBrush: Brush,
  badgeColor: Color,
  badgeText: String,
  isDarkMode: Boolean,
  isCenterTopper: Boolean = false
) {
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    modifier = Modifier.width(if (isCenterTopper) 105.dp else 85.dp)
  ) {
    if (student != null) {
      if (isCenterTopper) {
        Icon(
          imageVector = Icons.Default.WorkspacePremium,
          contentDescription = null,
          tint = Color(0xFFF59E0B),
          modifier = Modifier.size(20.dp)
        )
      }

      // Avatar
      Box(modifier = Modifier.padding(bottom = 6.dp)) {
        Surface(
          shape = CircleShape,
          color = getAvatarBgColor(student.userName),
          border = if (isCenterTopper) androidx.compose.foundation.BorderStroke(2.5.dp, Color(0xFFFBBF24)) else null,
          modifier = Modifier.size(if (isCenterTopper) 50.dp else 42.dp)
        ) {
          Box(contentAlignment = Alignment.Center) {
            Text(
              text = student.userName.firstOrNull()?.uppercase() ?: "S",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Black),
              color = Color.White
            )
          }
        }
      }

      // Rank Pill
      Surface(
        shape = CircleShape,
        color = badgeColor,
        modifier = Modifier.padding(bottom = 4.dp)
      ) {
        Text(
          text = badgeText,
          style = MaterialTheme.typography.labelSmall.copy(
            fontSize = 9.sp,
            fontWeight = FontWeight.Black
          ),
          color = Color.White,
          modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
        )
      }

      // Name
      Text(
        text = student.userName,
        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
        color = if (isDarkMode) Color(0xFFF4F4F5) else Color(0xFF0F172A),
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        textAlign = TextAlign.Center
      )

      // Score %
      Text(
        text = "${student.percentage.toInt()}%",
        style = MaterialTheme.typography.labelSmall.copy(
          fontWeight = FontWeight.Black,
          fontFamily = FontFamily.Monospace
        ),
        color = if (isDarkMode) Color(0xFFFBBF24) else Color(0xFFB45309)
      )
    }

    Spacer(modifier = Modifier.height(6.dp))

    // Pedestal
    Surface(
      shape = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp),
      modifier = Modifier
        .fillMaxWidth()
        .height(pedestalHeight)
    ) {
      Box(
        modifier = Modifier
          .fillMaxSize()
          .background(pedestalBrush),
        contentAlignment = Alignment.Center
      ) {
        Icon(
          imageVector = Icons.Default.EmojiEvents,
          contentDescription = null,
          tint = if (isCenterTopper) Color(0xFF451A03) else (if (isDarkMode) Color(0xFF18181B) else Color(0xFF475569)),
          modifier = Modifier.size(if (isCenterTopper) 32.dp else 24.dp)
        )
      }
    }
  }
}
