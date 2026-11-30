package com.example.elevate.ui.main

import com.example.elevate.ui.analytics.AnalyticsContent
import com.example.elevate.ui.auth.GoogleSignInDialog
import com.example.elevate.ui.auth.UserProfileDialog
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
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
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.EmojiEvents
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.LocalFireDepartment
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.Videocam
import com.example.elevate.data.model.TestAttemptResult
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation3.runtime.NavKey
import coil.compose.AsyncImage
import com.example.elevate.data.DefaultDataRepository
import com.example.elevate.data.model.Batch
import com.example.elevate.data.model.ExamTest
import com.example.elevate.data.model.Lecture
import com.example.elevate.data.repository.ElevateRepository
import com.example.elevate.ui.components.ElevateBottomBar
import com.example.elevate.ui.components.ElevateNavigationDrawerSheet
import com.example.elevate.ui.components.ElevateTopBar
import com.example.elevate.ui.test.AttemptModeDialog
import kotlinx.coroutines.launch

@Composable
fun MainScreen(
  onItemClick: (NavKey) -> Unit,
  modifier: Modifier = Modifier,
  viewModel: MainScreenViewModel = viewModel { MainScreenViewModel(DefaultDataRepository()) },
) {
  val uiState by viewModel.uiState.collectAsStateWithLifecycle()
  when (val state = uiState) {
    MainScreenUiState.Loading -> {
      Box(
        modifier = modifier.fillMaxSize(),
        contentAlignment = Alignment.Center
      ) {
        CircularProgressIndicator()
      }
    }
    is MainScreenUiState.Success -> {
      MainScreenContent(
        modifier = modifier,
        onOpenBatch = { batchId ->
          onItemClick(com.example.elevate.BatchDetail(batchId))
        },
        onResumeLecture = { bId, lecId ->
          onItemClick(com.example.elevate.VideoPlayer(bId, lecId))
        },
        onOpenTest = { testId ->
          onItemClick(com.example.elevate.CbtTest(testId))
        },
        onOpenOmrScanner = {
          onItemClick(com.example.elevate.OmrAttemptStudio("test-jee-01"))
        },
        onOpenNotifications = {
          onItemClick(com.example.elevate.Notifications)
        },
        onOpenTestCreator = {
          onItemClick(com.example.elevate.TestCreator)
        },
        onOpenAnalytics = {
          onItemClick(com.example.elevate.Analytics)
        },
        onOpenAttemptDetail = { attemptId ->
          onItemClick(com.example.elevate.TestSolution(attemptId))
        },
        onOpenOmrAttempt = { testId ->
          onItemClick(com.example.elevate.OmrAttemptStudio(testId))
        },
        onOpenCustomBuilder = {
          onItemClick(com.example.elevate.CustomTestBuilder)
        },
        onOpenNotes = {
          onItemClick(com.example.elevate.NotesStudio)
        },
        onOpenChatbot = {
          onItemClick(com.example.elevate.ThetaAi)
        }
      )
    }
    is MainScreenUiState.Error -> {
      Box(
        modifier = modifier.fillMaxSize(),
        contentAlignment = Alignment.Center
      ) {
        Text("Error loading Elevate: ${state.throwable.message}")
      }
    }
  }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MainScreenContent(
  modifier: Modifier = Modifier,
  onOpenBatch: (String) -> Unit = {},
  onResumeLecture: (String, String) -> Unit = { _, _ -> },
  onOpenTest: (String) -> Unit = {},
  onOpenOmrScanner: () -> Unit = {},
  onOpenNotifications: () -> Unit = {},
  onOpenTestCreator: () -> Unit = {},
  onOpenAnalytics: () -> Unit = {},
  onOpenAttemptDetail: (String) -> Unit = {},
  onOpenOmrAttempt: (String) -> Unit = {},
  onOpenCustomBuilder: () -> Unit = {},
  onOpenNotes: () -> Unit = {},
  onOpenChatbot: () -> Unit = {}
) {
  val drawerState = rememberDrawerState(initialValue = DrawerValue.Closed)
  val coroutineScope = rememberCoroutineScope()

  // 4 Bottom Navigation Tabs: 0: Home, 1: Courses, 2: Tests, 3: Analytics
  var selectedTab by remember { mutableIntStateOf(0) }

  val batches by ElevateRepository.batches.collectAsState()
  val lectures by ElevateRepository.lectures.collectAsState()
  val tests by ElevateRepository.tests.collectAsState()
  val enrolledIds by ElevateRepository.enrolledBatchIds.collectAsState()
  val attempts by ElevateRepository.attempts.collectAsState()
  val currentUser by ElevateRepository.currentUser.collectAsState()

  val isMaster = ElevateRepository.isMasterAdmin()
  val visibleBatches = remember(batches, enrolledIds, isMaster) {
    if (isMaster) {
      batches
    } else {
      batches.filter { b ->
        // Rule 'publish_used_to_student_test_pass' & 'selected_students_means_roster_only':
        // 1. Officially enrolled student can ALWAYS see their batch (even if Draft or Secret Roster-Only)
        // 2. Draft courses (isPublished == false) are 100% hidden from catalog for non-enrolled
        // 3. Stealth/Roster-exclusive courses (isPrivateRosterOnly == true) are 100% hidden from catalog
        enrolledIds.contains(b.id) || (b.isPublished && !b.isPrivateRosterOnly)
      }
    }
  }

  var showSignInDialog by remember { mutableStateOf(false) }
  var showProfileDialog by remember { mutableStateOf(false) }

  if (showSignInDialog) {
    GoogleSignInDialog(
      onDismiss = { showSignInDialog = false },
      onSignInSuccess = { showSignInDialog = false }
    )
  }

  if (showProfileDialog && currentUser != null) {
    UserProfileDialog(
      user = currentUser!!,
      onDismiss = { showProfileDialog = false },
      onSignOut = {
        ElevateRepository.signOut()
        showProfileDialog = false
      }
    )
  }

  // Attempt Mode Selector Modal (Online CBT vs Physical OMR)
  var testForAttemptModal by remember { mutableStateOf<ExamTest?>(null) }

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
        onOpenOmrAttempt(t.id)
      }
    )
  }

  ModalNavigationDrawer(
    drawerState = drawerState,
    drawerContent = {
      ElevateNavigationDrawerSheet(
        onCloseDrawer = { coroutineScope.launch { drawerState.close() } },
        onNavigateHome = { selectedTab = 0 },
        onNavigateCourses = { selectedTab = 1 },
        onNavigateNotesStudio = onOpenNotes,
        onNavigateChatbot = onOpenChatbot,
        onOpenSettings = { /* Open Settings */ },
        onToggleTheme = { /* Toggle Theme */ },
        userDisplayName = currentUser?.displayName ?: "Guest Student"
      )
    }
  ) {
    Scaffold(
      modifier = modifier.fillMaxSize(),
      topBar = {
        ElevateTopBar(
          onOpenDrawer = { coroutineScope.launch { drawerState.open() } },
          onOpenNotifications = onOpenNotifications,
          onOpenChatbot = onOpenChatbot,
          onSignIn = {
            if (currentUser != null) {
              showProfileDialog = true
            } else {
              showSignInDialog = true
            }
          },
          unreadNotificationsCount = 2,
          userDisplayName = currentUser?.displayName,
          userPhotoUrl = currentUser?.photoUrl,
          isMasterUser = isMaster
        )
      },
      bottomBar = {
        ElevateBottomBar(
          selectedTab = selectedTab,
          onSelectTab = { selectedTab = it }
        )
      }
    ) { innerPadding ->
      Column(
        modifier = Modifier
          .fillMaxSize()
          .padding(innerPadding)
          .background(MaterialTheme.colorScheme.background)
      ) {
        when (selectedTab) {
          0 -> {
            // TAB 0: HOME DASHBOARD (1:1 with Web App HomeDashboard.tsx)
            HomeDashboardScreenContent(
              batches = visibleBatches,
              lectures = lectures,
              tests = tests,
              enrolledIds = enrolledIds,
              attempts = attempts,
              onOpenBatch = onOpenBatch,
              onPlayLecture = { bId, lecId -> onResumeLecture(bId, lecId) },
              onSelectTest = { testForAttemptModal = it },
              onOpenBatches = { selectedTab = 1 },
              onOpenAnalytics = { selectedTab = 3 },
              onToggleEnroll = { bId, isEnrolled ->
                if (isEnrolled) ElevateRepository.unenrollBatch(bId)
                else ElevateRepository.enrollBatch(bId)
              },
              onOpenNotes = onOpenNotes,
              onOpenChatbot = onOpenChatbot,
              onOpenCustomBuilder = onOpenCustomBuilder,
              onOpenOmrScanner = onOpenOmrScanner,
              onOpenTestCreator = onOpenTestCreator,
              onOpenAttemptDetail = onOpenAttemptDetail
            )
          }
          1 -> {
            // TAB 1: COURSES / BATCHES LIBRARY
            CoursesLibraryContent(
              batches = visibleBatches,
              enrolledIds = enrolledIds,
              onOpenBatch = onOpenBatch,
              onToggleEnroll = { bId, isEnrolled ->
                if (isEnrolled) ElevateRepository.unenrollBatch(bId)
                else ElevateRepository.enrollBatch(bId)
              }
            )
          }
          2 -> {
            // TAB 2: TEST LIBRARY
            TestLibraryContent(
              tests = tests,
              onSelectTest = { testForAttemptModal = it }
            )
          }
          3 -> {
            // TAB 3: PERFORMANCE ANALYTICS (1:1 with Web App PerformanceAnalytics.tsx)
            AnalyticsContent(
              modifier = Modifier.fillMaxSize(),
              onOpenAttemptDetail = onOpenAttemptDetail,
              onOpenCustomBuilder = onOpenCustomBuilder,
              onNavigateToTests = { selectedTab = 2 }
            )
          }
        }
      }
    }
  }
}

