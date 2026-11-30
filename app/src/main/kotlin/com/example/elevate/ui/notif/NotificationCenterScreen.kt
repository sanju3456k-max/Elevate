package com.example.elevate.ui.notif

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
import androidx.compose.material.icons.automirrored.filled.Assignment
import androidx.compose.material.icons.filled.Campaign
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.DoneAll
import androidx.compose.material.icons.filled.NotificationsNone
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Schedule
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
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.example.elevate.data.model.NotificationSampleData
import com.example.elevate.data.model.NotificationType
import com.example.elevate.data.model.RealUpdateNotification
import com.example.elevate.ui.theme.ElevateTheme

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NotificationCenterScreen(
  modifier: Modifier = Modifier,
  onNavigateBack: () -> Unit = {},
  onOpenLecture: (String, String) -> Unit = { _, _ -> },
  onOpenTest: (String) -> Unit = {}
) {
  val notifications = remember {
    mutableStateListOf<RealUpdateNotification>().apply {
      addAll(NotificationSampleData.mockNotifications)
    }
  }

  var selectedFilter by remember { mutableStateOf("ALL") }

  val unreadCount = notifications.count { !it.isRead }

  val filteredNotifications = remember(selectedFilter, notifications.toList()) {
    when (selectedFilter) {
      "UNREAD" -> notifications.filter { !it.isRead }
      "LECTURES" -> notifications.filter { it.type == NotificationType.NEW_LECTURE }
      "TESTS" -> notifications.filter { it.type == NotificationType.NEW_TEST }
      else -> notifications.toList()
    }
  }

  Scaffold(
    modifier = modifier.fillMaxSize(),
    topBar = {
      CenterAlignedTopAppBar(
        title = {
          Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
              text = "Notifications",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
            )
            Text(
              text = if (unreadCount > 0) "$unreadCount unread batch updates" else "All caught up",
              style = MaterialTheme.typography.labelSmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant
            )
          }
        },
        navigationIcon = {
          IconButton(onClick = onNavigateBack) {
            Icon(
              imageVector = Icons.AutoMirrored.Filled.ArrowBack,
              contentDescription = "Back"
            )
          }
        },
        actions = {
          if (unreadCount > 0) {
            IconButton(onClick = {
              for (i in notifications.indices) {
                notifications[i] = notifications[i].copy(isRead = true)
              }
            }) {
              Icon(
                imageVector = Icons.Default.DoneAll,
                contentDescription = "Mark All Read",
                tint = MaterialTheme.colorScheme.primary
              )
            }
          }
        },
        colors = TopAppBarDefaults.centerAlignedTopAppBarColors(
          containerColor = MaterialTheme.colorScheme.surface
        )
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
      // 1. FILTER CHIPS
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp)
      ) {
        listOf(
          "ALL" to "All (${notifications.size})",
          "UNREAD" to "Unread ($unreadCount)",
          "LECTURES" to "Lectures",
          "TESTS" to "Tests"
        ).forEach { (filterKey, title) ->
          FilterChip(
            selected = selectedFilter == filterKey,
            onClick = { selectedFilter = filterKey },
            label = { Text(title, style = MaterialTheme.typography.labelSmall) }
          )
        }
      }

      // 2. NOTIFICATIONS LIST
      if (filteredNotifications.isEmpty()) {
        Box(
          modifier = Modifier
            .fillMaxSize()
            .padding(bottom = 64.dp),
          contentAlignment = Alignment.Center
        ) {
          Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp)
          ) {
            Surface(
              shape = CircleShape,
              color = MaterialTheme.colorScheme.primaryContainer,
              modifier = Modifier.size(72.dp)
            ) {
              Box(contentAlignment = Alignment.Center) {
                Icon(
                  imageVector = Icons.Default.NotificationsNone,
                  contentDescription = null,
                  modifier = Modifier.size(36.dp),
                  tint = MaterialTheme.colorScheme.primary
                )
              }
            }
            Text(
              text = "No updates in this filter",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
              color = MaterialTheme.colorScheme.onSurface
            )
            Text(
              text = "You are up to date on all enrolled curriculums.",
              style = MaterialTheme.typography.bodySmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant
            )
          }
        }
      } else {
        LazyColumn(
          modifier = Modifier.fillMaxSize(),
          verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
          items(filteredNotifications, key = { it.id }) { item ->
            NotificationCard(
              notification = item,
              onClick = {
                val index = notifications.indexOfFirst { it.id == item.id }
                if (index != -1) {
                  notifications[index] = notifications[index].copy(isRead = true)
                }
                if (item.targetLectureId != null) {
                  onOpenLecture(item.batchId, item.targetLectureId)
                } else if (item.targetTestId != null) {
                  onOpenTest(item.targetTestId)
                }
              }
            )
          }
        }
      }
    }
  }
}

