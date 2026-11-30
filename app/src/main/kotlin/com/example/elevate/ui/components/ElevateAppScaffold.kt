package com.example.elevate.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import com.example.elevate.BuildConfig
import com.example.elevate.R
import coil.compose.AsyncImage
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.Book
import androidx.compose.material.icons.filled.Brightness4
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Layers
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.SmartToy
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

/**
 * Top App Bar cloned 1:1 from web app `src/components/Navbar.tsx`
 */
@Composable
fun ElevateTopBar(
  onOpenDrawer: () -> Unit,
  onOpenNotifications: () -> Unit,
  onOpenChatbot: () -> Unit,
  onSignIn: () -> Unit,
  unreadNotificationsCount: Int = 2,
  userDisplayName: String? = null,
  userPhotoUrl: String? = null,
  isMasterUser: Boolean = false,
  onOpenMasterConsole: () -> Unit = {}
) {
  Surface(
    color = Color.Transparent,
    tonalElevation = 0.dp,
    shadowElevation = 0.dp,
    modifier = Modifier
      .fillMaxWidth()
      .statusBarsPadding()
      .height(60.dp)
  ) {
    Row(
      modifier = Modifier
        .fillMaxSize()
        .padding(horizontal = 12.dp),
      horizontalArrangement = Arrangement.SpaceBetween,
      verticalAlignment = Alignment.CenterVertically
    ) {
      // Left: Hamburger Menu + Brand Logo
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
      ) {
        IconButton(
          onClick = onOpenDrawer,
          modifier = Modifier
            .size(36.dp)
            .clip(CircleShape)
        ) {
          Icon(
            imageVector = Icons.Default.Menu,
            contentDescription = "Open Navigation Drawer",
            tint = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.size(20.dp)
          )
        }

        // Elevate Aperture Brand Logo
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
          Image(
            painter = painterResource(id = R.drawable.ic_elevate_logo_png),
            contentDescription = "${BuildConfig.INSTITUTE_NAME} Brand Logo",
            modifier = Modifier.size(34.dp)
          )

          Column {
            Text(
              text = BuildConfig.INSTITUTE_NAME,
              style = MaterialTheme.typography.titleMedium.copy(
                fontWeight = FontWeight.Black,
                letterSpacing = (-0.5).sp
              ),
              color = MaterialTheme.colorScheme.primary
            )
            Box(
              modifier = Modifier
                .width(42.dp)
                .height(2.dp)
                .background(
                  Brush.horizontalGradient(
                    colors = listOf(Color(0xFF38BDF8), Color(0xFF0284C7), Color(0xFF2563EB))
                  )
                )
            )
          }
        }
      }

      // Right: Master Console (if master) + Notifications + Theta AI + Account/Sign-in
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp)
      ) {
        if (isMasterUser) {
          Surface(
            shape = CircleShape,
            color = Color(0xFFF97316),
            modifier = Modifier
              .height(32.dp)
              .clickable { onOpenMasterConsole() }
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              modifier = Modifier.padding(horizontal = 10.dp)
            ) {
              Text(
                text = "Master",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = Color.White
              )
            }
          }
        }

        // Notifications with unread badge
        IconButton(
          onClick = onOpenNotifications,
          modifier = Modifier.size(36.dp)
        ) {
          BadgedBox(
            badge = {
              if (unreadNotificationsCount > 0) {
                Badge(
                  containerColor = Color(0xFFF43F5E),
                  contentColor = Color.White
                ) {
                  Text(
                    text = "$unreadNotificationsCount",
                    fontSize = 9.sp,
                    fontWeight = FontWeight.Bold
                  )
                }
              }
            }
          ) {
            Icon(
              imageVector = Icons.Default.Notifications,
              contentDescription = "Notifications",
              tint = MaterialTheme.colorScheme.onSurfaceVariant,
              modifier = Modifier.size(20.dp)
            )
          }
        }

        // Light / Dark Theme Mode Toggle
        val isDarkTheme by com.example.elevate.ui.theme.ThemeManager.isDarkMode.collectAsState()
        IconButton(
          onClick = { com.example.elevate.ui.theme.ThemeManager.toggleTheme() },
          modifier = Modifier.size(36.dp)
        ) {
          Icon(
            imageVector = if (isDarkTheme) Icons.Default.LightMode else Icons.Default.DarkMode,
            contentDescription = if (isDarkTheme) "Switch to Light Mode" else "Switch to Dark Mode",
            tint = if (isDarkTheme) Color(0xFFFBBF24) else MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(20.dp)
          )
        }

        // Google Sign-In or Avatar
        if (userDisplayName != null || !userPhotoUrl.isNullOrEmpty()) {
          if (!userPhotoUrl.isNullOrEmpty()) {
            AsyncImage(
              model = userPhotoUrl,
              contentDescription = "User Avatar",
              contentScale = ContentScale.Crop,
              modifier = Modifier
                .size(32.dp)
                .clip(CircleShape)
                .border(1.5.dp, MaterialTheme.colorScheme.primary, CircleShape)
                .clickable { onSignIn() }
            )
          } else {
            Surface(
              shape = CircleShape,
              color = MaterialTheme.colorScheme.primaryContainer,
              modifier = Modifier
                .size(32.dp)
                .clickable { onSignIn() }
            ) {
              Box(contentAlignment = Alignment.Center) {
                Text(
                  text = (userDisplayName ?: "S").take(1).uppercase(),
                  style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                  color = MaterialTheme.colorScheme.onPrimaryContainer
                )
              }
            }
          }
        } else {
          Surface(
            shape = CircleShape,
            color = MaterialTheme.colorScheme.surfaceVariant,
            modifier = Modifier
              .height(32.dp)
              .clickable { onSignIn() }
          ) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(5.dp),
              modifier = Modifier.padding(horizontal = 10.dp)
            ) {
              Text(
                text = "G",
                fontSize = 13.sp,
                fontWeight = FontWeight.Black,
                color = Color(0xFF4285F4)
              )
              Text(
                text = "Sign In",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = MaterialTheme.colorScheme.onSurface
              )
            }
          }
        }
      }
    }
  }
}