/**
 * 1:1 HOME DASHBOARD
 * Content Grid strictly clones `src/components/home/HomeDashboard.tsx`
 * Rendered using native Material 3 components.
 */
@Composable
fun HomeDashboardScreenContent(
  batches: List<Batch>,
  lectures: List<Lecture>,
  tests: List<ExamTest>,
  enrolledIds: Set<String>,
  attempts: List<TestAttemptResult>,
  onOpenBatch: (String) -> Unit,
  onPlayLecture: (String, String) -> Unit,
  onSelectTest: (ExamTest) -> Unit,
  onOpenBatches: () -> Unit,
  onOpenAnalytics: () -> Unit,
  onToggleEnroll: (String, Boolean) -> Unit,
  onOpenNotes: () -> Unit = {},
  onOpenChatbot: () -> Unit = {},
  onOpenCustomBuilder: () -> Unit = {},
  onOpenOmrScanner: () -> Unit = {},
  onOpenTestCreator: () -> Unit = {},
  onOpenAttemptDetail: (String) -> Unit = {}
) {
  val visibleBatchIds = remember(batches) { batches.map { it.id }.toSet() }
  val eligibleLectures = remember(lectures, visibleBatchIds) {
    if (visibleBatchIds.isEmpty()) emptyList()
    else lectures.filter { it.batchId.isEmpty() || visibleBatchIds.contains(it.batchId) }
  }
  val latestLecture = eligibleLectures.firstOrNull()
  val latestTest = tests.firstOrNull()

  val totalTests = attempts.size
  val avgAccuracy = if (totalTests > 0) {
    attempts.map { it.percentage }.average().toFloat()
  } else 88f

  Column(
    modifier = Modifier
      .fillMaxSize()
      .verticalScroll(rememberScrollState())
      .padding(horizontal = 14.dp, vertical = 12.dp),
    verticalArrangement = Arrangement.spacedBy(20.dp)
  ) {
    // ------------------------------------------------------------------------
    // SECTION 1: LATEST UPDATES (Featured Lecture Preview & Mock Test)
    // ------------------------------------------------------------------------
    if (latestLecture != null || latestTest != null) {
      Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        // Glowing 'NEW' Badge
        Surface(
          shape = CircleShape,
          color = Color(0xFFFFF7ED),
          modifier = Modifier.padding(start = 2.dp)
        ) {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
          ) {
            Icon(
              imageVector = Icons.Default.AutoAwesome,
              contentDescription = null,
              tint = Color(0xFFEA580C),
              modifier = Modifier.size(13.dp)
            )
            Text(
              text = "NEW",
              style = MaterialTheme.typography.labelSmall.copy(
                fontWeight = FontWeight.Black,
                letterSpacing = 1.sp
              ),
              color = Color(0xFFEA580C)
            )
          }
        }

        // Card 1: Latest Featured Lecture (Horizontal Split Card on mobile)
        if (latestLecture != null) {
          ElevatedCard(
            shape = RoundedCornerShape(20.dp),
            colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
            elevation = CardDefaults.elevatedCardElevation(defaultElevation = 1.dp),
            modifier = Modifier
              .fillMaxWidth()
              .clickable {
                onPlayLecture(latestLecture.batchId.ifEmpty { batches.firstOrNull()?.id ?: "" }, latestLecture.id)
              }
          ) {
            Row(
              modifier = Modifier
                .fillMaxWidth()
                .height(96.dp),
              verticalAlignment = Alignment.CenterVertically
            ) {
              // Left: 16:9 Thumbnail Flush Container
              Box(
                modifier = Modifier
                  .width(136.dp)
                  .fillMaxHeight()
                  .background(
                    Brush.linearGradient(
                      colors = listOf(Color(0xFF1E293B), Color(0xFF0F172A))
                    )
                  )
              ) {
                if (latestLecture.thumbnailUrl.isNotEmpty()) {
                  AsyncImage(
                    model = latestLecture.thumbnailUrl,
                    contentDescription = latestLecture.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                  )
                }

                // Top-Left 'Latest Class' badge
                Surface(
                  shape = RoundedCornerShape(6.dp),
                  color = Color(0xFFFCE7F3),
                  modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(6.dp)
                ) {
                  Text(
                    text = "Latest Class",
                    fontSize = 9.sp,
                    fontWeight = FontWeight.Bold,
                    color = Color(0xFFBE185D),
                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                  )
                }

                // Bottom-Right duration badge
                Surface(
                  shape = RoundedCornerShape(4.dp),
                  color = Color.Black.copy(alpha = 0.8f),
                  modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(6.dp)
                ) {
                  Text(
                    text = "${latestLecture.durationMinutes}:00",
                    fontSize = 9.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Color.White,
                    modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp)
                  )
                }

                // Center Play Button
                Box(
                  modifier = Modifier
                    .size(28.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primary)
                    .align(Alignment.Center),
                  contentAlignment = Alignment.Center
                ) {
                  Icon(
                    imageVector = Icons.Default.PlayArrow,
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier.size(16.dp)
                  )
                }
              }

              // Right: Content Column
              Column(
                modifier = Modifier
                  .weight(1f)
                  .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.Center
              ) {
                Text(
                  text = latestLecture.title,
                  style = MaterialTheme.typography.titleSmall.copy(
                    fontWeight = FontWeight.SemiBold,
                    lineHeight = 18.sp
                  ),
                  color = MaterialTheme.colorScheme.onSurface,
                  maxLines = 2,
                  overflow = TextOverflow.Ellipsis
                )
              }
            }
          }
        }

        // Card 2: Clean Test Card (M3 Test Card from Test Library)
        if (latestTest != null) {
          ElevatedCard(
            shape = RoundedCornerShape(20.dp),
            colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
            elevation = CardDefaults.elevatedCardElevation(defaultElevation = 1.dp),
            modifier = Modifier
              .fillMaxWidth()
              .clickable { onSelectTest(latestTest) }
          ) {
            Column(
              modifier = Modifier.padding(14.dp),
              verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
              // Row 1: Topic tag & Title
              Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                  text = "MATHEMATICS PRACTICE",
                  style = MaterialTheme.typography.labelSmall.copy(
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 0.5.sp
                  ),
                  color = MaterialTheme.colorScheme.primary
                )
                Text(
                  text = latestTest.title,
                  style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
                  color = MaterialTheme.colorScheme.onSurface,
                  maxLines = 2,
                  overflow = TextOverflow.Ellipsis
                )
              }

              HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.3f))

              // Row 2: Metadata (Left) & New badge + Chevron (Right)
              Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
              ) {
                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                  ) {
                    Icon(
                      imageVector = Icons.Default.Inventory2,
                      contentDescription = null,
                      tint = MaterialTheme.colorScheme.onSurfaceVariant,
                      modifier = Modifier.size(14.dp)
                    )
                    Text(
                      text = "${latestTest.totalQuestions} Qs",
                      style = MaterialTheme.typography.labelSmall,
                      color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                  }

                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                  ) {
                    Icon(
                      imageVector = Icons.Default.Schedule,
                      contentDescription = null,
                      tint = MaterialTheme.colorScheme.tertiary,
                      modifier = Modifier.size(14.dp)
                    )
                    Text(
                      text = "${latestTest.durationMinutes}m",
                      style = MaterialTheme.typography.labelSmall,
                      color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                  }
                }

                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                  Surface(
                    shape = CircleShape,
                    color = Color(0xFFFFF7ED)
                  ) {
                    Text(
                      text = "New",
                      style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                      color = Color(0xFFEA580C),
                      modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                    )
                  }
                  Icon(
                    imageVector = Icons.Default.ChevronRight,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(16.dp)
                  )
                }
              }
            }
          }
        }
      }
    }

    // ------------------------------------------------------------------------
    // SECTION 1.8: RECENT TEST ATTEMPTS STRIP (1-tap Solutions Review)
    // ------------------------------------------------------------------------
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
            imageVector = Icons.Default.History,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(18.dp)
          )
          Text(
            text = "Recent Test Attempts",
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
            color = MaterialTheme.colorScheme.onSurface
          )
        }

        if (attempts.isNotEmpty()) {
          Text(
            text = "All (${attempts.size}) →",
            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.clickable { onOpenAnalytics() }
          )
        }
      }

      if (attempts.isEmpty()) {
        ElevatedCard(
          shape = RoundedCornerShape(18.dp),
          colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
          modifier = Modifier.fillMaxWidth()
        ) {
          Row(
            modifier = Modifier.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
          ) {
            Surface(
              shape = CircleShape,
              color = MaterialTheme.colorScheme.primaryContainer,
              modifier = Modifier.size(36.dp)
            ) {
              Box(contentAlignment = Alignment.Center) {
                Icon(
                  imageVector = Icons.Default.Schedule,
                  contentDescription = null,
                  tint = MaterialTheme.colorScheme.onPrimaryContainer,
                  modifier = Modifier.size(18.dp)
                )
              }
            }
            Column(modifier = Modifier.weight(1f)) {
              Text(
                text = "No test attempts yet",
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onSurface
              )
              Text(
                text = "Take an Online CBT or scan an OMR sheet to review answers here.",
                style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp),
                color = MaterialTheme.colorScheme.onSurfaceVariant
              )
            }
          }
        }
      } else {
        // Display up to 3 most recent attempts
        attempts.take(3).forEach { att ->
          val isOmr = att.testTitle.contains("OMR", ignoreCase = true)
          ElevatedCard(
            shape = RoundedCornerShape(18.dp),
            colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
            elevation = CardDefaults.elevatedCardElevation(defaultElevation = 1.dp),
            modifier = Modifier
              .fillMaxWidth()
              .clickable { onOpenAttemptDetail(att.id) }
          ) {
            Column(
              modifier = Modifier.padding(14.dp),
              verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
              Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
              ) {
                Text(
                  text = att.testTitle,
                  style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                  color = MaterialTheme.colorScheme.onSurface,
                  modifier = Modifier.weight(1f),
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis
                )
                Spacer(Modifier.width(8.dp))
                Surface(
                  shape = CircleShape,
                  color = if (isOmr) Color(0xFFFFEDD5) else Color(0xFFDBEAFE)
                ) {
                  Text(
                    text = if (isOmr) "OMR Mode" else "Online CBT",
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (isOmr) Color(0xFFC2410C) else Color(0xFF1D4ED8),
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                  )
                }
              }

              HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.25f))

              Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
              ) {
                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                  Surface(
                    shape = RoundedCornerShape(6.dp),
                    color = Color(0xFFDCFCE7)
                  ) {
                    Text(
                      text = "+${att.score} / ${att.maxScore} Marks",
                      fontSize = 11.5.sp,
                      fontWeight = FontWeight.Bold,
                      color = Color(0xFF15803D),
                      modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
                    )
                  }

                  Text(
                    text = "${String.format("%.0f", att.percentage)}% Acc",
                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                  )

                  Text(
                    text = "${att.timeSpentSeconds / 60}m spent",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                  )
                }

                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                  Text(
                    text = "Solutions",
                    style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                    color = MaterialTheme.colorScheme.primary
                  )
                  Icon(
                    imageVector = Icons.Default.ChevronRight,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(16.dp)
                  )
                }
              }
            }
          }
        }
      }
    }

    // ------------------------------------------------------------------------
    // SECTION 2: COACHING BATCHES
    // ------------------------------------------------------------------------
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
      // Header: Book icon + Title & Subtitle + "All →" button
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
      ) {
        Column(modifier = Modifier.weight(1f)) {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
          ) {
            Icon(
              imageVector = Icons.Default.MenuBook,
              contentDescription = null,
              tint = MaterialTheme.colorScheme.primary,
              modifier = Modifier.size(18.dp)
            )
            Text(
              text = "Coaching Batches",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onSurface
            )
          }
          Text(
            text = "Structured curriculum folders, video lectures, and verified notes",
            style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.5.sp),
            color = MaterialTheme.colorScheme.onSurfaceVariant
          )
        }

        Button(
          onClick = onOpenBatches,
          colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.primary)
        ) {
          Text("All", fontWeight = FontWeight.Bold)
          Spacer(Modifier.width(2.dp))
          Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, modifier = Modifier.size(14.dp))
        }
      }

      // Batches List: Horizontal Split Cards matching M3BatchCard in web app
      if (batches.isEmpty()) {
        ElevatedCard(
          shape = RoundedCornerShape(20.dp),
          colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
          modifier = Modifier.fillMaxWidth()
        ) {
          Text(
            text = "No coaching batches available right now.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(20.dp)
          )
        }
      } else {
        batches.forEach { batch ->
          val isEnrolled = enrolledIds.contains(batch.id)
          M3BatchCardItem(
            batch = batch,
            isEnrolled = isEnrolled,
            onSelect = { onOpenBatch(batch.id) },
            onToggleEnroll = { onToggleEnroll(batch.id, isEnrolled) }
          )
        }
      }
    }

    // ------------------------------------------------------------------------
    // SECTION 3: STUDENT ACTIVITY & PERFORMANCE
    // ------------------------------------------------------------------------
    ElevatedCard(
      shape = RoundedCornerShape(24.dp),
      colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
      elevation = CardDefaults.elevatedCardElevation(defaultElevation = 1.dp),
      modifier = Modifier.fillMaxWidth()
    ) {
      Column(
        modifier = Modifier.padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
      ) {
        // Activity Header Row: Icon + Title + Legends + Analytics link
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
                imageVector = Icons.Default.EmojiEvents,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onPrimaryContainer,
                modifier = Modifier.size(18.dp)
              )
            }
            Text(
              text = "Activity & Performance",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onSurface
            )
          }

          Text(
            text = "Analytics →",
            style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.clickable { onOpenAnalytics() }
          )
        }

        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.3f))

        // 4 Summary Score Metric Cards (2x2 Grid)
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
          // Card 1: Videos Completed
          MetricScoreCard(
            modifier = Modifier.weight(1f),
            icon = Icons.Default.Videocam,
            iconTint = MaterialTheme.colorScheme.primary,
            value = "12",
            label = "Videos Completed",
            sublabel = "Lectures Watched"
          )

          // Card 2: Tests Attempted
          MetricScoreCard(
            modifier = Modifier.weight(1f),
            icon = Icons.Default.CheckCircle,
            iconTint = Color(0xFF16A34A),
            value = if (attempts.isNotEmpty()) "${attempts.size}" else "0",
            label = "Tests Attempted",
            sublabel = "Full Mock Assessments"
          )
        }

        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
          // Card 3: Avg Performance
          MetricScoreCard(
            modifier = Modifier.weight(1f),
            icon = Icons.Default.EmojiEvents,
            iconTint = Color(0xFFD97706),
            value = if (attempts.isNotEmpty()) "${String.format("%.0f", avgAccuracy)}%" else "88%",
            label = "Avg Performance",
            sublabel = "Assessment Accuracy",
            valueColor = Color(0xFF16A34A)
          )

          // Card 4: Active Streak
          MetricScoreCard(
            modifier = Modifier.weight(1f),
            icon = Icons.Default.LocalFireDepartment,
            iconTint = Color(0xFFEA580C),
            value = "5 Days",
            label = "Active Streak",
            sublabel = "Daily Practice Habit",
            valueColor = Color(0xFFEA580C)
          )
        }

        // Enhanced 7-Day Activity & Learning Tasks Stacked Bar Chart
        Surface(
          shape = RoundedCornerShape(20.dp),
          color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
          modifier = Modifier.fillMaxWidth()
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
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
              ) {
                Icon(
                  imageVector = Icons.Default.CalendarMonth,
                  contentDescription = null,
                  tint = MaterialTheme.colorScheme.primary,
                  modifier = Modifier.size(16.dp)
                )
                Text(
                  text = "7-Day Activity & Learning Tasks",
                  style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                  color = MaterialTheme.colorScheme.onSurface
                )
              }

              // Legend
              Row(
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically
              ) {
                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                  Box(
                    modifier = Modifier
                      .size(8.dp)
                      .clip(CircleShape)
                      .background(MaterialTheme.colorScheme.primary)
                  )
                  Text("Videos", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Row(
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                  Box(
                    modifier = Modifier
                      .size(8.dp)
                      .clip(CircleShape)
                      .background(Color(0xFF10B981))
                  )
                  Text("Tests", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
              }
            }

            // 7-Day Stacked Bars
            val todayTests = attempts.size.coerceAtLeast(1)
            val days = listOf(
              DayBarData("Sun", 15, 30, false, 3),
              DayBarData("Mon", 25, 20, false, 3),
              DayBarData("Tue", 15, 40, false, 4),
              DayBarData("Wed", 30, 20, false, 3),
              DayBarData("Thu", 20, 30, false, 3),
              DayBarData("Fri", 40, 35, false, 5),
              DayBarData("Today", (todayTests * 22).coerceAtMost(55), 45, true, todayTests + 3)
            )

            Row(
              modifier = Modifier
                .fillMaxWidth()
                .height(135.dp),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.Bottom
            ) {
              days.forEach { d ->
                Column(
                  horizontalAlignment = Alignment.CenterHorizontally,
                  verticalArrangement = Arrangement.Bottom,
                  modifier = Modifier.weight(1f)
                ) {
                  // Task count badge
                  Surface(
                    shape = CircleShape,
                    color = if (d.isToday) MaterialTheme.colorScheme.primaryContainer else Color.Transparent,
                    modifier = Modifier.padding(bottom = 4.dp)
                  ) {
                    Text(
                      text = "${d.totalTasks}",
                      fontSize = 9.sp,
                      fontWeight = FontWeight.Bold,
                      color = if (d.isToday) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                      modifier = Modifier.padding(horizontal = 4.dp, vertical = 1.dp)
                    )
                  }

                  // Stacked vertical capsule bar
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
                        .height(d.testHeightDp.dp)
                        .clip(RoundedCornerShape(topStart = 10.dp, topEnd = 10.dp))
                        .background(Color(0xFF10B981))
                    )
                    // Videos (Primary blue on bottom)
                    Box(
                      modifier = Modifier
                        .fillMaxWidth()
                        .height(d.videoHeightDp.dp)
                        .clip(RoundedCornerShape(bottomStart = 10.dp, bottomEnd = 10.dp))
                        .background(MaterialTheme.colorScheme.primary)
                    )
                  }

                  Spacer(Modifier.height(6.dp))

                  Text(
                    text = d.dayName,
                    style = MaterialTheme.typography.labelSmall.copy(
                      fontSize = 10.5.sp,
                      fontWeight = if (d.isToday) FontWeight.Bold else FontWeight.Medium
                    ),
                    color = if (d.isToday) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                  )
                  Text(
                    text = "${d.totalTasks} tasks",
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 8.5.sp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f)
                  )
                }
              }
            }
          }
        }
      }
    }
  }
}

