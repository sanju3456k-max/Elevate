package com.example.elevate.ui.notes

import android.annotation.SuppressLint
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AspectRatio
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.Lightbulb
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Slideshow
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material.icons.filled.VerticalSplit
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CenterAlignedTopAppBar
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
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
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.example.elevate.data.model.HtmlNoteItem
import com.example.elevate.data.model.HtmlProject
import com.example.elevate.data.model.HtmlViewMode
import com.example.elevate.data.model.HtmlViewportMode
import com.example.elevate.data.model.SampleHtmlTemplates
import com.example.elevate.data.repository.ElevateRepository
import com.example.elevate.ui.theme.ElevateTheme

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HtmlNotesStudioScreen(
  onNavigateBack: () -> Unit,
  modifier: Modifier = Modifier
) {
  val projects by ElevateRepository.htmlProjects.collectAsState()

  var selectedProjectId by remember(projects) {
    mutableStateOf(projects.firstOrNull()?.id ?: "")
  }
  val currentProject = projects.find { it.id == selectedProjectId } ?: projects.firstOrNull()

  var selectedNoteId by remember(currentProject) {
    mutableStateOf(currentProject?.files?.firstOrNull()?.id ?: "")
  }
  val currentNote = currentProject?.files?.find { it.id == selectedNoteId }
    ?: currentProject?.files?.firstOrNull()

  var codeBuffer by remember(currentNote?.id) {
    mutableStateOf(currentNote?.code ?: SampleHtmlTemplates.A4_ACADEMIC_DERIVATION)
  }

  var viewMode by remember { mutableStateOf(HtmlViewMode.SPLIT) }
  var viewportMode by remember(currentNote?.id) {
    mutableStateOf(currentNote?.viewportMode ?: HtmlViewportMode.SLIDE)
  }

  var showProjectSheet by remember { mutableStateOf(false) }
  var showNewNoteModal by remember { mutableStateOf(false) }
  var showNewProjectModal by remember { mutableStateOf(false) }

  Scaffold(
    modifier = modifier.fillMaxSize(),
    topBar = {
      TopAppBar(
        onBack = onNavigateBack,
        projectName = currentProject?.name ?: "HTML Studio",
        noteTitle = currentNote?.title ?: "Select Note",
        viewMode = viewMode,
        onViewModeChange = { viewMode = it },
        onOpenProjectManager = { showProjectSheet = true }
      )
    }
  ) { innerPadding ->
    Column(
      modifier = Modifier
        .fillMaxSize()
        .padding(innerPadding)
        .background(MaterialTheme.colorScheme.background)
    ) {
      // 1. TOOLBAR: Viewport Mode Chips & Quick Tags
      HtmlStudioToolbar(
        viewportMode = viewportMode,
        onViewportChange = { newMode ->
          viewportMode = newMode
          currentProject?.let { p ->
            currentNote?.let { n ->
              ElevateRepository.updateNoteViewport(p.id, n.id, newMode)
            }
          }
        },
        onInsertSnippet = { snippet ->
          codeBuffer += "\n$snippet"
          currentProject?.let { p ->
            currentNote?.let { n ->
              ElevateRepository.updateNoteCode(p.id, n.id, codeBuffer)
            }
          }
        }
      )

      // 2. MAIN WORKSPACE (Code, Split, or Preview)
      when (viewMode) {
        HtmlViewMode.EDITOR -> {
          HtmlEditorPane(
            code = codeBuffer,
            onCodeChange = { updated ->
              codeBuffer = updated
              currentProject?.let { p ->
                currentNote?.let { n ->
                  ElevateRepository.updateNoteCode(p.id, n.id, updated)
                }
              }
            },
            modifier = Modifier.fillMaxSize()
          )
        }
        HtmlViewMode.PREVIEW -> {
          HtmlPreviewPane(
            htmlCode = codeBuffer,
            viewportMode = viewportMode,
            modifier = Modifier.fillMaxSize()
          )
        }
        HtmlViewMode.SPLIT -> {
          Column(modifier = Modifier.fillMaxSize()) {
            Box(
              modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
            ) {
              HtmlEditorPane(
                code = codeBuffer,
                onCodeChange = { updated ->
                  codeBuffer = updated
                  currentProject?.let { p ->
                    currentNote?.let { n ->
                      ElevateRepository.updateNoteCode(p.id, n.id, updated)
                    }
                  }
                },
                modifier = Modifier.fillMaxSize()
              )
            }

            Box(
              modifier = Modifier
                .fillMaxWidth()
                .height(4.dp)
                .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.3f))
            )

            Box(
              modifier = Modifier
                .weight(1.2f)
                .fillMaxWidth()
            ) {
              HtmlPreviewPane(
                htmlCode = codeBuffer,
                viewportMode = viewportMode,
                modifier = Modifier.fillMaxSize()
              )
            }
          }
        }
      }
    }
  }

  // Project & Files Manager Bottom Sheet
  if (showProjectSheet) {
    ModalBottomSheet(
      onDismissRequest = { showProjectSheet = false },
      containerColor = MaterialTheme.colorScheme.surface
    ) {
      ProjectManagerSheetContent(
        projects = projects,
        selectedProjectId = selectedProjectId,
        selectedNoteId = selectedNoteId,
        onSelectProject = { pId -> selectedProjectId = pId },
        onSelectNote = { pId, nId ->
          selectedProjectId = pId
          selectedNoteId = nId
          showProjectSheet = false
        },
        onCreateNewNote = {
          showProjectSheet = false
          showNewNoteModal = true
        },
        onCreateNewProject = {
          showProjectSheet = false
          showNewProjectModal = true
        },
        onDismiss = { showProjectSheet = false }
      )
    }
  }

  // Create Note Modal
  if (showNewNoteModal && currentProject != null) {
    CreateHtmlNoteDialog(
      projectId = currentProject.id,
      onDismiss = { showNewNoteModal = false },
      onCreate = { title, template, vMode ->
        ElevateRepository.addNoteToProject(currentProject.id, title, template, vMode)
        showNewNoteModal = false
      }
    )
  }

  // Create Project Modal
  if (showNewProjectModal) {
    CreateProjectDialog(
      onDismiss = { showNewProjectModal = false },
      onCreate = { name, desc ->
        ElevateRepository.createHtmlProject(name, desc)
        showNewProjectModal = false
      }
    )
  }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TopAppBar(
  onBack: () -> Unit,
  projectName: String,
  noteTitle: String,
  viewMode: HtmlViewMode,
  onViewModeChange: (HtmlViewMode) -> Unit,
  onOpenProjectManager: () -> Unit
) {
  CenterAlignedTopAppBar(
    title = {
      Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier.clickable { onOpenProjectManager() }
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
          Text(
            text = noteTitle,
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
          )
          Icon(Icons.Default.Folder, contentDescription = null, modifier = Modifier.size(16.dp))
        }
        Text(
          text = projectName,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.primary
        )
      }
    },
    navigationIcon = {
      IconButton(onClick = onBack) {
        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
      }
    },
    actions = {
      // View Mode Toggle (Code, Split, Preview)
      Row(
        modifier = Modifier
          .padding(end = 8.dp)
          .clip(RoundedCornerShape(8.dp))
          .background(MaterialTheme.colorScheme.surfaceVariant),
        horizontalArrangement = Arrangement.spacedBy(2.dp)
      ) {
        listOf(
          HtmlViewMode.EDITOR to Icons.Default.Code,
          HtmlViewMode.SPLIT to Icons.Default.VerticalSplit,
          HtmlViewMode.PREVIEW to Icons.Default.Visibility
        ).forEach { (mode, icon) ->
          val isSelected = viewMode == mode
          IconButton(
            onClick = { onViewModeChange(mode) },
            modifier = Modifier
              .size(36.dp)
              .background(if (isSelected) MaterialTheme.colorScheme.primaryContainer else Color.Transparent)
          ) {
            Icon(
              imageVector = icon,
              contentDescription = mode.label,
              tint = if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
              modifier = Modifier.size(18.dp)
            )
          }
        }
      }
    },
    colors = TopAppBarDefaults.centerAlignedTopAppBarColors(
      containerColor = MaterialTheme.colorScheme.surface
    )
  )
}

