package com.example.elevate.ui.batch

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.automirrored.filled.HelpOutline
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Campaign
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.PlayCircleOutline
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.example.elevate.data.model.Batch
import com.example.elevate.data.model.Chapter
import com.example.elevate.data.model.ExamTest
import com.example.elevate.data.model.Lecture
import com.example.elevate.data.repository.ElevateRepository
import com.example.elevate.ui.auth.GoogleSignInDialog
import com.example.elevate.ui.test.AttemptModeDialog
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BatchDetailScreen(
  batchId: String,
  onBack: () -> Unit,
  onPlayLecture: (String, String) -> Unit,
  onOpenTest: (String) -> Unit = {},
  onOpenOmrTest: (String) -> Unit = {},
  modifier: Modifier = Modifier
) {
  // Trigger real-time Firestore sync for this batch's subcollections
  LaunchedEffect(batchId) {
    ElevateRepository.fetchCurriculumForBatch(batchId)
  }

  val batches by ElevateRepository.batches.collectAsState()
  val allChapters by ElevateRepository.chapters.collectAsState()
  val allLectures by ElevateRepository.lectures.collectAsState()
  val enrolledIds by ElevateRepository.enrolledBatchIds.collectAsState()
  val allTests by ElevateRepository.tests.collectAsState()

  val batch = batches.find { it.id == batchId } ?: Batch(
    id = batchId,
    title = "Coaching Batch",
    tagline = "Curriculum, video lectures, and verified study notes",
    instructor = "Elevate Faculty"
  )

  val isMaster = ElevateRepository.isMasterAdmin()
  val isGuest = ElevateRepository.isGuestUser()
  val isRosterEnrolled = enrolledIds.contains(batchId)
  val isEnrolled = isMaster || isRosterEnrolled
  val hasFullAccess = isEnrolled || (batch.isPublished && !batch.isPrivateRosterOnly && batch.allowGuestAccess)

  val chapters = allChapters.filter { it.batchId == batchId }
  val lectures = allLectures.filter { it.batchId == batchId }
  val batchTests = allTests.filter { it.batchId == batchId }

  var selectedTab by remember { mutableIntStateOf(0) }
  val tabs = listOf("Lectures", "Notes & DPP", "Mock Tests", "Notices")

  var testForAttemptModal by remember { mutableStateOf<ExamTest?>(null) }
  var showSignInDialog by remember { mutableStateOf(false) }
  var accessInfoDialogMessage by remember { mutableStateOf<String?>(null) }
  val snackbarHostState = remember { SnackbarHostState() }
  val scope = rememberCoroutineScope()

  if (showSignInDialog) {
    GoogleSignInDialog(
      onDismiss = { showSignInDialog = false },
      onSignInSuccess = { showSignInDialog = false }
    )
  }

  accessInfoDialogMessage?.let { msg ->
    AlertDialog(
      onDismissRequest = { accessInfoDialogMessage = null },
      title = { Text("Batch Admission Notice", fontWeight = FontWeight.Bold) },
      text = { Text(msg) },
      confirmButton = {
        TextButton(onClick = { accessInfoDialogMessage = null }) {
          Text("Understood")
        }
      }
    )
  }

  testForAttemptModal?.let { t ->
    AttemptModeDialog(
      testTitle = t.title,
      questionCount = t.totalQuestions,
      onDismiss = { testForAttemptModal = null },
      onSelectOnlineCbt = {
        testForAttemptModal = null
        onOpenTest(t.id)
      },
      onSelectOmrMode = {
        testForAttemptModal = null
        onOpenOmrTest(t.id)
      }
    )
  }

  Scaffold(
    modifier = modifier,
    snackbarHost = { SnackbarHost(snackbarHostState) },
    topBar = {
      TopAppBar(
        title = {
          Text(
            text = batch.title,
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
          )
        },
        navigationIcon = {
          IconButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
          }
        },
        actions = {
          IconButton(onClick = { /* Share */ }) {
            Icon(Icons.Default.Share, contentDescription = "Share")
          }
        },
        colors = TopAppBarDefaults.topAppBarColors(
          containerColor = MaterialTheme.colorScheme.surface,
          titleContentColor = MaterialTheme.colorScheme.onSurface
        )
      )
    }
  ) { innerPadding ->
    Column(
      modifier = Modifier
        .fillMaxSize()
        .background(MaterialTheme.colorScheme.background)
        .padding(innerPadding)
    ) {
      // 1. HERO BANNER CARD
      ElevatedCard(
        modifier = Modifier
          .fillMaxWidth()
          .padding(horizontal = 14.dp, vertical = 10.dp),
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface)
      ) {
        Column {
          // Banner Image (16:9)
          Box(
            modifier = Modifier
              .fillMaxWidth()
              .aspectRatio(16f / 9f)
              .background(
                Brush.linearGradient(
                  colors = listOf(Color(0xFF1E293B), Color(0xFF0F172A))
                )
              )
          ) {
            if (batch.bannerUrl.isNotEmpty() || batch.thumbnailUrl.isNotEmpty()) {
              AsyncImage(
                model = batch.bannerUrl.ifEmpty { batch.thumbnailUrl },
                contentDescription = batch.title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
              )
            }

            // Top Badges
            Row(
              modifier = Modifier
                .fillMaxWidth()
                .padding(10.dp),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically
            ) {
              Surface(
                shape = RoundedCornerShape(8.dp),
                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.9f)
              ) {
                Text(
                  text = batch.category.ifEmpty { "Batch #01" },
                  fontSize = 10.sp,
                  fontWeight = FontWeight.Bold,
                  color = MaterialTheme.colorScheme.onSurface,
                  modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                )
              }

              if (!batch.isPublished) {
                Surface(
                  shape = RoundedCornerShape(8.dp),
                  color = Color(0xFFDC2626).copy(alpha = 0.9f)
                ) {
                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(3.dp),
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                  ) {
                    Icon(Icons.Default.Lock, contentDescription = null, tint = Color.White, modifier = Modifier.size(11.dp))
                    Text("Draft Course", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = Color.White)
                  }
                }
              } else if (batch.isPrivateRosterOnly) {
                Surface(
                  shape = RoundedCornerShape(8.dp),
                  color = Color(0xFF475569).copy(alpha = 0.9f)
                ) {
                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(3.dp),
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                  ) {
                    Icon(Icons.Default.Lock, contentDescription = null, tint = Color.White, modifier = Modifier.size(11.dp))
                    Text("Roster Only", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = Color.White)
                  }
                }
              } else if (batch.allowGuestAccess) {
                Surface(
                  shape = RoundedCornerShape(8.dp),
                  color = Color(0xFF16A34A).copy(alpha = 0.9f)
                ) {
                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(3.dp),
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                  ) {
                    Icon(Icons.Default.AutoAwesome, contentDescription = null, tint = Color.White, modifier = Modifier.size(11.dp))
                    Text("Guest Pass", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = Color.White)
                  }
                }
              } else {
                Surface(
                  shape = RoundedCornerShape(8.dp),
                  color = Color(0xFF2563EB).copy(alpha = 0.9f)
                ) {
                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(3.dp),
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                  ) {
                    Icon(Icons.Default.Lock, contentDescription = null, tint = Color.White, modifier = Modifier.size(11.dp))
                    Text("Official Admission", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = Color.White)
                  }
                }
              }
            }

            // Bottom Rating Overlay
            Surface(
              shape = CircleShape,
              color = Color.Black.copy(alpha = 0.7f),
              modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(10.dp)
            ) {
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
              ) {
                Icon(Icons.Default.Star, contentDescription = null, tint = Color(0xFFFBBF24), modifier = Modifier.size(12.dp))
                Text("${batch.rating}", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
              }
            }
          }

          // Batch Meta Column
          Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
          ) {
            Text(
              text = batch.title,
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onSurface
            )

            if (batch.tagline.isNotEmpty()) {
              Text(
                text = batch.tagline,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
              )
            }

            // Faculty Row
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(10.dp),
              modifier = Modifier.padding(top = 4.dp)
            ) {
              Box(
                modifier = Modifier
                  .size(32.dp)
                  .clip(CircleShape)
                  .background(MaterialTheme.colorScheme.primaryContainer),
                contentAlignment = Alignment.Center
              ) {
                Text(
                  text = batch.instructor.take(1).uppercase(),
                  fontSize = 14.sp,
                  fontWeight = FontWeight.Bold,
                  color = MaterialTheme.colorScheme.onPrimaryContainer
                )
              }
              Column {
                Text(
                  text = batch.instructor,
                  style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                  color = MaterialTheme.colorScheme.onSurface
                )
                Text(
                  text = batch.facultyDesignation,
                  style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                  color = MaterialTheme.colorScheme.onSurfaceVariant
                )
              }
            }

            // Enrollment Status & Action Button
            Row(
              modifier = Modifier
                .fillMaxWidth()
                .padding(top = 8.dp),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically
            ) {
              if (isMaster) {
                Surface(
                  shape = RoundedCornerShape(8.dp),
                  color = Color(0xFFF3E8FF)
                ) {
                  Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                  ) {
                    Icon(
                      Icons.Default.CheckCircle,
                      contentDescription = null,
                      tint = Color(0xFF9333EA),
                      modifier = Modifier.size(14.dp)
                    )
                    Text(
                      "Master Faculty Access",
                      fontSize = 11.sp,
                      fontWeight = FontWeight.Bold,
                      color = Color(0xFF7E22CE)
                    )
                  }
                }

                Surface(
                  shape = RoundedCornerShape(10.dp),
                  color = Color(0xFFEDE9FE)
                ) {
                  Text(
                    text = "Full Access",
                    style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                    color = Color(0xFF6B21A8),
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                  )
                }
              } else if (isRosterEnrolled) {
                Surface(
                  shape = RoundedCornerShape(8.dp),
                  color = Color(0xFFDCFCE7)
                ) {
                  Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                  ) {
                    Icon(
                      Icons.Default.CheckCircle,
                      contentDescription = null,
                      tint = Color(0xFF16A34A),
                      modifier = Modifier.size(14.dp)
                    )
                    Text(
                      "Enrolled • Active",
                      fontSize = 11.sp,
                      fontWeight = FontWeight.Bold,
                      color = Color(0xFF166534)
                    )
                  }
                }

                Button(
                  onClick = { ElevateRepository.unenrollBatch(batchId) },
                  shape = RoundedCornerShape(10.dp),
                  colors = ButtonDefaults.outlinedButtonColors(),
                  contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp, vertical = 6.dp)
                ) {
                  Text(
                    text = "Leave Batch",
                    style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold)
                  )
                }
              } else if (batch.allowGuestAccess) {
                Surface(
                  shape = RoundedCornerShape(8.dp),
                  color = MaterialTheme.colorScheme.primaryContainer
                ) {
                  Text(
                    text = if (isGuest) "Free Guest Pass Eligible" else "Free Enrollment",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
                  )
                }

                Button(
                  onClick = {
                    ElevateRepository.enrollBatch(batchId) { success, msg ->
                      scope.launch { snackbarHostState.showSnackbar(msg) }
                    }
                  },
                  shape = RoundedCornerShape(10.dp),
                  colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary),
                  contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp, vertical = 6.dp)
                ) {
                  Text(
                    text = if (isGuest) "Activate Free Pass" else "Enroll in Batch",
                    style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold)
                  )
                }
              } else {
                Surface(
                  shape = RoundedCornerShape(8.dp),
                  color = Color(0xFFFEF3C7)
                ) {
                  Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                  ) {
                    Icon(
                      Icons.Default.Lock,
                      contentDescription = null,
                      tint = Color(0xFFD97706),
                      modifier = Modifier.size(14.dp)
                    )
                    Text(
                      "Roster Required",
                      fontSize = 11.sp,
                      fontWeight = FontWeight.Bold,
                      color = Color(0xFF92400E)
                    )
                  }
                }

                Button(
                  onClick = {
                    if (isGuest) {
                      showSignInDialog = true
                    } else {
                      accessInfoDialogMessage = "Direct self-enrollment is locked for \"${batch.title}\". Admission is managed on the official batch roster. Please contact your faculty or coaching administration to enroll."
                    }
                  },
                  shape = RoundedCornerShape(10.dp),
                  colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFD97706)),
                  contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 14.dp, vertical = 6.dp)
                ) {
                  Text(
                    text = if (isGuest) "Sign In to Enroll" else "Admission Info",
                    style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold, color = Color.White)
                  )
                }
              }
            }
          }
        }
      }

      // Guest Mode / Roster Notification Banner
      if (isGuest && batch.allowGuestAccess && !isRosterEnrolled) {
        Surface(
          shape = RoundedCornerShape(14.dp),
          color = Color(0xFFF0FDF4),
          modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 4.dp)
            .clickable { showSignInDialog = true }
        ) {
          Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
          ) {
            Icon(Icons.Default.AutoAwesome, contentDescription = null, tint = Color(0xFF16A34A), modifier = Modifier.size(20.dp))
            Column(modifier = Modifier.weight(1f)) {
              Text(
                "Exploring in Guest Mode",
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = Color(0xFF166534)
              )
              Text(
                "Activate your Free Guest Pass to study, or sign in with Google to sync cloud progress and test analytics.",
                fontSize = 10.5.sp,
                color = Color(0xFF15803D)
              )
            }
            Text(
              "Sign In",
              fontSize = 11.sp,
              fontWeight = FontWeight.Bold,
              color = Color(0xFF166534)
            )
          }
        }
      } else if (isGuest && !batch.allowGuestAccess) {
        Surface(
          shape = RoundedCornerShape(14.dp),
          color = Color(0xFFFFFBEB),
          modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 4.dp)
            .clickable { showSignInDialog = true }
        ) {
          Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
          ) {
            Icon(Icons.Default.Lock, contentDescription = null, tint = Color(0xFFD97706), modifier = Modifier.size(20.dp))
            Column(modifier = Modifier.weight(1f)) {
              Text(
                "Official Roster Required",
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                color = Color(0xFF92400E)
              )
              Text(
                "Guest access is not permitted for this course. Please sign in with your student account.",
                fontSize = 10.5.sp,
                color = Color(0xFFB45309)
              )
            }
            Text(
              "Sign In",
              fontSize = 11.sp,
              fontWeight = FontWeight.Bold,
              color = Color(0xFF92400E)
            )
          }
        }
      }

      // 2. TABS: Lectures, Notes & DPP, Mock Tests, Notices
      PrimaryTabRow(
        selectedTabIndex = selectedTab,
        containerColor = MaterialTheme.colorScheme.surface,
        contentColor = MaterialTheme.colorScheme.primary
      ) {
        tabs.forEachIndexed { index, title ->
          Tab(
            selected = selectedTab == index,
            onClick = { selectedTab = index },
            text = {
              Text(
                text = title,
                style = MaterialTheme.typography.labelMedium.copy(
                  fontWeight = if (selectedTab == index) FontWeight.Bold else FontWeight.Medium
                )
              )
            }
          )
        }
      }

      // 3. TAB CONTENT
      Box(
        modifier = Modifier
          .fillMaxSize()
          .verticalScroll(rememberScrollState())
          .padding(14.dp)
      ) {
        when (selectedTab) {
          0 -> {
            // TAB 0: LECTURES & CHAPTER CURRICULUM
            LecturesTabContent(
              chapters = chapters,
              lectures = lectures,
              hasFullAccess = hasFullAccess,
              onPlay = { lecId, isAccessible ->
                if (isAccessible) {
                  onPlayLecture(batchId, lecId)
                } else {
                  if (isGuest) {
                    scope.launch {
                      val res = snackbarHostState.showSnackbar(
                        message = "Access Locked: Sign in to unlock this video lecture.",
                        actionLabel = "Sign In"
                      )
                      if (res == SnackbarResult.ActionPerformed) {
                        showSignInDialog = true
                      }
                    }
                  } else {
                    scope.launch {
                      snackbarHostState.showSnackbar("Enrollment Required: Please enroll to access this lecture.")
                    }
                  }
                }
              }
            )
          }
          1 -> {
            // TAB 1: NOTES & DPP
            NotesTabContent(
              batchTitle = batch.title,
              chapters = chapters,
              hasFullAccess = hasFullAccess,
              onDownload = { noteTitle ->
                if (hasFullAccess) {
                  scope.launch { snackbarHostState.showSnackbar("Downloading \"$noteTitle\"...") }
                } else {
                  if (isGuest) {
                    scope.launch {
                      val res = snackbarHostState.showSnackbar(
                        message = "Access Locked: Sign in to download study notes.",
                        actionLabel = "Sign In"
                      )
                      if (res == SnackbarResult.ActionPerformed) {
                        showSignInDialog = true
                      }
                    }
                  } else {
                    scope.launch {
                      snackbarHostState.showSnackbar("Access Locked: DPP and study notes are reserved for enrolled students.")
                    }
                  }
                }
              }
            )
          }
          2 -> {
            // TAB 2: MOCK TESTS
            BatchTestsTabContent(
              tests = if (batchTests.isNotEmpty()) batchTests else allTests,
              hasFullAccess = hasFullAccess,
              onSelectTest = { testToAttempt ->
                if (hasFullAccess) {
                  testForAttemptModal = testToAttempt
                } else {
                  if (isGuest) {
                    scope.launch {
                      val res = snackbarHostState.showSnackbar(
                        message = "Access Locked: Sign in to attempt mock tests.",
                        actionLabel = "Sign In"
                      )
                      if (res == SnackbarResult.ActionPerformed) {
                        showSignInDialog = true
                      }
                    }
                  } else {
                    scope.launch {
                      snackbarHostState.showSnackbar("Access Locked: Mock tests require active batch enrollment.")
                    }
                  }
                }
              }
            )
          }
          3 -> {
            // TAB 3: ANNOUNCEMENTS / NOTICES
            NoticesTabContent(batchTitle = batch.title)
          }
        }
      }
    }
  }
}