private data class DayBarData(
  val dayName: String,
  val testHeightDp: Int,
  val videoHeightDp: Int,
  val isToday: Boolean,
  val totalTasks: Int = 0
)

@Composable
private fun MetricScoreCard(
  modifier: Modifier = Modifier,
  icon: androidx.compose.ui.graphics.vector.ImageVector,
  iconTint: Color,
  value: String,
  label: String,
  sublabel: String,
  valueColor: Color = MaterialTheme.colorScheme.onSurface
) {
  Surface(
    shape = RoundedCornerShape(16.dp),
    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f),
    modifier = modifier
  ) {
    Column(
      modifier = Modifier.padding(12.dp),
      verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
      ) {
        Text(
          text = label,
          style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.5.sp),
          color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Icon(
          imageVector = icon,
          contentDescription = null,
          tint = iconTint,
          modifier = Modifier.size(16.dp)
        )
      }
      Text(
        text = value,
        style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Black),
        color = valueColor
      )
      Text(
        text = sublabel,
        style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp),
        color = MaterialTheme.colorScheme.onSurfaceVariant
      )
    }
  }
}

/**
 * Authentic M3 Batch Card Component
 * Cloned 1:1 from `M3BatchCard` in web app `src/components/home/HomeDashboard.tsx`
 * Mobile Horizontal Split Layout
 */