@Composable
fun HtmlStudioToolbar(
  viewportMode: HtmlViewportMode,
  onViewportChange: (HtmlViewportMode) -> Unit,
  onInsertSnippet: (String) -> Unit
) {
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .background(MaterialTheme.colorScheme.surface)
      .padding(horizontal = 12.dp, vertical = 6.dp)
  ) {
    // 1. Viewport Selector
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .horizontalScroll(rememberScrollState()),
      horizontalArrangement = Arrangement.spacedBy(8.dp),
      verticalAlignment = Alignment.CenterVertically
    ) {
      Text(
        text = "Viewport:",
        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
        color = MaterialTheme.colorScheme.onSurfaceVariant
      )

      listOf(
        HtmlViewportMode.SLIDE to Icons.Default.Slideshow,
        HtmlViewportMode.A4 to Icons.Default.AspectRatio,
        HtmlViewportMode.MOBILE to Icons.Default.Tv,
        HtmlViewportMode.DESKTOP to Icons.Default.Fullscreen
      ).forEach { (mode, icon) ->
        FilterChip(
          selected = viewportMode == mode,
          onClick = { onViewportChange(mode) },
          label = { Text(mode.label, style = MaterialTheme.typography.labelSmall) },
          leadingIcon = { Icon(icon, contentDescription = null, modifier = Modifier.size(14.dp)) }
        )
      }
    }

    Spacer(Modifier.height(4.dp))

    // 2. Quick HTML & Math Snippet Buttons
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .horizontalScroll(rememberScrollState()),
      horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
      Text(
        text = "Insert:",
        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.align(Alignment.CenterVertically)
      )

      SnippetChip("+ KaTeX Math") {
        onInsertSnippet("<div class=\"math-display\">\\int_{0}^{\\pi} \\sin(x) \\, dx = 2</div>")
      }
      SnippetChip("+ Theorem Box") {
        onInsertSnippet("<div class=\"theorem-box\">\n  <div class=\"theorem-title\">Theorem Name</div>\n  <p>Statement here...</p>\n</div>")
      }
      SnippetChip("+ Exam Trap") {
        onInsertSnippet("<div class=\"trap-card\">\n  <strong>⚠️ Exam Trap:</strong> Always watch out for boundary conditions!\n</div>")
      }
      SnippetChip("+ Formula Card") {
        onInsertSnippet("<div class=\"card\">\n  <div class=\"card-title\">Concept</div>\n  <div class=\"formula-box\">E = mc<sup>2</sup></div>\n</div>")
      }
      SnippetChip("+ Table") {
        onInsertSnippet("<table>\n  <tr><th>Formula</th><th>Use Case</th></tr>\n  <tr><td>d = v&middot;t</td><td>Uniform Motion</td></tr>\n</table>")
      }
    }
  }
}