@Composable
fun NotificationCard(
  notification: RealUpdateNotification,
  onClick: () -> Unit
) {
  val icon: ImageVector = when (notification.type) {
    NotificationType.NEW_LECTURE -> Icons.Default.PlayArrow
    NotificationType.NEW_TEST -> Icons.AutoMirrored.Filled.Assignment
    NotificationType.BATCH_ANNOUNCEMENT -> Icons.Default.Campaign
    NotificationType.SCHEDULE_CHANGE -> Icons.Default.Schedule
    NotificationType.DOUBTS_REPLY -> Icons.Default.Check
  }

  val typeColor: Color = when (notification.type) {
    NotificationType.NEW_LECTURE -> Color(0xFF0284C7) // Sky
    NotificationType.NEW_TEST -> Color(0xFF7C3AED) // Violet
    NotificationType.BATCH_ANNOUNCEMENT -> Color(0xFFEA580C) // Orange
    NotificationType.SCHEDULE_CHANGE -> Color(0xFF0D9488) // Teal
    NotificationType.DOUBTS_REPLY -> Color(0xFF16A34A) // Green
  }

  Card(
    modifier = Modifier
      .fillMaxWidth()
      .clickable(onClick = onClick),
    shape = RoundedCornerShape(16.dp),
    colors = CardDefaults.cardColors(
      containerColor = if (!notification.isRead) {
        MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f)
      } else {
        MaterialTheme.colorScheme.surface
      }
    ),
    border = if (!notification.isRead) {
      androidx.compose.foundation.BorderStroke(1.dp, typeColor.copy(alpha = 0.4f))
    } else {
      androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
    }
  ) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .padding(14.dp),
      horizontalArrangement = Arrangement.spacedBy(14.dp),
      verticalAlignment = Alignment.Top
    ) {
      // Type Icon Badge
      Surface(
        shape = CircleShape,
        color = typeColor.copy(alpha = 0.15f),
        modifier = Modifier.size(42.dp)
      ) {
        Box(contentAlignment = Alignment.Center) {
          Icon(
            imageVector = icon,
            contentDescription = null,
            tint = typeColor,
            modifier = Modifier.size(22.dp)
          )
        }
      }

      // Content
      Column(
        modifier = Modifier.weight(1f),
        verticalArrangement = Arrangement.spacedBy(6.dp)
      ) {
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically
        ) {
          Surface(
            shape = RoundedCornerShape(6.dp),
            color = typeColor.copy(alpha = 0.1f)
          ) {
            Text(
              text = notification.batchName,
              style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.SemiBold),
              color = typeColor,
              modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
            )
          }

          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
          ) {
            Text(
              text = notification.timestampText,
              style = MaterialTheme.typography.labelSmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            if (!notification.isRead) {
              Box(
                modifier = Modifier
                  .size(8.dp)
                  .clip(CircleShape)
                  .background(typeColor)
              )
            }
          }
        }

        Text(
          text = notification.title,
          style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
          color = MaterialTheme.colorScheme.onSurface,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis
        )

        Text(
          text = notification.body,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          maxLines = 3,
          overflow = TextOverflow.Ellipsis
        )

        if (notification.targetLectureId != null || notification.targetTestId != null) {
          Row(
            modifier = Modifier.padding(top = 4.dp),
            horizontalArrangement = Arrangement.End
          ) {
            Text(
              text = if (notification.targetLectureId != null) "Watch Lecture →" else "Attempt Test →",
              style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
              color = typeColor
            )
          }
        }
      }
    }
  }
}

@Preview(name = "Notification Center Light", showBackground = true)
@Composable
fun NotificationCenterScreenLightPreview() {
  ElevateTheme(darkTheme = false) {
    NotificationCenterScreen()
  }
}

@Preview(name = "Notification Center Dark", showBackground = true)
@Composable
fun NotificationCenterScreenDarkPreview() {
  ElevateTheme(darkTheme = true) {
    NotificationCenterScreen()
  }
}