@Composable
fun M3BatchCardItem(
  batch: Batch,
  isEnrolled: Boolean,
  onSelect: () -> Unit,
  onToggleEnroll: () -> Unit
) {
  ElevatedCard(
    shape = RoundedCornerShape(20.dp),
    colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
    elevation = CardDefaults.elevatedCardElevation(defaultElevation = 1.dp),
    modifier = Modifier
      .fillMaxWidth()
      .clickable { onSelect() }
  ) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .height(132.dp),
      verticalAlignment = Alignment.CenterVertically
    ) {
      // Left: 16:9 Thumbnail Flush Container
      Box(
        modifier = Modifier
          .width(136.dp)
          .fillMaxHeight()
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

        // Top-Left: Category badge
        Surface(
          shape = RoundedCornerShape(6.dp),
          color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.9f),
          modifier = Modifier
            .align(Alignment.TopStart)
            .padding(6.dp)
        ) {
          Text(
            text = batch.category.ifEmpty { "Batch #01" },
            fontSize = 9.sp,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
          )
        }

        // Top-Right: Status tag (Draft, Roster Only, or Guest Pass)
        if (!batch.isPublished) {
          Surface(
            shape = RoundedCornerShape(6.dp),
            color = Color(0xFFD97706).copy(alpha = 0.9f),
            modifier = Modifier
              .align(Alignment.TopEnd)
              .padding(6.dp)
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              modifier = Modifier.padding(horizontal = 5.dp, vertical = 2.dp)
            ) {
              Icon(Icons.Default.Lock, contentDescription = null, tint = Color.White, modifier = Modifier.size(9.dp))
              Spacer(Modifier.width(2.dp))
              Text("Draft", fontSize = 8.5.sp, fontWeight = FontWeight.Bold, color = Color.White)
            }
          }
        } else if (batch.isPrivateRosterOnly) {
          Surface(
            shape = RoundedCornerShape(6.dp),
            color = Color(0xFF475569).copy(alpha = 0.9f),
            modifier = Modifier
              .align(Alignment.TopEnd)
              .padding(6.dp)
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              modifier = Modifier.padding(horizontal = 5.dp, vertical = 2.dp)
            ) {
              Icon(Icons.Default.Lock, contentDescription = null, tint = Color.White, modifier = Modifier.size(9.dp))
              Spacer(Modifier.width(2.dp))
              Text("Roster Only", fontSize = 8.5.sp, fontWeight = FontWeight.Bold, color = Color.White)
            }
          }
        } else if (batch.allowGuestAccess) {
          Surface(
            shape = RoundedCornerShape(6.dp),
            color = Color(0xFF16A34A).copy(alpha = 0.9f),
            modifier = Modifier
              .align(Alignment.TopEnd)
              .padding(6.dp)
          ) {
            Text(
              text = "Guest Pass",
              fontSize = 8.5.sp,
              fontWeight = FontWeight.Bold,
              color = Color.White,
              modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
            )
          }
        }

        // Bottom overlay: Star rating
        Surface(
          shape = CircleShape,
          color = Color.Black.copy(alpha = 0.65f),
          modifier = Modifier
            .align(Alignment.BottomStart)
            .padding(6.dp)
        ) {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(3.dp),
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
          ) {
            Icon(Icons.Default.Star, contentDescription = null, tint = Color(0xFFFBBF24), modifier = Modifier.size(10.dp))
            Text(
              text = "${batch.rating}",
              fontSize = 9.5.sp,
              fontWeight = FontWeight.Bold,
              color = Color.White
            )
          }
        }
      }

      // Right: Content Column
      Column(
        modifier = Modifier
          .weight(1f)
          .fillMaxHeight()
          .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.SpaceBetween
      ) {
        // Title
        Text(
          text = batch.title,
          style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
          color = MaterialTheme.colorScheme.onSurface,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis
        )

        // Faculty Info Row
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
          Box(
            modifier = Modifier
              .size(24.dp)
              .clip(CircleShape)
              .background(MaterialTheme.colorScheme.primaryContainer),
            contentAlignment = Alignment.Center
          ) {
            Text(
              text = batch.instructor.take(1).uppercase(),
              fontSize = 11.sp,
              fontWeight = FontWeight.Bold,
              color = MaterialTheme.colorScheme.onPrimaryContainer
            )
          }
          Column {
            Text(
              text = batch.instructor,
              style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onSurface,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis
            )
            Text(
              text = batch.facultyDesignation,
              style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp),
              color = MaterialTheme.colorScheme.onSurfaceVariant
            )
          }
        }

        // Footer Row: Enrolled badge & Action button
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically
        ) {
          if (isEnrolled) {
            Surface(
              shape = CircleShape,
              color = Color(0xFFDCFCE7)
            ) {
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(3.dp),
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
              ) {
                Icon(Icons.Default.Check, contentDescription = null, tint = Color(0xFF16A34A), modifier = Modifier.size(11.dp))
                Text(
                  text = "Full Access",
                  fontSize = 9.5.sp,
                  fontWeight = FontWeight.Bold,
                  color = Color(0xFF16A34A)
                )
              }
            }
          } else {
            Spacer(Modifier.width(1.dp))
          }

          if (isEnrolled) {
            Surface(
              shape = RoundedCornerShape(12.dp),
              color = MaterialTheme.colorScheme.primary,
              modifier = Modifier.clickable { onSelect() }
            ) {
              Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
              ) {
                Text(
                  text = "Continue",
                  style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                  color = Color.White
                )
                Spacer(Modifier.width(2.dp))
                Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, tint = Color.White, modifier = Modifier.size(12.dp))
              }
            }
          } else if (batch.allowGuestAccess) {
            Surface(
              shape = RoundedCornerShape(12.dp),
              color = Color(0xFFEFF6FF),
              modifier = Modifier.clickable {
                onToggleEnroll()
                onSelect()
              }
            ) {
              Text(
                text = "Access Batch",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = Color(0xFF1D4ED8),
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
              )
            }
          } else {
            Surface(
              shape = RoundedCornerShape(12.dp),
              color = MaterialTheme.colorScheme.surfaceVariant
            ) {
              Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
              ) {
                Icon(Icons.Default.Lock, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(11.dp))
                Spacer(Modifier.width(3.dp))
                Text(
                  text = "Locked",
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
}

/**
 * TAB 1: COURSES / BATCHES LIBRARY
 */
@Composable
fun CoursesLibraryContent(
  batches: List<Batch>,
  enrolledIds: Set<String>,
  onOpenBatch: (String) -> Unit,
  onToggleEnroll: (String, Boolean) -> Unit
) {
  var filter by remember { mutableStateOf("all") }

  Column(
    modifier = Modifier
      .fillMaxSize()
      .verticalScroll(rememberScrollState())
      .padding(14.dp),
    verticalArrangement = Arrangement.spacedBy(14.dp)
  ) {
    Text(
      text = "All Coaching Batches",
      style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold)
    )

    // Filter Chips: All Batches, My Batches
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      FilterChip(
        selected = filter == "all",
        onClick = { filter = "all" },
        label = { Text("All Batches (${batches.size})") },
        colors = FilterChipDefaults.filterChipColors(
          selectedContainerColor = MaterialTheme.colorScheme.primaryContainer,
          selectedLabelColor = MaterialTheme.colorScheme.onPrimaryContainer
        )
      )
      FilterChip(
        selected = filter == "enrolled",
        onClick = { filter = "enrolled" },
        label = { Text("My Batches (${batches.count { enrolledIds.contains(it.id) }})") },
        colors = FilterChipDefaults.filterChipColors(
          selectedContainerColor = MaterialTheme.colorScheme.primaryContainer,
          selectedLabelColor = MaterialTheme.colorScheme.onPrimaryContainer
        )
      )
    }

    val displayed = if (filter == "enrolled") batches.filter { enrolledIds.contains(it.id) } else batches

    if (displayed.isEmpty()) {
      ElevatedCard(
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth()
      ) {
        Text(
          text = "No batches found in this view.",
          style = MaterialTheme.typography.bodyMedium,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.padding(20.dp)
        )
      }
    } else {
      displayed.forEach { b ->
        val isEnrolled = enrolledIds.contains(b.id)
        M3BatchCardItem(
          batch = b,
          isEnrolled = isEnrolled,
          onSelect = { onOpenBatch(b.id) },
          onToggleEnroll = { onToggleEnroll(b.id, isEnrolled) }
        )
      }
    }
  }
}

