package com.example.elevate.ui.notes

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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.Book
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Lightbulb
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.Warning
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
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.TextButton
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.elevate.data.model.DocumentNote
import com.example.elevate.data.model.NoteTag
import com.example.elevate.data.model.NotesResource
import com.example.elevate.data.model.RevisionNote
import com.example.elevate.data.repository.ElevateRepository
import com.example.elevate.ui.theme.ElevateTheme

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NotesStudioScreen(
  modifier: Modifier = Modifier,
  onNavigateBack: () -> Unit = {},
  onStartTest: (String) -> Unit = {},
  onOpenHtmlStudio: () -> Unit = {}
) {
  val revisionNotes by ElevateRepository.revisionNotes.collectAsState()
  val documentNotes by ElevateRepository.documentNotes.collectAsState()
  val resources by ElevateRepository.resources.collectAsState()

  var selectedTab by remember { mutableIntStateOf(0) }
  var searchQuery by remember { mutableStateOf("") }
  var isSearchVisible by remember { mutableStateOf(false) }
  var selectedTagFilter by remember { mutableStateOf("ALL") }
  var selectedTopicFilter by remember { mutableStateOf("ALL") }

  var showCreateSheet by remember { mutableStateOf(false) }
  var activeReadingDoc by remember { mutableStateOf<DocumentNote?>(null) }
  val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

  val filteredRevisionNotes = remember(revisionNotes, searchQuery, selectedTagFilter, selectedTopicFilter) {
    revisionNotes.filter { note ->
      val matchesSearch = searchQuery.isBlank() ||
          note.title.contains(searchQuery, ignoreCase = true) ||
          note.mathLatex.contains(searchQuery, ignoreCase = true) ||
          note.topic.contains(searchQuery, ignoreCase = true)

      val matchesTag = when (selectedTagFilter) {
        "FORMULA" -> note.tag == NoteTag.FORMULA
        "TRICK" -> note.tag == NoteTag.TRICK
        "MISTAKE" -> note.tag == NoteTag.MISTAKE
        "BOOKMARKED" -> note.isBookmarked
        else -> true
      }

      val matchesTopic = when (selectedTopicFilter) {
        "CALCULUS" -> note.topic.contains("Calculus", ignoreCase = true)
        "GEOMETRY" -> note.topic.contains("Geometry", ignoreCase = true)
        "VECTORS" -> note.topic.contains("Vector", ignoreCase = true)
        "ALGEBRA" -> note.topic.contains("Algebra", ignoreCase = true)
        else -> true
      }

      matchesSearch && matchesTag && matchesTopic
    }
  }

  Scaffold(
    modifier = modifier.fillMaxSize(),
    topBar = {
      CenterAlignedTopAppBar(
        title = {
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
              text = "Notes Studio",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
            )
            Text(
              text = "Formulas, Short Tricks & Deep Dives",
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
          IconButton(onClick = onOpenHtmlStudio) {
            Icon(Icons.Default.Code, contentDescription = "HTML Notes Studio", tint = MaterialTheme.colorScheme.primary)
          }
          IconButton(onClick = { isSearchVisible = !isSearchVisible }) {
            Icon(Icons.Default.Search, contentDescription = "Search")
          }
          IconButton(onClick = { showCreateSheet = true }) {
            Icon(Icons.Default.Add, contentDescription = "Add Note", tint = MaterialTheme.colorScheme.primary)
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
      // 0. STUDIO MODE SWITCHER (Formula Bank vs HTML Studio)
      Surface(
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
        modifier = Modifier.fillMaxWidth()
      ) {
        Row(
          modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 6.dp),
          horizontalArrangement = Arrangement.spacedBy(8.dp),
          verticalAlignment = Alignment.CenterVertically
        ) {
          FilterChip(
            selected = true,
            onClick = {},
            label = { Text("Formula Bank", style = MaterialTheme.typography.labelSmall) },
            leadingIcon = { Icon(Icons.Default.Book, contentDescription = null, modifier = Modifier.size(14.dp)) }
          )
          FilterChip(
            selected = false,
            onClick = onOpenHtmlStudio,
            label = { Text("HTML Studio", style = MaterialTheme.typography.labelSmall) },
            leadingIcon = { Icon(Icons.Default.Code, contentDescription = null, modifier = Modifier.size(14.dp)) }
          )
        }
      }

      // 1. PRIMARY MODE TABS
      PrimaryTabRow(selectedTabIndex = selectedTab) {
        Tab(
          selected = selectedTab == 0,
          onClick = { selectedTab = 0 },
          text = { Text("Formula Bank (${revisionNotes.size})") },
          icon = { Icon(Icons.Default.Lightbulb, contentDescription = null, modifier = Modifier.size(18.dp)) }
        )
        Tab(
          selected = selectedTab == 1,
          onClick = { selectedTab = 1 },
          text = { Text("Deep Dive Docs (${documentNotes.size})") },
          icon = { Icon(Icons.Default.MenuBook, contentDescription = null, modifier = Modifier.size(18.dp)) }
        )
        Tab(
          selected = selectedTab == 2,
          onClick = { selectedTab = 2 },
          text = { Text("PDF DPPs (${resources.size})") },
          icon = { Icon(Icons.Default.PictureAsPdf, contentDescription = null, modifier = Modifier.size(18.dp)) }
        )
      }

      // 2. SEARCH BAR (If toggled)
      if (isSearchVisible) {
        OutlinedTextField(
          value = searchQuery,
          onValueChange = { searchQuery = it },
          placeholder = { Text("Search formulas, tricks, or topics...") },
          modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp),
          shape = RoundedCornerShape(12.dp),
          trailingIcon = {
            if (searchQuery.isNotBlank()) {
              IconButton(onClick = { searchQuery = "" }) {
                Icon(Icons.Default.Close, contentDescription = "Clear")
              }
            }
          }
        )
      }

      // 3. TAB VIEW CONTENT
      when (selectedTab) {
        0 -> {
          // TAB 0: REVISION NOTES & FORMULA BANK
          Column(
            modifier = Modifier
              .fillMaxSize()
              .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
          ) {
            // Tag Filter Chips
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
              listOf(
                "ALL" to "All (${revisionNotes.size})",
                "FORMULA" to "Formulas",
                "TRICK" to "Short Tricks",
                "MISTAKE" to "Mistakes",
                "BOOKMARKED" to "Saved (${revisionNotes.count { it.isBookmarked }})"
              ).forEach { (k, t) ->
                FilterChip(
                  selected = selectedTagFilter == k,
                  onClick = { selectedTagFilter = k },
                  label = { Text(t, style = MaterialTheme.typography.labelSmall) }
                )
              }
            }

            // Topic Filter Chips
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
              listOf(
                "ALL" to "All Topics",
                "CALCULUS" to "Calculus",
                "GEOMETRY" to "Conics",
                "VECTORS" to "Vectors",
                "ALGEBRA" to "Algebra"
              ).forEach { (k, t) ->
                FilterChip(
                  selected = selectedTopicFilter == k,
                  onClick = { selectedTopicFilter = k },
                  label = { Text(t, style = MaterialTheme.typography.labelSmall) }
                )
              }
            }

            // Revision Notes List
            if (filteredRevisionNotes.isEmpty()) {
              Box(
                modifier = Modifier
                  .fillMaxSize()
                  .padding(top = 40.dp),
                contentAlignment = Alignment.Center
              ) {
                Text(
                  text = "No notes found matching your filters.",
                  style = MaterialTheme.typography.bodyMedium,
                  color = MaterialTheme.colorScheme.onSurfaceVariant
                )
              }
            } else {
              LazyColumn(
                modifier = Modifier.fillMaxSize(),
                verticalArrangement = Arrangement.spacedBy(14.dp)
              ) {
                items(filteredRevisionNotes, key = { it.id }) { note ->
                  RevisionNoteCardItem(
                    note = note,
                    onToggleBookmark = { ElevateRepository.toggleBookmark(note.id) },
                    onDelete = { ElevateRepository.deleteRevisionNote(note.id) },
                    onPracticeInCbt = { note.attachedTestId?.let { onStartTest(it) } }
                  )
                }
              }
            }
          }
        }
        1 -> {
          // TAB 1: DEEP DIVE DOCUMENTS
          LazyColumn(
            modifier = Modifier
              .fillMaxSize()
              .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
          ) {
            item {
              Surface(
                shape = RoundedCornerShape(12.dp),
                color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.35f),
                modifier = Modifier.fillMaxWidth()
              ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                  Text(
                    text = "JEE Advanced Academic Deep Dives",
                    style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                    color = MaterialTheme.colorScheme.primary
                  )
                  Text(
                    text = "Comprehensive concept treatises with KaTeX mathematical rigor, derivations, and proofs.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                  )
                }
              }
            }

            items(documentNotes, key = { it.id }) { doc ->
              Card(
                modifier = Modifier
                  .fillMaxWidth()
                  .clickable { activeReadingDoc = doc },
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
              ) {
                Column(
                  modifier = Modifier.padding(16.dp),
                  verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                  Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                  ) {
                    Surface(
                      shape = RoundedCornerShape(6.dp),
                      color = MaterialTheme.colorScheme.primary.copy(alpha = 0.12f)
                    ) {
                      Text(
                        text = doc.category,
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                      )
                    }
                    Text(
                      text = "${doc.readingTimeMinutes} min read",
                      style = MaterialTheme.typography.labelSmall,
                      color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                  }

                  Text(
                    text = doc.title,
                    style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                    color = MaterialTheme.colorScheme.onSurface
                  )

                  Text(
                    text = doc.summary,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                  )

                  // Key Equations Pill
                  if (doc.keyEquations.isNotEmpty()) {
                    Surface(
                      shape = RoundedCornerShape(8.dp),
                      color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                      modifier = Modifier.fillMaxWidth()
                    ) {
                      Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        doc.keyEquations.forEach { eq ->
                          Text(
                            text = eq,
                            style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold),
                            color = MaterialTheme.colorScheme.primary
                          )
                        }
                      }
                    }
                  }

                  Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End
                  ) {
                    Text(
                      text = "Read Deep Dive →",
                      style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                      color = MaterialTheme.colorScheme.primary
                    )
                  }
                }
              }
            }
          }
        }
        2 -> {
          // TAB 2: PDF & DPP RESOURCES
          LazyColumn(
            modifier = Modifier
              .fillMaxSize()
              .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
          ) {
            items(resources, key = { it.id }) { res ->
              Card(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)
              ) {
                Row(
                  modifier = Modifier
                    .fillMaxWidth()
                    .padding(14.dp),
                  horizontalArrangement = Arrangement.SpaceBetween,
                  verticalAlignment = Alignment.CenterVertically
                ) {
                  Row(
                    modifier = Modifier.weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically
                  ) {
                    Surface(
                      shape = CircleShape,
                      color = if (res.type == "PDF") Color(0xFFDC2626).copy(alpha = 0.12f) else Color(0xFF0284C7).copy(alpha = 0.12f),
                      modifier = Modifier.size(42.dp)
                    ) {
                      Box(contentAlignment = Alignment.Center) {
                        Icon(
                          imageVector = if (res.type == "PDF") Icons.Default.PictureAsPdf else Icons.Default.Visibility,
                          contentDescription = null,
                          tint = if (res.type == "PDF") Color(0xFFDC2626) else Color(0xFF0284C7),
                          modifier = Modifier.size(20.dp)
                        )
                      }
                    }

                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                      Text(
                        text = res.title,
                        style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                      )
                      Text(
                        text = "${res.type} • ${res.size} • ${res.pages} Page(s)",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                      )
                    }
                  }

                  IconButton(onClick = { /* Download */ }) {
                    Icon(Icons.Default.Download, contentDescription = "Download", tint = MaterialTheme.colorScheme.primary)
                  }
                }
              }
            }
          }
        }
      }

      // 4. CREATE REVISION NOTE BOTTOM SHEET
      if (showCreateSheet) {
        ModalBottomSheet(
          onDismissRequest = { showCreateSheet = false },
          sheetState = sheetState
        ) {
          CreateRevisionNoteSheetContent(
            onDismiss = { showCreateSheet = false },
            onSave = { newNote ->
              ElevateRepository.addRevisionNote(newNote)
              showCreateSheet = false
            }
          )
        }
      }

      // 5. DEEP DIVE READING DIALOG
      activeReadingDoc?.let { doc ->
        ModalBottomSheet(
          onDismissRequest = { activeReadingDoc = null },
          sheetState = sheetState
        ) {
          Column(
            modifier = Modifier
              .fillMaxWidth()
              .padding(horizontal = 20.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
          ) {
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically
            ) {
              Column {
                Text(
                  text = doc.title,
                  style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
                )
                Text(
                  text = "${doc.category} • ${doc.readingTimeMinutes} min read",
                  style = MaterialTheme.typography.labelSmall,
                  color = MaterialTheme.colorScheme.primary
                )
              }
              IconButton(onClick = { activeReadingDoc = null }) {
                Icon(Icons.Default.Close, contentDescription = "Close")
              }
            }

            Text(
              text = doc.summary,
              style = MaterialTheme.typography.bodyMedium,
              lineHeight = 22.sp
            )

            Surface(
              shape = RoundedCornerShape(12.dp),
              color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
              modifier = Modifier.fillMaxWidth()
            ) {
              Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Core Master Equations:", style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold))
                doc.keyEquations.forEach { eq ->
                  Text(
                    text = eq,
                    style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold),
                    color = MaterialTheme.colorScheme.primary
                  )
                }
              }
            }

            Button(
              onClick = { activeReadingDoc = null },
              modifier = Modifier.fillMaxWidth(),
              shape = RoundedCornerShape(12.dp),
              colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
            ) {
              Text("Close Document")
            }
            Spacer(Modifier.height(16.dp))
          }
        }
      }
    }
  }
}