/**
 * Mobile Bottom Navigation Bar built with official Material 3 `NavigationBar` & `NavigationBarItem`
 * 4 Tabs: Home, Courses, Tests, Analytics.
 * Automatically respects window navigationInsets and prevents overflow.
 */
@Composable
fun ElevateBottomBar(
  selectedTab: Int, // 0: Home, 1: Courses, 2: Tests, 3: Analytics
  onSelectTab: (Int) -> Unit
) {
  val isDarkTheme by com.example.elevate.ui.theme.ThemeManager.isDarkMode.collectAsState()
  val navBgColor = if (isDarkTheme) MaterialTheme.colorScheme.surface else Color.White

  Surface(
    color = navBgColor,
    tonalElevation = 0.dp,
    shadowElevation = 0.dp,
    modifier = Modifier.fillMaxWidth()
  ) {
    Column {
      HorizontalDivider(
        thickness = 0.5.dp,
        color = if (isDarkTheme) MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.25f) else Color(0xFFE2E8F0)
      )
      NavigationBar(
        containerColor = navBgColor,
        tonalElevation = 0.dp,
        modifier = Modifier.fillMaxWidth()
      ) {
    listOf(
      QuadTab(0, "Home", Icons.Default.Home),
      QuadTab(1, "Courses", Icons.Default.Layers),
      QuadTab(2, "Tests", Icons.Default.CheckCircle),
      QuadTab(3, "Analytics", Icons.Default.BarChart)
    ).forEach { tab ->
      val isSelected = selectedTab == tab.index

      NavigationBarItem(
        selected = isSelected,
        onClick = { onSelectTab(tab.index) },
        icon = {
          Icon(
            imageVector = tab.icon,
            contentDescription = tab.label
          )
        },
        label = {
          Text(
            text = tab.label,
            style = MaterialTheme.typography.labelSmall.copy(
              fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium
            )
          )
        },
        colors = NavigationBarItemDefaults.colors(
          selectedIconColor = MaterialTheme.colorScheme.onPrimaryContainer,
          selectedTextColor = MaterialTheme.colorScheme.primary,
          indicatorColor = MaterialTheme.colorScheme.primaryContainer,
          unselectedIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
          unselectedTextColor = MaterialTheme.colorScheme.onSurfaceVariant
        )
      )
    }
  }
    }
  }
}

private data class QuadTab(val index: Int, val label: String, val icon: ImageVector)

/**
 * Left Navigation Drawer cloned from web app Navbar with Material 3 styling.
 * Test Creator Studio, Custom Test Builder, OMR Print Studio, and Master Console are skipped on mobile
 * as instructed, with Theta AI Doubt Assistant featured prominently.
 */