@Composable
fun SnippetChip(label: String, onClick: () -> Unit) {
  Surface(
    shape = RoundedCornerShape(6.dp),
    color = MaterialTheme.colorScheme.surfaceVariant,
    modifier = Modifier.clickable { onClick() }
  ) {
    Text(
      text = label,
      style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp),
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
    )
  }
}

@Composable
fun HtmlEditorPane(
  code: String,
  onCodeChange: (String) -> Unit,
  modifier: Modifier = Modifier
) {
  Box(
    modifier = modifier
      .background(Color(0xFF0F172A))
      .padding(8.dp)
  ) {
    OutlinedTextField(
      value = code,
      onValueChange = onCodeChange,
      modifier = Modifier.fillMaxSize(),
      textStyle = TextStyle(
        fontFamily = FontFamily.Monospace,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        color = Color(0xFFF8FAFC)
      ),
      colors = androidx.compose.material3.TextFieldDefaults.colors(
        focusedContainerColor = Color(0xFF0F172A),
        unfocusedContainerColor = Color(0xFF0F172A),
        focusedIndicatorColor = Color(0xFF38BDF8),
        unfocusedIndicatorColor = Color(0xFF334155)
      )
    )
  }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun HtmlPreviewPane(
  htmlCode: String,
  viewportMode: HtmlViewportMode,
  modifier: Modifier = Modifier
) {
  val isInspection = LocalInspectionMode.current

  Box(
    modifier = modifier
      .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
      .padding(12.dp),
    contentAlignment = Alignment.Center
  ) {
    // Aspect Ratio & Container Styling Based on Viewport Mode
    val containerModifier = when (viewportMode) {
      HtmlViewportMode.SLIDE -> Modifier
        .fillMaxWidth()
        .aspectRatio(16f / 9f)
        .shadow(8.dp, RoundedCornerShape(12.dp))
        .clip(RoundedCornerShape(12.dp))
        .background(Color(0xFF0F172A))
      HtmlViewportMode.A4 -> Modifier
        .fillMaxWidth(0.92f)
        .aspectRatio(1f / 1.414f)
        .shadow(8.dp, RoundedCornerShape(6.dp))
        .clip(RoundedCornerShape(6.dp))
        .background(Color.White)
      HtmlViewportMode.MOBILE -> Modifier
        .fillMaxWidth(0.65f)
        .aspectRatio(9f / 16f)
        .shadow(8.dp, RoundedCornerShape(16.dp))
        .border(2.dp, Color(0xFF334155), RoundedCornerShape(16.dp))
        .clip(RoundedCornerShape(16.dp))
        .background(Color.White)
      HtmlViewportMode.DESKTOP -> Modifier
        .fillMaxSize()
        .shadow(4.dp, RoundedCornerShape(8.dp))
        .clip(RoundedCornerShape(8.dp))
        .background(Color.White)
    }

    Box(modifier = containerModifier) {
      if (isInspection) {
        // Compose Preview Simulation (Crisp Layoutlib render)
        SimulatedHtmlCanvas(htmlCode = htmlCode, viewportMode = viewportMode)
      } else {
        // Real Android WebView for production device execution
        AndroidView(
          modifier = Modifier.fillMaxSize(),
          factory = { context ->
            WebView(context).apply {
              settings.javaScriptEnabled = true
              settings.domStorageEnabled = true
              settings.loadWithOverviewMode = true
              settings.useWideViewPort = true
              webViewClient = WebViewClient()
              loadDataWithBaseURL("https://cdn.jsdelivr.net", htmlCode, "text/html", "UTF-8", null)
            }
          },
          update = { webView ->
            webView.loadDataWithBaseURL("https://cdn.jsdelivr.net", htmlCode, "text/html", "UTF-8", null)
          }
        )
      }
    }
  }
}

@Composable
fun SimulatedHtmlCanvas(
  htmlCode: String,
  viewportMode: HtmlViewportMode
) {
  val isDarkSlide = viewportMode == HtmlViewportMode.SLIDE
  val bgCol = if (isDarkSlide) Color(0xFF0F172A) else Color(0xFFF8FAFC)
  val textCol = if (isDarkSlide) Color(0xFFF8FAFC) else Color(0xFF0F172A)

  Column(
    modifier = Modifier
      .fillMaxSize()
      .background(bgCol)
      .padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp)
  ) {
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.SpaceBetween,
      verticalAlignment = Alignment.CenterVertically
    ) {
      Surface(
        color = if (isDarkSlide) Color(0x336366F1) else Color(0xFFDBEAFE),
        shape = RoundedCornerShape(12.dp)
      ) {
        Text(
          text = if (isDarkSlide) "SLIDE PRESENTATION" else "A4 ACADEMIC NOTE",
          style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
          color = if (isDarkSlide) Color(0xFF818CF8) else Color(0xFF1D4ED8),
          modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)
        )
      }
      Text(
        text = "KaTeX 0.16.21 Active",
        style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
        color = textCol.copy(alpha = 0.6f)
      )
    }

    Text(
      text = if (isDarkSlide) "Cayley-Hamilton Theorem & Inverse Shortcut" else "Definite Integrals as Riemann Limit",
      style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
      color = textCol
    )

    // Theorem Box
    Surface(
      shape = RoundedCornerShape(8.dp),
      color = if (isDarkSlide) Color(0xFF1E293B) else Color(0xFFEFF6FF),
      border = androidx.compose.foundation.BorderStroke(1.dp, if (isDarkSlide) Color(0xFF334155) else Color(0xFFBFDBFE)),
      modifier = Modifier.fillMaxWidth()
    ) {
      Column(modifier = Modifier.padding(10.dp)) {
        Text(
          text = "Fundamental Theorem / Formula",
          style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
          color = if (isDarkSlide) Color(0xFF38BDF8) else Color(0xFF1E40AF)
        )
        Text(
          text = if (isDarkSlide) "|A - λI| = 0  ⇒  p(A) = O" else "lim(n→∞) Σ (1/n) · f(r/n) = ∫₀¹ f(x) dx",
          style = MaterialTheme.typography.bodyMedium.copy(
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.Bold
          ),
          color = if (isDarkSlide) Color(0xFFFBBF24) else Color(0xFF1E3A8A),
          modifier = Modifier.padding(top = 4.dp)
        )
      }
    }

    // Exam Trap Alert
    Surface(
      shape = RoundedCornerShape(8.dp),
      color = if (isDarkSlide) Color(0xFF31151F) else Color(0xFFFFF1F2),
      border = androidx.compose.foundation.BorderStroke(1.dp, if (isDarkSlide) Color(0xFF881337) else Color(0xFFFECDD3)),
      modifier = Modifier.fillMaxWidth()
    ) {
      Text(
        text = "⚠️ Exam Trap: Always watch limits as r ranges from 1 to n.",
        style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp),
        color = if (isDarkSlide) Color(0xFFFDA4AF) else Color(0xFF881337),
        modifier = Modifier.padding(8.dp)
      )
    }
  }
}