@Composable
private fun LecturesTabContent(
  chapters: List<Chapter>,
  lectures: List<Lecture>,
  hasFullAccess: Boolean,
  onPlay: (String, Boolean) -> Unit
) {
  if (chapters.isEmpty() && lectures.isEmpty()) {
    ElevatedCard(
      shape = RoundedCornerShape(18.dp),
      colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
      modifier = Modifier.fillMaxWidth()
    ) {
      Column(
        modifier = Modifier.padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)
      ) {
        CircularProgressIndicator(modifier = Modifier.size(32.dp))
        Text(
          text = "Loading curriculum chapters...",
          style = MaterialTheme.typography.bodyMedium,
          color = MaterialTheme.colorScheme.onSurfaceVariant
        )
      }
    }
    return
  }

  val displayChapters = if (chapters.isNotEmpty()) chapters else listOf(
    Chapter(
      id = "chap_01",
      batchId = "",
      title = "Chapter 01: Core Video Lectures & Tutorials",
      order = 1,
      totalLectures = lectures.size
    )
  )

  Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
    displayChapters.forEach { chapter ->
      var isExpanded by remember { mutableStateOf(true) }
      val chapterLectures = lectures.filter { it.chapterId == chapter.id || chapters.size <= 1 }

      ElevatedCard(
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth()
      ) {
        Column {
          // Chapter Header Accordion
          Row(
            modifier = Modifier
              .fillMaxWidth()
              .clickable { isExpanded = !isExpanded }
              .padding(14.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(10.dp),
              modifier = Modifier.weight(1f)
            ) {
              Box(
                modifier = Modifier
                  .size(32.dp)
                  .clip(CircleShape)
                  .background(MaterialTheme.colorScheme.primaryContainer),
                contentAlignment = Alignment.Center
              ) {
                Icon(
                  imageVector = Icons.Default.Folder,
                  contentDescription = null,
                  tint = MaterialTheme.colorScheme.onPrimaryContainer,
                  modifier = Modifier.size(18.dp)
                )
              }
              Column {
                Text(
                  text = chapter.title,
                  style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                  color = MaterialTheme.colorScheme.onSurface
                )
                Text(
                  text = "${chapterLectures.size} Video Lectures",
                  style = MaterialTheme.typography.labelSmall,
                  color = MaterialTheme.colorScheme.onSurfaceVariant
                )
              }
            }

            Icon(
              imageVector = if (isExpanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
              contentDescription = null,
              tint = MaterialTheme.colorScheme.onSurfaceVariant
            )
          }

          // Chapter Lectures List
          AnimatedVisibility(visible = isExpanded) {
            Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp)) {
              HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.3f))

              if (chapterLectures.isEmpty()) {
                Text(
                  text = "No lectures uploaded in this folder yet.",
                  style = MaterialTheme.typography.bodySmall,
                  color = MaterialTheme.colorScheme.onSurfaceVariant,
                  modifier = Modifier.padding(vertical = 12.dp)
                )
              } else {
                chapterLectures.forEachIndexed { idx, lec ->
                  val isAccessible = hasFullAccess || lec.isFreePreview
                  Row(
                    modifier = Modifier
                      .fillMaxWidth()
                      .clickable { onPlay(lec.id, isAccessible) }
                      .padding(vertical = 10.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                  ) {
                    Row(
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.spacedBy(10.dp),
                      modifier = Modifier.weight(1f)
                    ) {
                      // Play or Lock Icon
                      Box(
                        modifier = Modifier
                          .size(36.dp)
                          .clip(CircleShape)
                          .background(
                            if (isAccessible) MaterialTheme.colorScheme.primaryContainer
                            else MaterialTheme.colorScheme.surfaceVariant
                          ),
                        contentAlignment = Alignment.Center
                      ) {
                        Icon(
                          imageVector = if (isAccessible) Icons.Default.PlayArrow else Icons.Default.Lock,
                          contentDescription = null,
                          tint = if (isAccessible) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                          modifier = Modifier.size(18.dp)
                        )
                      }

                      Column {
                        Text(
                          text = lec.title,
                          style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                          color = if (isAccessible) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                          maxLines = 2,
                          overflow = TextOverflow.Ellipsis
                        )
                        Row(
                          verticalAlignment = Alignment.CenterVertically,
                          horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                          Text(
                            text = "${lec.durationMinutes} mins",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                          )
                          if (lec.isFreePreview && !hasFullAccess) {
                            Surface(
                              shape = RoundedCornerShape(4.dp),
                              color = Color(0xFFFCE7F3)
                            ) {
                              Text(
                                text = "FREE PREVIEW",
                                fontSize = 8.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = Color(0xFFBE185D),
                                modifier = Modifier.padding(horizontal = 4.dp, vertical = 1.dp)
                              )
                            }
                          }
                        }
                      }
                    }

                    if (isAccessible) {
                      Icon(
                        imageVector = Icons.Default.ChevronRight,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(18.dp)
                      )
                    }
                  }

                  if (idx < chapterLectures.size - 1) {
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.15f))
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}

@Composable
private fun NotesTabContent(
  batchTitle: String,
  chapters: List<Chapter>,
  hasFullAccess: Boolean,
  onDownload: (String) -> Unit
) {
  Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    listOf(
      "Comprehensive Formula Sheet & Problem Sets.pdf" to "2.4 MB",
      "Chapter 01 DPP - Standard Questions & Solutions.pdf" to "1.8 MB",
      "Chapter 02 DPP - Advanced Olympiad Problems.pdf" to "3.1 MB",
      "Quick Revision Hand-Written Notes.pdf" to "4.2 MB"
    ).forEach { (title, size) ->
      ElevatedCard(
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth()
      ) {
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .padding(14.dp),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically
        ) {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.weight(1f)
          ) {
            Box(
              modifier = Modifier
                .size(36.dp)
                .clip(CircleShape)
                .background(if (hasFullAccess) Color(0xFFFEF2F2) else MaterialTheme.colorScheme.surfaceVariant),
              contentAlignment = Alignment.Center
            ) {
              Icon(
                imageVector = if (hasFullAccess) Icons.Default.Description else Icons.Default.Lock,
                contentDescription = null,
                tint = if (hasFullAccess) Color(0xFFDC2626) else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp)
              )
            }
            Column {
              Text(
                text = title,
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                color = if (hasFullAccess) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
              )
              Text(
                text = if (hasFullAccess) "$size • Verified PDF Document" else "$size • Enrollment Required",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
              )
            }
          }

          IconButton(onClick = { onDownload(title) }) {
            Icon(
              imageVector = if (hasFullAccess) Icons.Default.Download else Icons.Default.Lock,
              contentDescription = "Download Note",
              tint = if (hasFullAccess) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
            )
          }
        }
      }
    }
  }
}

