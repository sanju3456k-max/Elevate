package com.example.elevate.ui.auth

import android.content.Context
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CloudDone
import androidx.compose.material.icons.filled.ExitToApp
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.School
import androidx.compose.ui.res.painterResource
import com.example.elevate.R
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import coil.compose.AsyncImage
import com.example.elevate.data.repository.ElevateRepository
import com.example.elevate.data.repository.ElevateUser
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInAccount
import com.google.android.gms.auth.api.signin.GoogleSignInClient
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.tasks.Task

fun getGoogleSignInClient(context: Context): GoogleSignInClient {
  val webClientId = try {
    context.getString(R.string.default_web_client_id)
  } catch (_: Exception) {
    ElevateRepository.GOOGLE_WEB_CLIENT_ID
  }
  val gso = GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
    .requestIdToken(webClientId)
    .requestEmail()
    .requestProfile()
    .build()
  return GoogleSignIn.getClient(context, gso)
}

@Composable
fun rememberGoogleSignInLauncher(
  onSuccess: (ElevateUser?) -> Unit,
  onError: (String) -> Unit
): () -> Unit {
  val context = LocalContext.current
  val client = remember(context) { getGoogleSignInClient(context) }

  val launcher = rememberLauncherForActivityResult(
    contract = ActivityResultContracts.StartActivityForResult()
  ) { result ->
    val task: Task<GoogleSignInAccount> = GoogleSignIn.getSignedInAccountFromIntent(result.data)
    try {
      val account = task.getResult(ApiException::class.java)
      val idToken = account?.idToken
      if (idToken != null) {
        ElevateRepository.signInWithGoogleIdToken(idToken) { success, errMsg ->
          if (success) {
            onSuccess(ElevateRepository.currentUser.value)
          } else {
            onError(errMsg ?: "Firebase authentication failed")
          }
        }
      } else {
        onError("No Google ID token received from sign-in intent.")
      }
    } catch (e: ApiException) {
      Log.e("GoogleAuth", "ApiException code ${e.statusCode}: ${e.message}", e)
      if (e.statusCode == 12501) {
        // User voluntarily closed/cancelled Google account picker
        return@rememberLauncherForActivityResult
      }
      val friendlyError = when (e.statusCode) {
        10 -> "Google Sign-In configuration check: Ensure this machine's debug SHA-1 fingerprint is registered under Android apps in Firebase Console (mock-math-test)."
        12500 -> "Sign-in failed (12500). Please ensure Google Play Services is updated and device is connected to the internet."
        else -> "Google Sign-In failed (${e.statusCode}): ${e.message}"
      }
      onError(friendlyError)
    } catch (e: Exception) {
      Log.e("GoogleAuth", "General sign-in exception: ${e.message}", e)
      onError(e.message ?: "Authentication failed")
    }
  }

  return {
    client.signOut().addOnCompleteListener {
      val signInIntent = client.signInIntent
      launcher.launch(signInIntent)
    }
  }
}

/**
 * Material 3 Google Sign-In Dialog
 */
@Composable
fun GoogleSignInDialog(
  onDismiss: () -> Unit,
  onSignInSuccess: () -> Unit
) {
  var isLoading by remember { mutableStateOf(false) }
  var errorMessage by remember { mutableStateOf<String?>(null) }

  val launchGoogleSignIn = rememberGoogleSignInLauncher(
    onSuccess = {
      isLoading = false
      onSignInSuccess()
      onDismiss()
    },
    onError = { err ->
      isLoading = false
      errorMessage = err
    }
  )

  Dialog(onDismissRequest = onDismiss) {
    ElevatedCard(
      shape = RoundedCornerShape(24.dp),
      colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
      elevation = CardDefaults.elevatedCardElevation(defaultElevation = 6.dp),
      modifier = Modifier.fillMaxWidth()
    ) {
      Column(
        modifier = Modifier.padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp)
      ) {
        // Header Row: App Logo & Dismiss button
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically
        ) {
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
          ) {
            Image(
              painter = painterResource(id = R.drawable.ic_elevate_logo_png),
              contentDescription = "${com.example.elevate.BuildConfig.INSTITUTE_NAME} Logo",
              modifier = Modifier.size(32.dp)
            )
            Text(
              text = "${com.example.elevate.BuildConfig.INSTITUTE_NAME} Account",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
            )
          }

          IconButton(
            onClick = onDismiss,
            modifier = Modifier.size(32.dp)
          ) {
            Icon(Icons.Default.Close, contentDescription = "Close", modifier = Modifier.size(20.dp))
          }
        }

        // Subtitle
        Text(
          text = "Sign in to save test scores, access enrolled batches, and sync performance analytics across web and mobile.",
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          textAlign = TextAlign.Center
        )

        // Error message banner if any
        if (errorMessage != null) {
          Surface(
            shape = RoundedCornerShape(12.dp),
            color = MaterialTheme.colorScheme.errorContainer,
            modifier = Modifier.fillMaxWidth()
          ) {
            Column(modifier = Modifier.padding(12.dp)) {
              Text(
                text = errorMessage ?: "",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onErrorContainer
              )
            }
          }
        }

        if (isLoading) {
          CircularProgressIndicator(
            modifier = Modifier
              .size(36.dp)
              .padding(vertical = 8.dp)
          )
        } else {
          // Google Sign-In Button
          Surface(
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.surface,
            border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            shadowElevation = 2.dp,
            modifier = Modifier
              .fillMaxWidth()
              .clickable {
                isLoading = true
                errorMessage = null
                launchGoogleSignIn()
              }
          ) {
            Row(
              modifier = Modifier.padding(vertical = 12.dp, horizontal = 16.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.Center
            ) {
              // Google "G" multicolor icon simulation
              Text(
                text = "G",
                fontSize = 20.sp,
                fontWeight = FontWeight.Black,
                color = Color(0xFF4285F4),
                modifier = Modifier.padding(end = 12.dp)
              )
              Text(
                text = "Continue with Google",
                style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onSurface
              )
            }
          }

          // Master Faculty Sign-In
          OutlinedButton(
            onClick = {
              ElevateRepository.signInAsDemoUser(name = "Sanju Kumar", email = "sanju3456k@gmail.com")
              onSignInSuccess()
              onDismiss()
            },
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth()
          ) {
            Icon(Icons.Default.School, contentDescription = null, modifier = Modifier.size(16.dp))
            Spacer(modifier = Modifier.width(8.dp))
            Text("Sign in as Master Faculty (Admin)", style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold))
          }

          // Demo / Quick Sign-In Option for Testing
          OutlinedButton(
            onClick = {
              ElevateRepository.signInAsDemoUser(name = "Student", email = "student@elevate.app")
              onSignInSuccess()
              onDismiss()
            },
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier.fillMaxWidth()
          ) {
            Icon(Icons.Default.Person, contentDescription = null, modifier = Modifier.size(16.dp))
            Spacer(modifier = Modifier.width(8.dp))
            Text("Continue as Guest / Demo Student", style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold))
          }
        }

        // Trust footnote
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
          Icon(Icons.Default.Shield, contentDescription = null, tint = Color(0xFF16A34A), modifier = Modifier.size(14.dp))
          Text(
            text = "Secured with Firebase Auth & Cloud Firestore",
            style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
            color = MaterialTheme.colorScheme.onSurfaceVariant
          )
        }
      }
    }
  }
}