@Composable
fun ProjectManagerSheetContent(
  projects: List<HtmlProject>,
  selectedProjectId: String,
  selectedNoteId: String,
  onSelectProject: (String) -> Unit,
  onSelectNote: (String, String) -> Unit,
  onCreateNewNote: () -> Unit,
  onCreateNewProject: () -> Unit,
  onDismiss: () -> Unit
) {
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .padding(16.dp)
      .verticalScroll(rememberScrollState()),
    verticalArrangement = Arrangement.spacedBy(16.dp)
  ) {
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.SpaceBetween,
      verticalAlignment = Alignment.CenterVertically
    ) {
      Text(
        text = "Projects & Notes Repository",
        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
      )
      IconButton(onClick = onDismiss) {
        Icon(Icons.Default.Close, contentDescription = "Close")
      }
    }

    // Projects List
    projects.forEach { proj ->
      val isProjectSelected = proj.id == selectedProjectId
      OutlinedCard(
        modifier = Modifier
          .fillMaxWidth()
          .clickable { onSelectProject(proj.id) },
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.outlinedCardColors(
          containerColor = if (isProjectSelected) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.25f)
          else MaterialTheme.colorScheme.surface
        )
      ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
          ) {
            Text(
              text = proj.name,
              style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onSurface
            )
            Surface(
              shape = RoundedCornerShape(6.dp),
              color = MaterialTheme.colorScheme.primary.copy(alpha = 0.15f)
            ) {
              Text(
                text = "${proj.files.size} notes",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
              )
            }
          }

          if (proj.description.isNotBlank()) {
            Text(
              text = proj.description,
              style = MaterialTheme.typography.bodySmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant
            )
          }

          // Note items
          proj.files.forEach { file ->
            val isNoteActive = isProjectSelected && file.id == selectedNoteId
            Surface(
              modifier = Modifier
                .fillMaxWidth()
                .clickable { onSelectNote(proj.id, file.id) },
              shape = RoundedCornerShape(8.dp),
              color = if (isNoteActive) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant
            ) {
              Row(
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
              ) {
                Text(
                  text = file.title,
                  style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Medium),
                  color = if (isNoteActive) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant
                )
                Text(
                  text = file.viewportMode.label,
                  style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                  color = if (isNoteActive) MaterialTheme.colorScheme.onPrimary.copy(alpha = 0.8f) else MaterialTheme.colorScheme.primary
                )
              }
            }
          }
        }
      }
    }

    // Actions
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
      OutlinedButton(
        onClick = onCreateNewProject,
        modifier = Modifier.weight(1f)
      ) {
        Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(4.dp))
        Text("New Project")
      }
      Button(
        onClick = onCreateNewNote,
        modifier = Modifier.weight(1f)
      ) {
        Icon(Icons.Default.Code, contentDescription = null, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(4.dp))
        Text("+ HTML Note")
      }
    }
  }
}