@Composable
fun ElevateNavigationDrawerSheet(
  onCloseDrawer: () -> Unit,
  onNavigateHome: () -> Unit,
  onNavigateCourses: () -> Unit,
  onNavigateNotesStudio: () -> Unit,
  onNavigateChatbot: () -> Unit,
  onOpenSettings: () -> Unit,
  onToggleTheme: () -> Unit,
  userDisplayName: String? = null
) {
  ModalDrawerSheet(
    drawerShape = RoundedCornerShape(topEnd = 24.dp, bottomEnd = 24.dp),
    drawerContainerColor = MaterialTheme.colorScheme.surface,
    modifier = Modifier.width(320.dp)
  ) {
    Column(
      modifier = Modifier
        .fillMaxSize()
        .verticalScroll(rememberScrollState())
    ) {
      // Top Drawer Header
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .padding(horizontal = 16.dp, vertical = 16.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
          Image(
            painter = painterResource(id = R.drawable.ic_elevate_logo_png),
            contentDescription = "${BuildConfig.INSTITUTE_NAME} Brand Logo",
            modifier = Modifier.size(36.dp)
          )
          Column {
            Text(BuildConfig.INSTITUTE_NAME, style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Black), color = MaterialTheme.colorScheme.primary)
            Box(
              modifier = Modifier
                .width(44.dp)
                .height(2.dp)
                .background(Brush.horizontalGradient(listOf(Color(0xFF38BDF8), Color(0xFF2563EB))))
            )
          }
        }

        IconButton(onClick = onCloseDrawer) {
          Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Close Drawer", tint = MaterialTheme.colorScheme.onSurface)
        }
      }

      HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f))

      // Core Navigation
      Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
          text = "CORE CURRICULUM",
          style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold),
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
        )

        DrawerItem(
          icon = Icons.Default.Home,
          title = "Home Dashboard",
          subtitle = "Personalized learning overview",
          onClick = { onCloseDrawer(); onNavigateHome() }
        )

        DrawerItem(
          icon = Icons.Default.Layers,
          title = "Coaching Batches",
          subtitle = "Curriculum & Video Classes",
          onClick = { onCloseDrawer(); onNavigateCourses() }
        )
      }

      HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.4f))

      // Device Security & Settings
      Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
          text = "DEVICE SECURITY & ACCOUNT",
          style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold),
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
        )

        // Hardware Lock Status Banner
        Surface(
          shape = RoundedCornerShape(12.dp),
          color = Color(0xFFF0FDF4),
          modifier = Modifier.fillMaxWidth()
        ) {
          Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
          ) {
            Icon(
              imageVector = Icons.Default.CheckCircle,
              contentDescription = null,
              tint = Color(0xFF16A34A),
              modifier = Modifier.size(16.dp)
            )
            Column {
              Text(
                text = "Hardware Security Bound",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = Color(0xFF166534)
              )
              Text(
                text = "Account locked to this authorized Android device",
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                color = Color(0xFF15803D)
              )
            }
          }
        }

        DrawerItem(
          icon = Icons.Default.Settings,
          title = "Settings & Cache",
          subtitle = "Storage & playback settings",
          onClick = { onCloseDrawer(); onOpenSettings() }
        )

        if (userDisplayName == null) {
          Surface(
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f),
            modifier = Modifier
              .fillMaxWidth()
              .clickable { onCloseDrawer() }
              .padding(vertical = 4.dp)
          ) {
            Row(
              modifier = Modifier.padding(12.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
              Icon(Icons.Default.Person, contentDescription = null, tint = Color(0xFF0B57D0))
              Column {
                Text("Sign in with Google", style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold))
                Text("Sync tests and progress across sessions", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
              }
            }
          }
        }
      }

      Spacer(Modifier.weight(1f))

      // Drawer Footer: Version + Theme Switcher
      Row(
        modifier = Modifier
          .fillMaxWidth()
          .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.3f))
          .padding(16.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
      ) {
        Column {
          Text(BuildConfig.INSTITUTE_NAME, style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold), color = MaterialTheme.colorScheme.primary)
          Text("v2.0 Production • Android Native", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }

        Surface(
          shape = CircleShape,
          color = MaterialTheme.colorScheme.surface,
          modifier = Modifier.clickable { onToggleTheme() }
        ) {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
          ) {
            Icon(Icons.Default.Brightness4, contentDescription = "Theme", modifier = Modifier.size(16.dp))
            Text("Theme", style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold))
          }
        }
      }
    }
  }
}

@Composable
private fun DrawerItem(
  icon: ImageVector,
  title: String,
  subtitle: String?,
  tint: Color = MaterialTheme.colorScheme.onSurface,
  onClick: () -> Unit
) {
  Surface(
    shape = RoundedCornerShape(14.dp),
    color = Color.Transparent,
    modifier = Modifier
      .fillMaxWidth()
      .clickable { onClick() }
  ) {
    Row(
      modifier = Modifier.padding(horizontal = 10.dp, vertical = 10.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.SpaceBetween
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        modifier = Modifier.weight(1f)
      ) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
        Column {
          Text(text = title, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold), color = tint)
          if (subtitle != null) {
            Text(text = subtitle, style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp), color = MaterialTheme.colorScheme.onSurfaceVariant)
          }
        }
      }
      Icon(Icons.Default.ChevronRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.5f), modifier = Modifier.size(16.dp))
    }
  }
}