/**
 * TAB 2: TEST LIBRARY
 * Cloned 1:1 from `src/components/TestList.tsx` and `M3TestCard.tsx`
 */
@Composable
fun TestLibraryContent(
  tests: List<ExamTest>,
  onSelectTest: (ExamTest) -> Unit
) {
  var searchQuery by remember { mutableStateOf("") }
  val filteredTests = remember(tests, searchQuery) {
    if (searchQuery.isBlank()) tests
    else tests.filter { it.title.contains(searchQuery, ignoreCase = true) }
  }

  Column(
    modifier = Modifier
      .fillMaxSize()
      .verticalScroll(rememberScrollState())
      .padding(14.dp),
    verticalArrangement = Arrangement.spacedBy(14.dp)
  ) {
    Text(
      text = "Test Library",
      style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold)
    )

    // Search bar
    OutlinedTextField(
      value = searchQuery,
      onValueChange = { searchQuery = it },
      placeholder = { Text("Search tests & assessments...") },
      leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
      shape = RoundedCornerShape(16.dp),
      singleLine = true,
      modifier = Modifier.fillMaxWidth(),
      colors = OutlinedTextFieldDefaults.colors(
        focusedContainerColor = MaterialTheme.colorScheme.surface,
        unfocusedContainerColor = MaterialTheme.colorScheme.surface
      )
    )

    filteredTests.forEach { t ->
      ElevatedCard(
        shape = RoundedCornerShape(20.dp),
        colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.elevatedCardElevation(defaultElevation = 1.dp),
        modifier = Modifier
          .fillMaxWidth()
          .clickable { onSelectTest(t) }
      ) {
        Column(
          modifier = Modifier.padding(14.dp),
          verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
          // Row 1: Topic tag & Title
          Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
              text = "MATHEMATICS PRACTICE",
              style = MaterialTheme.typography.labelSmall.copy(
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.5.sp
              ),
              color = MaterialTheme.colorScheme.primary
            )
            Text(
              text = t.title,
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
              color = MaterialTheme.colorScheme.onSurface,
              maxLines = 2,
              overflow = TextOverflow.Ellipsis
            )
          }

          HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.3f))

          // Row 2: Metadata (Left) & New badge + Chevron (Right)
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
              ) {
                Icon(
                  imageVector = Icons.Default.Inventory2,
                  contentDescription = null,
                  tint = MaterialTheme.colorScheme.onSurfaceVariant,
                  modifier = Modifier.size(14.dp)
                )
                Text(
                  text = "${t.totalQuestions} Qs",
                  style = MaterialTheme.typography.labelSmall,
                  color = MaterialTheme.colorScheme.onSurfaceVariant
                )
              }

              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
              ) {
                Icon(
                  imageVector = Icons.Default.Schedule,
                  contentDescription = null,
                  tint = MaterialTheme.colorScheme.tertiary,
                  modifier = Modifier.size(14.dp)
                )
                Text(
                  text = "${t.durationMinutes}m",
                  style = MaterialTheme.typography.labelSmall,
                  color = MaterialTheme.colorScheme.onSurfaceVariant
                )
              }
            }

            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
              Surface(
                shape = CircleShape,
                color = Color(0xFFFFF7ED)
              ) {
                Text(
                  text = "New",
                  style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                  color = Color(0xFFEA580C),
                  modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
                )
              }
              Icon(
                imageVector = Icons.Default.ChevronRight,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(16.dp)
              )
            }
          }
        }
      }
    }
  }
}