@Composable
fun CreateHtmlNoteDialog(
  projectId: String,
  onDismiss: () -> Unit,
  onCreate: (title: String, template: String, viewportMode: HtmlViewportMode) -> Unit
) {
  var title by remember { mutableStateOf("") }
  var selectedTemplate by remember { mutableStateOf("SLIDE") }

  androidx.compose.material3.AlertDialog(
    onDismissRequest = onDismiss,
    title = { Text("Create HTML Note") },
    text = {
      Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        OutlinedTextField(
          value = title,
          onValueChange = { title = it },
          label = { Text("Note Title") },
          placeholder = { Text("e.g. Wave Optics Formula Deck") },
          modifier = Modifier.fillMaxWidth()
        )

        Text("Select Starter Template:", style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold))

        listOf(
          "SLIDE" to ("16:9 Presentation Deck" to SampleHtmlTemplates.SLIDE_PRESENTATION),
          "A4" to ("A4 Academic Derivation" to SampleHtmlTemplates.A4_ACADEMIC_DERIVATION),
          "BLANK" to ("Blank HTML5 Canvas" to SampleHtmlTemplates.BLANK_CANVAS)
        ).forEach { (key, pair) ->
          val (name, _) = pair
          Surface(
            shape = RoundedCornerShape(8.dp),
            color = if (selectedTemplate == key) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant,
            modifier = Modifier
              .fillMaxWidth()
              .clickable { selectedTemplate = key }
          ) {
            Text(
              text = name,
              style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Medium),
              color = if (selectedTemplate == key) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
              modifier = Modifier.padding(10.dp)
            )
          }
        }
      }
    },
    confirmButton = {
      Button(
        onClick = {
          val (template, vMode) = when (selectedTemplate) {
            "A4" -> SampleHtmlTemplates.A4_ACADEMIC_DERIVATION to HtmlViewportMode.A4
            "BLANK" -> SampleHtmlTemplates.BLANK_CANVAS to HtmlViewportMode.MOBILE
            else -> SampleHtmlTemplates.SLIDE_PRESENTATION to HtmlViewportMode.SLIDE
          }
          onCreate(title.ifBlank { "Untitled Note" }, template, vMode)
        }
      ) {
        Text("Create")
      }
    },
    dismissButton = {
      OutlinedButton(onClick = onDismiss) {
        Text("Cancel")
      }
    }
  )
}