@Composable
private fun BatchTestsTabContent(
  tests: List<ExamTest>,
  hasFullAccess: Boolean,
  onSelectTest: (ExamTest) -> Unit
) {
  Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    tests.forEach { test ->
      ElevatedCard(
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier
          .fillMaxWidth()
          .clickable { onSelectTest(test) }
      ) {
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .padding(14.dp),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically
        ) {
          Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(4.dp)
          ) {
            Text(
              text = test.title,
              style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onSurface
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
              Text(
                text = "${test.totalQuestions} Questions",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
              )
              Text("•", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
              Text(
                text = "${test.durationMinutes} Mins",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
              )
            }
          }

          Surface(
            shape = RoundedCornerShape(12.dp),
            color = if (hasFullAccess) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
            ) {
              if (!hasFullAccess) {
                Icon(Icons.Default.Lock, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(11.dp))
                Spacer(Modifier.width(3.dp))
              }
              Text(
                text = if (hasFullAccess) "Attempt" else "Locked",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = if (hasFullAccess) Color.White else MaterialTheme.colorScheme.onSurfaceVariant
              )
              if (hasFullAccess) {
                Spacer(Modifier.width(2.dp))
                Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, tint = Color.White, modifier = Modifier.size(12.dp))
              }
            }
          }
        }
      }
    }
  }
}

@Composable
private fun NoticesTabContent(batchTitle: String) {
  Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    ElevatedCard(
      shape = RoundedCornerShape(16.dp),
      colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
      modifier = Modifier.fillMaxWidth()
    ) {
      Row(
        modifier = Modifier.padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp)
      ) {
        Box(
          modifier = Modifier
            .size(36.dp)
            .clip(CircleShape)
            .background(Color(0xFFFFFBEB)),
          contentAlignment = Alignment.Center
        ) {
          Icon(Icons.Default.Campaign, contentDescription = null, tint = Color(0xFFD97706), modifier = Modifier.size(20.dp))
        }
        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
          Text(
            text = "Welcome to $batchTitle",
            style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
            color = MaterialTheme.colorScheme.onSurface
          )
          Text(
            text = "Weekly live doubt sessions and new lecture modules are updated on a rolling basis. DPP assignments are attached under the Notes tab.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
          )
        }
      }
    }
  }
}