/**
 * User Profile & Account Dialog (When user is signed in)
 */
@Composable
fun UserProfileDialog(
  user: ElevateUser,
  onDismiss: () -> Unit,
  onSignOut: () -> Unit
) {
  Dialog(onDismissRequest = onDismiss) {
    ElevatedCard(
      shape = RoundedCornerShape(24.dp),
      colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
      elevation = CardDefaults.elevatedCardElevation(defaultElevation = 6.dp),
      modifier = Modifier.fillMaxWidth()
    ) {
      Column(
        modifier = Modifier.padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp)
      ) {
        // Top row
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically
        ) {
          Text(
            text = "Your Profile",
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
          )
          IconButton(onClick = onDismiss, modifier = Modifier.size(32.dp)) {
            Icon(Icons.Default.Close, contentDescription = "Close", modifier = Modifier.size(20.dp))
          }
        }

        // User Avatar
        if (!user.photoUrl.isNullOrEmpty()) {
          AsyncImage(
            model = user.photoUrl,
            contentDescription = "User Avatar",
            contentScale = ContentScale.Crop,
            modifier = Modifier
              .size(68.dp)
              .clip(CircleShape)
              .border(2.dp, MaterialTheme.colorScheme.primary, CircleShape)
          )
        } else {
          Surface(
            shape = CircleShape,
            color = MaterialTheme.colorScheme.primaryContainer,
            modifier = Modifier.size(68.dp)
          ) {
            Box(contentAlignment = Alignment.Center) {
              Text(
                text = (user.displayName ?: "S").take(1).uppercase(),
                style = MaterialTheme.typography.headlineMedium.copy(fontWeight = FontWeight.Bold),
                color = MaterialTheme.colorScheme.onPrimaryContainer
              )
            }
          }
        }

        // Name & Email
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
          Text(
            text = user.displayName ?: "Student",
            style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold)
          )
          if (!user.email.isNullOrEmpty()) {
            Text(
              text = user.email,
              style = MaterialTheme.typography.bodySmall,
              color = MaterialTheme.colorScheme.onSurfaceVariant
            )
          }
        }

        // Sync & Cloud badge
        Surface(
          shape = RoundedCornerShape(12.dp),
          color = Color(0xFFF0FDF4),
          border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFBBF7D0)),
          modifier = Modifier.fillMaxWidth()
        ) {
          Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
          ) {
            Icon(Icons.Default.CloudDone, contentDescription = null, tint = Color(0xFF16A34A), modifier = Modifier.size(18.dp))
            Column {
              Text(
                text = "Cloud Sync Active",
                style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                color = Color(0xFF15803D)
              )
              Text(
                text = "Connected to Firebase (mock-math-test)",
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                color = Color(0xFF166534)
              )
            }
          }
        }

        HorizontalDivider(modifier = Modifier.fillMaxWidth())

        // Sign Out Button
        Button(
          onClick = {
            onSignOut()
            onDismiss()
          },
          shape = RoundedCornerShape(14.dp),
          colors = ButtonDefaults.buttonColors(
            containerColor = MaterialTheme.colorScheme.errorContainer,
            contentColor = MaterialTheme.colorScheme.onErrorContainer
          ),
          modifier = Modifier.fillMaxWidth()
        ) {
          Icon(Icons.Default.ExitToApp, contentDescription = null, modifier = Modifier.size(16.dp))
          Spacer(modifier = Modifier.width(8.dp))
          Text("Sign Out", style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Bold))
        }
      }
    }
  }
}