@Composable
fun RevisionNoteCardItem(
  note: RevisionNote,
  onToggleBookmark: () -> Unit,
  onDelete: () -> Unit,
  onPracticeInCbt: () -> Unit
) {
  val tagColor = when (note.tag) {
    NoteTag.FORMULA -> Color(0xFF0284C7)
    NoteTag.TRICK -> Color(0xFFEA580C)
    NoteTag.MISTAKE -> Color(0xFFDC2626)
    NoteTag.TABLE -> Color(0xFF0D9488)
    NoteTag.GENERAL -> Color(0xFF64748B)
  }

  Card(
    modifier = Modifier.fillMaxWidth(),
    shape = RoundedCornerShape(16.dp),
    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    border = androidx.compose.foundation.BorderStroke(1.dp, tagColor.copy(alpha = 0.35f))
  ) {
    Column(
      modifier = Modifier.padding(16.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
      // Header: Tag badge + Topic + Bookmark icon
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
          Surface(
            shape = RoundedCornerShape(6.dp),
            color = tagColor.copy(alpha = 0.12f)
          ) {
            Text(
              text = note.tag.label,
              style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
              color = tagColor,
              modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
            )
          }
          Text(
            text = note.topic,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
          )
        }

        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
          IconButton(onClick = onToggleBookmark, modifier = Modifier.size(28.dp)) {
            Icon(
              imageVector = if (note.isBookmarked) Icons.Default.Bookmark else Icons.Default.BookmarkBorder,
              contentDescription = "Bookmark",
              tint = if (note.isBookmarked) Color(0xFFEAB308) else MaterialTheme.colorScheme.onSurfaceVariant,
              modifier = Modifier.size(20.dp)
            )
          }
          IconButton(onClick = onDelete, modifier = Modifier.size(28.dp)) {
            Icon(
              imageVector = Icons.Default.Delete,
              contentDescription = "Delete",
              tint = MaterialTheme.colorScheme.error,
              modifier = Modifier.size(18.dp)
            )
          }
        }
      }

      // Title
      Text(
        text = note.title,
        style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
        color = MaterialTheme.colorScheme.onSurface
      )

      // KaTeX Math Box
      Surface(
        shape = RoundedCornerShape(10.dp),
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
        modifier = Modifier.fillMaxWidth()
      ) {
        Text(
          text = note.mathLatex,
          style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold),
          color = MaterialTheme.colorScheme.primary,
          modifier = Modifier.padding(12.dp)
        )
      }

      // Explanation
      Text(
        text = note.explanation,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
      )

      // Key Shortcuts List
      if (note.keyShortcuts.isNotEmpty()) {
        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
          note.keyShortcuts.forEach { tip ->
            Row(
              horizontalArrangement = Arrangement.spacedBy(6.dp),
              verticalAlignment = Alignment.Top
            ) {
              Text("•", style = MaterialTheme.typography.bodySmall, color = tagColor)
              Text(
                text = tip,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurface
              )
            }
          }
        }
      }

      // Practice in CBT Action Link
      if (note.attachedTestId != null) {
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.End
        ) {
          TextButton(onClick = onPracticeInCbt) {
            Text("Practice in CBT", style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold))
            Spacer(Modifier.width(4.dp))
            Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, modifier = Modifier.size(14.dp))
          }
        }
      }
    }
  }
}