@Composable
fun CreateProjectDialog(
  onDismiss: () -> Unit,
  onCreate: (name: String, desc: String) -> Unit
) {
  var name by remember { mutableStateOf("") }
  var desc by remember { mutableStateOf("") }

  androidx.compose.material3.AlertDialog(
    onDismissRequest = onDismiss,
    title = { Text("Create New Project") },
    text = {
      Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        OutlinedTextField(
          value = name,
          onValueChange = { name = it },
          label = { Text("Project Name") },
          placeholder = { Text("e.g. Organic Chemistry Reactions") },
          modifier = Modifier.fillMaxWidth()
        )
        OutlinedTextField(
          value = desc,
          onValueChange = { desc = it },
          label = { Text("Description") },
          placeholder = { Text("Reaction mechanisms, reagents, and cheat sheets.") },
          modifier = Modifier.fillMaxWidth()
        )
      }
    },
    confirmButton = {
      Button(
        onClick = {
          if (name.isNotBlank()) onCreate(name, desc)
        }
      ) {
        Text("Create Project")
      }
    },
    dismissButton = {
      OutlinedButton(onClick = onDismiss) {
        Text("Cancel")
      }
    }
  )
}

@Preview(name = "HtmlNotesStudioScreen - Light", showBackground = true, widthDp = 390, heightDp = 844)
@Composable
fun HtmlNotesStudioScreenLightPreview() {
  ElevateTheme(darkTheme = false) {
    HtmlNotesStudioScreen(onNavigateBack = {})
  }
}

@Preview(name = "HtmlNotesStudioScreen - Dark", showBackground = true, widthDp = 390, heightDp = 844)
@Composable
fun HtmlNotesStudioScreenDarkPreview() {
  ElevateTheme(darkTheme = true) {
    HtmlNotesStudioScreen(onNavigateBack = {})
  }
}