/**
 * TAB 3: PERFORMANCE ANALYTICS
 */
@Composable
fun AnalyticsTabOverview(
  attemptsCount: Int,
  onOpenFullAnalytics: () -> Unit
) {
  Column(
    modifier = Modifier
      .fillMaxSize()
      .verticalScroll(rememberScrollState())
      .padding(14.dp),
    verticalArrangement = Arrangement.spacedBy(14.dp)
  ) {
    Text(
      text = "Performance Analytics",
      style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold)
    )

    ElevatedCard(
      shape = RoundedCornerShape(20.dp),
      colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
      elevation = CardDefaults.elevatedCardElevation(defaultElevation = 1.dp),
      modifier = Modifier.fillMaxWidth()
    ) {
      Column(
        modifier = Modifier.padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
      ) {
        Text(
          text = "Overall Summary",
          style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
        )

        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceAround
        ) {
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
              "$attemptsCount",
              style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Black),
              color = MaterialTheme.colorScheme.primary
            )
            Text("Tests Done", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          }
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
              "88%",
              style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Black),
              color = Color(0xFF16A34A)
            )
            Text("Avg Score", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          }
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
              "5 Days",
              style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Black),
              color = Color(0xFFEA580C)
            )
            Text("Streak", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          }
        }
      }
    }

    Button(
      onClick = onOpenFullAnalytics,
      shape = RoundedCornerShape(16.dp),
      modifier = Modifier
        .fillMaxWidth()
        .height(50.dp),
      colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
    ) {
      Text("View Full Analytics & Diagnostics", fontWeight = FontWeight.Bold)
      Spacer(Modifier.width(6.dp))
      Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, modifier = Modifier.size(16.dp))
    }
  }
}

@Composable
fun QuickStudioShortcutCard(
  title: String,
  subtitle: String,
  icon: androidx.compose.ui.graphics.vector.ImageVector,
  accentColor: Color,
  containerColor: Color,
  onClick: () -> Unit
) {
  ElevatedCard(
    shape = RoundedCornerShape(18.dp),
    colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
    elevation = CardDefaults.elevatedCardElevation(defaultElevation = 1.dp),
    modifier = Modifier
      .width(140.dp)
      .clickable { onClick() }
  ) {
    Column(
      modifier = Modifier.padding(14.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
      Surface(
        shape = CircleShape,
        color = accentColor.copy(alpha = 0.16f),
        modifier = Modifier.size(36.dp)
      ) {
        Box(contentAlignment = Alignment.Center) {
          Icon(
            imageVector = icon,
            contentDescription = null,
            tint = accentColor,
            modifier = Modifier.size(18.dp)
          )
        }
      }
      Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
          text = title,
          style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold, fontSize = 13.5.sp),
          color = MaterialTheme.colorScheme.onSurface,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis
        )
        Text(
          text = subtitle,
          style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp),
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis
        )
      }
    }
  }
}