@Composable
fun CreateRevisionNoteSheetContent(
  onDismiss: () -> Unit,
  onSave: (RevisionNote) -> Unit
) {
  var title by remember { mutableStateOf("") }
  var topic by remember { mutableStateOf("Calculus & Integrals") }
  var tag by remember { mutableStateOf(NoteTag.FORMULA) }
  var mathLatex by remember { mutableStateOf("\\int e^x (f(x) + f'(x)) \\, dx = e^x f(x) + C") }
  var explanation by remember { mutableStateOf("Standard classic integral pattern for JEE Advanced.") }
  var shortcutTip by remember { mutableStateOf("Identify derivative term first before integrating.") }

  Column(
    modifier = Modifier
      .fillMaxWidth()
      .padding(horizontal = 20.dp, vertical = 14.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp)
  ) {
    Text(
      text = "Author Revision Note",
      style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
    )

    OutlinedTextField(
      value = title,
      onValueChange = { title = it },
      label = { Text("Note Title") },
      placeholder = { Text("e.g. Exponential Derivative Shortcut") },
      modifier = Modifier.fillMaxWidth(),
      shape = RoundedCornerShape(12.dp)
    )

    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
      OutlinedTextField(
        value = topic,
        onValueChange = { topic = it },
        label = { Text("Topic") },
        modifier = Modifier.weight(1f),
        shape = RoundedCornerShape(12.dp)
      )

      // Tag selector chips
      Column(modifier = Modifier.weight(1f)) {
        Text("Tag Category", style = MaterialTheme.typography.labelSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
          listOf(NoteTag.FORMULA, NoteTag.TRICK, NoteTag.MISTAKE).forEach { t ->
            Surface(
              shape = RoundedCornerShape(6.dp),
              color = if (tag == t) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant,
              modifier = Modifier.clickable { tag = t }
            ) {
              Text(
                text = t.label,
                style = MaterialTheme.typography.labelSmall,
                color = if (tag == t) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 6.dp, vertical = 4.dp)
              )
            }
          }
        }
      }
    }

    OutlinedTextField(
      value = mathLatex,
      onValueChange = { mathLatex = it },
      label = { Text("KaTeX / LaTeX Math Formula") },
      modifier = Modifier.fillMaxWidth(),
      shape = RoundedCornerShape(12.dp)
    )

    OutlinedTextField(
      value = explanation,
      onValueChange = { explanation = it },
      label = { Text("Concept Explanation & Derivation") },
      modifier = Modifier.fillMaxWidth(),
      shape = RoundedCornerShape(12.dp)
    )

    OutlinedTextField(
      value = shortcutTip,
      onValueChange = { shortcutTip = it },
      label = { Text("Faculty Shortcut Rule") },
      modifier = Modifier.fillMaxWidth(),
      shape = RoundedCornerShape(12.dp)
    )

    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
      OutlinedButton(
        onClick = onDismiss,
        modifier = Modifier.weight(1f),
        shape = RoundedCornerShape(12.dp)
      ) {
        Text("Cancel")
      }
      Button(
        onClick = {
          if (title.isNotBlank()) {
            val newNote = RevisionNote(
              id = "custom-note-${System.currentTimeMillis()}",
              title = title,
              topic = topic,
              tag = tag,
              mathLatex = mathLatex,
              explanation = explanation,
              keyShortcuts = if (shortcutTip.isNotBlank()) listOf(shortcutTip) else emptyList(),
              isBookmarked = true
            )
            onSave(newNote)
          }
        },
        enabled = title.isNotBlank(),
        modifier = Modifier.weight(1f),
        shape = RoundedCornerShape(12.dp),
        colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
      ) {
        Text("Save Note")
      }
    }
    Spacer(Modifier.height(16.dp))
  }
}

@Preview(name = "Notes Studio Light", showBackground = true)
@Composable
fun NotesStudioScreenLightPreview() {
  ElevateTheme(darkTheme = false) {
    NotesStudioScreen()
  }
}

@Preview(name = "Notes Studio Dark", showBackground = true)
@Composable
fun NotesStudioScreenDarkPreview() {
  ElevateTheme(darkTheme = true) {
    NotesStudioScreen()
  }
}
