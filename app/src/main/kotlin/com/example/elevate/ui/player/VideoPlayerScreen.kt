package com.example.elevate.ui.player

import android.annotation.SuppressLint
import android.app.Activity
import android.content.pm.ActivityInfo
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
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
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Forward10
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.FullscreenExit
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PictureInPictureAlt
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Replay10
import androidx.compose.material.icons.filled.SmartToy
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.zIndex
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.example.elevate.data.model.Batch
import com.example.elevate.data.model.Lecture
import com.example.elevate.data.repository.ElevateRepository
import com.example.elevate.util.LocalPipController
import com.example.elevate.util.VideoSecurityUtil
import kotlinx.coroutines.delay

@SuppressLint("SetJavaScriptEnabled")
@OptIn(UnstableApi::class)
@Composable
fun VideoPlayerScreen(
  batchId: String,
  lectureId: String,
  onBack: () -> Unit,
  onOpenOtherLecture: (String) -> Unit = {},
  onOpenThetaAi: () -> Unit = {},
  modifier: Modifier = Modifier
) {
  val context = LocalContext.current
  val activity = context as? Activity
  val pipController = LocalPipController.current
  val isInPip = pipController.isInPip

  val batches by ElevateRepository.batches.collectAsState()
  val allLectures by ElevateRepository.lectures.collectAsState()
  val currentUser by ElevateRepository.currentUser.collectAsState()

  val batch = batches.find { it.id == batchId } ?: Batch(
    id = batchId,
    title = "Coaching Batch",
    instructor = "${com.example.elevate.BuildConfig.INSTITUTE_NAME} Faculty"
  )

  val lecture = allLectures.find { it.id == lectureId } ?: Lecture(
    id = lectureId,
    batchId = batchId,
    chapterId = "chap_01",
    title = "Lecture 01: Core Problem Solving",
    durationMinutes = 45,
    videoUrl = "",
    encryptedVideoId = "EhEjBCwtMgs0KQg="
  )

  val otherLectures = allLectures.filter { it.batchId == batchId && it.id != lectureId }
  val canAccess = ElevateRepository.canAccessBatchContent(batchId) || lecture.isFreePreview

  // Resolve genuine YouTube Video ID from Cloud Firestore encrypted key
  val youtubeVideoId = remember(lecture.id, lecture.encryptedVideoId, lecture.videoUrl) {
    VideoSecurityUtil.deobfuscateVideoKey(lecture.encryptedVideoId.ifEmpty { lecture.videoUrl })
  }

  // Detect whether source is YouTube or raw direct MP4
  val isYouTubeSource = remember(lecture.videoSourceType, lecture.encryptedVideoId, lecture.videoUrl) {
    lecture.videoSourceType == "youtube" ||
      lecture.encryptedVideoId.isNotEmpty() ||
      lecture.videoUrl.contains("youtube") ||
      lecture.videoUrl.contains("youtu.be") ||
      lecture.videoUrl.isEmpty()
  }

  // Common playback state
  var isLiveStream by remember(lecture.id) { mutableStateOf(lecture.isLive) }
  var isPlaying by remember(lecture.id) { mutableStateOf(false) }
  var isBuffering by remember(lecture.id) { mutableStateOf(true) }
  var currentPositionMs by remember { mutableLongStateOf(0L) }
  var durationMs by remember { mutableLongStateOf((lecture.durationMinutes * 60 * 1000L).coerceAtLeast(1000L)) }
  var showControls by remember { mutableStateOf(true) }
  var playbackSpeed by remember { mutableFloatStateOf(1.0f) }
  var isSpeedMenuOpen by remember { mutableStateOf(false) }
  var isFullscreen by remember { mutableStateOf(false) }

  androidx.activity.compose.BackHandler {
    if (isFullscreen) {
      isFullscreen = false
      activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    } else {
      onBack()
    }
  }

  val mainHandler = remember { Handler(Looper.getMainLooper()) }

  // 1. YouTube WebView Engine
  val webView = remember(context, lecture.id) {
    WebView(context).apply {
      layoutParams = ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
      settings.apply {
        javaScriptEnabled = true
        mediaPlaybackRequiresUserGesture = false
        domStorageEnabled = true
        databaseEnabled = true
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        allowFileAccess = false
        allowContentAccess = false
        useWideViewPort = true
        loadWithOverviewMode = true
        userAgentString = "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
      }
      setBackgroundColor(0xFF000000.toInt())
      webChromeClient = WebChromeClient()
      webViewClient = WebViewClient()

      val bridge = VideoPlayerWebBridge(
        handler = mainHandler,
        onReady = { durationSec, detectedLive ->
          isBuffering = false
          if (detectedLive) {
            isLiveStream = true
          }
          if (durationSec > 0) {
            durationMs = (durationSec * 1000).toLong()
          }
        },
        onStateChange = { state ->
          when (state) {
            1 -> { // PLAYING
              isPlaying = true
              isBuffering = false
              pipController.setPlaying(true)
            }
            2 -> { // PAUSED
              isPlaying = false
              isBuffering = false
              pipController.setPlaying(false)
              if (isLiveStream) {
                showControls = true
              }
            }
            3 -> { // BUFFERING
              isBuffering = true
            }
            0 -> { // ENDED
              isPlaying = false
              isBuffering = false
              pipController.setPlaying(false)
            }
          }
        },
        onProgress = { currentSec, durationSec ->
          currentPositionMs = (currentSec * 1000).toLong()
          if (durationSec > 0) {
            durationMs = (durationSec * 1000).toLong()
          }
          ElevateRepository.updateWatchProgress(lecture.id, currentSec.toInt())
        }
      )
      addJavascriptInterface(bridge, "AndroidBridge")

      val appOrigin = "https://${context.packageName}"
      val html = buildYouTubePlayerHtml(youtubeVideoId, appOrigin)
      loadDataWithBaseURL(appOrigin, html, "text/html", "UTF-8", null)
    }
  }

  // 2. Fallback Media3 ExoPlayer for HTTPS direct MP4 URLs
  val exoPlayer = remember(context, lecture.id, isYouTubeSource) {
    val isSecureDirectUrl = lecture.videoUrl.startsWith("https://", ignoreCase = true)
    if (!isYouTubeSource && isSecureDirectUrl) {
      ExoPlayer.Builder(context).build().apply {
        setMediaItem(MediaItem.fromUri(Uri.parse(lecture.videoUrl)))
        prepare()
        playWhenReady = true
      }
    } else {
      null
    }
  }

  // Cleanup on lecture change or dispose
  DisposableEffect(lecture.id, exoPlayer, webView) {
    pipController.setPlaying(isPlaying)

    val listener = object : Player.Listener {
      override fun onIsPlayingChanged(playing: Boolean) {
        isPlaying = playing
        pipController.setPlaying(playing)
      }
      override fun onPlaybackStateChanged(playbackState: Int) {
        if (playbackState == Player.STATE_READY) {
          isBuffering = false
          durationMs = (exoPlayer?.duration ?: 1L).coerceAtLeast(1L)
        } else if (playbackState == Player.STATE_BUFFERING) {
          isBuffering = true
        }
      }
    }
    exoPlayer?.addListener(listener)

    onDispose {
      pipController.setPlaying(false)
      exoPlayer?.removeListener(listener)
      exoPlayer?.release()
      try {
        webView.removeJavascriptInterface("AndroidBridge")
        webView.loadUrl("about:blank")
        webView.destroy()
      } catch (_: Exception) {}
      if (isFullscreen) {
        activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
      }
    }
  }

  // Sync player state across app transitions (Recent Apps / app switching) without breaking PiP
  val lifecycleOwner = LocalLifecycleOwner.current
  DisposableEffect(lifecycleOwner, webView, exoPlayer, isYouTubeSource) {
    val observer = LifecycleEventObserver { _, event ->
      when (event) {
        Lifecycle.Event.ON_STOP -> {
          val inPip = isInPip || (activity?.isInPictureInPictureMode == true)
          if (!inPip) {
            if (isYouTubeSource) {
              webView.evaluateJavascript("pauseVideo();", null)
              webView.onPause()
            } else {
              exoPlayer?.pause()
            }
            isPlaying = false
            isBuffering = false
            pipController.setPlaying(false)
            if (isLiveStream) {
              showControls = true
            }
          }
        }
        Lifecycle.Event.ON_RESUME -> {
          if (isYouTubeSource) {
            webView.onResume()
            webView.evaluateJavascript("syncPlayerState();", null)
          } else if (exoPlayer != null) {
            val playing = exoPlayer.isPlaying
            isPlaying = playing
            pipController.setPlaying(playing)
            if (isLiveStream && !playing) {
              showControls = true
            }
          }
        }
        else -> Unit
      }
    }
    lifecycleOwner.lifecycle.addObserver(observer)
    onDispose {
      lifecycleOwner.lifecycle.removeObserver(observer)
    }
  }

  // Periodic position poller for ExoPlayer
  LaunchedEffect(exoPlayer, isPlaying) {
    if (exoPlayer != null) {
      while (true) {
        if (isPlaying) {
          currentPositionMs = exoPlayer.currentPosition
          durationMs = exoPlayer.duration.coerceAtLeast(1L)
          ElevateRepository.updateWatchProgress(lecture.id, (currentPositionMs / 1000).toInt())
        }
        delay(500)
      }
    }
  }

  // Auto-hide controls after 4 seconds of user inactivity
  LaunchedEffect(showControls, isPlaying) {
    if (showControls && isPlaying) {
      delay(4000)
      showControls = false
    }
  }

  // Dynamic Floating Anti-Piracy Watermark Coordinates
  var waypointIndex by remember { mutableIntStateOf(0) }
  val waypoints = remember {
    listOf(
      Pair(0.12f, 0.18f),
      Pair(0.65f, 0.25f),
      Pair(0.38f, 0.62f),
      Pair(0.14f, 0.70f),
      Pair(0.70f, 0.65f),
      Pair(0.48f, 0.32f),
      Pair(0.25f, 0.45f)
    )
  }

  LaunchedEffect(Unit) {
    while (true) {
      delay(6000)
      waypointIndex = (waypointIndex + 1) % waypoints.size
    }
  }

  val targetPos = waypoints[waypointIndex]
  val animatedX by animateFloatAsState(
    targetValue = targetPos.first,
    animationSpec = tween(durationMillis = 5500, easing = FastOutSlowInEasing),
    label = "watermarkX"
  )
  val animatedY by animateFloatAsState(
    targetValue = targetPos.second,
    animationSpec = tween(durationMillis = 5500, easing = FastOutSlowInEasing),
    label = "watermarkY"
  )

  // Floating Watermark Student Details
  val studentName = remember(currentUser) {
    currentUser?.displayName?.ifEmpty { "${com.example.elevate.BuildConfig.INSTITUTE_NAME} Student" }
      ?: "${com.example.elevate.BuildConfig.INSTITUTE_NAME} Student"
  }
  val studentEmail = remember(currentUser) {
    currentUser?.email ?: if (currentUser?.isAnonymous == true) "guest@elevate.app" else "student@elevate.app"
  }
  val sessionToken = remember(currentUser) {
    (currentUser?.uid ?: "SESSION").take(10).uppercase()
  }

  Scaffold(
    modifier = modifier,
    containerColor = if (isInPip) Color.Black else MaterialTheme.colorScheme.background
  ) { innerPadding ->
    Column(
      modifier = Modifier
        .fillMaxSize()
        .padding(if (isFullscreen || isInPip) androidx.compose.foundation.layout.PaddingValues(0.dp) else innerPadding)
    ) {
      // 1. VIDEO SURFACE WITH CLOAKED OVERLAY & ANTI-PIRACY WATERMARK
      val videoModifier = if (isFullscreen || isInPip) {
        Modifier
          .fillMaxSize()
          .background(Color.Black)
      } else {
        Modifier
          .fillMaxWidth()
          .aspectRatio(16f / 9f)
          .background(Color.Black)
      }

      Box(modifier = videoModifier) {
        if (!canAccess) {
          Column(
            modifier = Modifier
              .fillMaxSize()
              .background(Color(0xFF0F172A))
              .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
          ) {
            Box(
              modifier = Modifier
                .size(56.dp)
                .clip(CircleShape)
                .background(Color(0xFF1E293B)),
              contentAlignment = Alignment.Center
            ) {
              Icon(
                imageVector = Icons.Default.Lock,
                contentDescription = null,
                tint = Color(0xFFFBBF24),
                modifier = Modifier.size(28.dp)
              )
            }
            Spacer(Modifier.height(14.dp))
            Text(
              text = "Enrollment Required",
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
              color = Color.White
            )
            Spacer(Modifier.height(6.dp))
            Text(
              text = "This lecture is locked. Active enrollment in ${batch.title} is required to watch.",
              style = MaterialTheme.typography.bodySmall,
              color = Color(0xFF94A3B8),
              textAlign = androidx.compose.ui.text.style.TextAlign.Center
            )
            Spacer(Modifier.height(16.dp))
            androidx.compose.material3.Button(
              onClick = onBack,
              shape = RoundedCornerShape(10.dp),
              colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.primary)
            ) {
              Text("Return to Course", fontWeight = FontWeight.Bold)
            }
          }
        } else {
          // Video Surface: YouTube WebView OR Media3 PlayerView
          if (isYouTubeSource) {
            AndroidView(
              factory = { webView },
              modifier = Modifier.fillMaxSize()
            )
          } else {
            AndroidView(
              factory = { ctx ->
                PlayerView(ctx).apply {
                  player = exoPlayer
                  useController = false
                  layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                  )
                }
              },
              modifier = Modifier.fillMaxSize()
            )
          }

        // Invisible touch interceptor when controls are hidden
        if (!showControls && !isInPip) {
          Box(
            modifier = Modifier
              .fillMaxSize()
              .zIndex(5f)
              .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null
              ) {
                showControls = true
              }
          )
        }

        // DYNAMIC MOVING ANTI-PIRACY WATERMARK (Drifting across screen)
        if (!isInPip) {
          Box(
            modifier = Modifier
              .fillMaxSize()
              .zIndex(6f)
          ) {
            Column(
              horizontalAlignment = Alignment.CenterHorizontally,
              modifier = Modifier
                .align(Alignment.TopStart)
                .offset {
                  IntOffset(
                    x = (animatedX * 680).toInt(),
                    y = (animatedY * 340).toInt()
                  )
                }
                .background(Color.Black.copy(alpha = 0.35f), RoundedCornerShape(4.dp))
                .padding(horizontal = 7.dp, vertical = 3.dp)
            ) {
              Text(
                text = studentName,
                fontSize = 9.sp,
                fontWeight = FontWeight.Bold,
                fontFamily = FontFamily.Monospace,
                color = Color.White.copy(alpha = 0.40f),
                letterSpacing = 0.5.sp
              )
              Text(
                text = studentEmail,
                fontSize = 8.sp,
                fontFamily = FontFamily.Monospace,
                color = Color.White.copy(alpha = 0.35f)
              )
              Text(
                text = "SECURE SESSION • $sessionToken",
                fontSize = 7.sp,
                fontFamily = FontFamily.Monospace,
                color = Color.White.copy(alpha = 0.28f),
                letterSpacing = 1.sp
              )
            }
          }
        }

        // Buffering Indicator
        if (isBuffering && !isInPip) {
          CircularProgressIndicator(
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier
              .size(42.dp)
              .align(Alignment.Center)
              .zIndex(7f)
          )
        }

        // COMPOSE VIDEO CONTROLS OVERLAY
        if (!isInPip) {
          val isLivePaused = isLiveStream && !isPlaying && !isBuffering
          androidx.compose.animation.AnimatedVisibility(
            visible = showControls || isLivePaused,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier
              .fillMaxSize()
              .zIndex(10f)
          ) {
          Box(
            modifier = Modifier
              .fillMaxSize()
              .background(Color.Black.copy(alpha = 0.52f))
              .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null
              ) {
                if (!isLivePaused) {
                  showControls = false
                }
              }
          ) {
            // Top Controls Bar (Back, Title, Speed Settings)
            Row(
              modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 8.dp),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically
            ) {
              IconButton(onClick = {
                if (isFullscreen) {
                  isFullscreen = false
                  activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                } else {
                  onBack()
                }
              }) {
                Icon(
                  imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                  contentDescription = "Back",
                  tint = Color.White
                )
              }

              Text(
                text = lecture.title,
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
                color = Color.White,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                  .weight(1f)
                  .padding(horizontal = 8.dp)
              )

              // Playback Speed Button with Dropdown (hidden in Live mode)
              if (!isLiveStream) {
                Box {
                  Surface(
                    shape = CircleShape,
                    color = Color.White.copy(alpha = 0.2f),
                    modifier = Modifier.clickable { isSpeedMenuOpen = true }
                  ) {
                    Text(
                      text = "${playbackSpeed}x",
                      fontSize = 11.sp,
                      fontWeight = FontWeight.Bold,
                      color = Color.White,
                      modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)
                    )
                  }

                  DropdownMenu(
                    expanded = isSpeedMenuOpen,
                    onDismissRequest = { isSpeedMenuOpen = false }
                  ) {
                    listOf(0.75f, 1.0f, 1.25f, 1.5f, 2.0f).forEach { speed ->
                      DropdownMenuItem(
                        text = {
                          Text(
                            "${speed}x",
                            fontWeight = if (speed == playbackSpeed) FontWeight.Bold else FontWeight.Normal
                          )
                        },
                        onClick = {
                          playbackSpeed = speed
                          if (isYouTubeSource) {
                            webView.evaluateJavascript("setPlaybackRate($speed);", null)
                          } else {
                            exoPlayer?.setPlaybackSpeed(speed)
                          }
                          isSpeedMenuOpen = false
                        }
                      )
                    }
                  }
                }
              }
            }

            // Center Controls: Normal mode (10s Rewind, Play/Pause, 10s Forward) vs Live mode (Play only when paused)
            if (!isLiveStream) {
              Row(
                modifier = Modifier.align(Alignment.Center),
                horizontalArrangement = Arrangement.spacedBy(28.dp),
                verticalAlignment = Alignment.CenterVertically
              ) {
                IconButton(
                  onClick = {
                    val newPos = (currentPositionMs - 10000L).coerceAtLeast(0L)
                    currentPositionMs = newPos
                    if (isYouTubeSource) {
                      webView.evaluateJavascript("seekTo(${newPos / 1000f});", null)
                    } else {
                      exoPlayer?.seekTo(newPos)
                    }
                  },
                  modifier = Modifier.size(44.dp)
                ) {
                  Icon(
                    imageVector = Icons.Default.Replay10,
                    contentDescription = "Rewind 10 seconds",
                    tint = Color.White,
                    modifier = Modifier.size(32.dp)
                  )
                }

                CenterPlayPauseButton(
                  isPlaying = isPlaying,
                  onClick = {
                    if (isPlaying) {
                      if (isYouTubeSource) {
                        webView.evaluateJavascript("pauseVideo();", null)
                        isPlaying = false
                        pipController.setPlaying(false)
                      } else {
                        exoPlayer?.pause()
                      }
                    } else {
                      if (isYouTubeSource) {
                        webView.evaluateJavascript("playVideo();", null)
                        isPlaying = true
                        pipController.setPlaying(true)
                      } else {
                        exoPlayer?.play()
                      }
                    }
                  }
                )

                IconButton(
                  onClick = {
                    val newPos = (currentPositionMs + 10000L).coerceAtMost(durationMs)
                    currentPositionMs = newPos
                    if (isYouTubeSource) {
                      webView.evaluateJavascript("seekTo(${newPos / 1000f});", null)
                    } else {
                      exoPlayer?.seekTo(newPos)
                    }
                  },
                  modifier = Modifier.size(44.dp)
                ) {
                  Icon(
                    imageVector = Icons.Default.Forward10,
                    contentDescription = "Forward 10 seconds",
                    tint = Color.White,
                    modifier = Modifier.size(32.dp)
                  )
                }
              }
            } else if (!isPlaying && !isBuffering) {
              // Live stream auto-paused (e.g., on app transition): show Play button to reconnect to live edge
              Box(modifier = Modifier.align(Alignment.Center)) {
                CenterPlayPauseButton(
                  isPlaying = false,
                  onClick = {
                    isBuffering = true
                    if (isYouTubeSource) {
                      webView.evaluateJavascript("seekToLiveAndPlay();", null)
                    } else {
                      exoPlayer?.seekToDefaultPosition()
                      exoPlayer?.play()
                    }
                  }
                )
              }
            }

            // Bottom Scrubber Bar: Time & Slider (hidden in Live mode)
            Column(
              modifier = Modifier
                .fillMaxWidth()
                .align(Alignment.BottomCenter)
                .padding(horizontal = 12.dp, vertical = 6.dp)
            ) {
              if (!isLiveStream) {
                Slider(
                  value = (currentPositionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f),
                  onValueChange = { fraction ->
                    val seekTarget = (fraction * durationMs).toLong()
                    currentPositionMs = seekTarget
                    if (isYouTubeSource) {
                      webView.evaluateJavascript("seekTo(${seekTarget / 1000f});", null)
                    } else {
                      exoPlayer?.seekTo(seekTarget)
                    }
                  },
                  colors = SliderDefaults.colors(
                    thumbColor = MaterialTheme.colorScheme.primary,
                    activeTrackColor = MaterialTheme.colorScheme.primary,
                    inactiveTrackColor = Color.White.copy(alpha = 0.3f)
                  ),
                  modifier = Modifier
                    .fillMaxWidth()
                    .height(20.dp)
                )
              }

              Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
              ) {
                if (isLiveStream) {
                  Surface(
                    shape = RoundedCornerShape(6.dp),
                    color = Color(0xFFDC2626)
                  ) {
                    Row(
                      modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                      Box(
                        modifier = Modifier
                          .size(6.dp)
                          .clip(CircleShape)
                          .background(Color.White)
                      )
                      Text(
                        text = "LIVE",
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                        color = Color.White,
                        letterSpacing = 0.8.sp
                      )
                    }
                  }
                } else {
                  Text(
                    text = formatTime(currentPositionMs) + " / " + formatTime(durationMs),
                    style = MaterialTheme.typography.labelSmall,
                    color = Color.White
                  )
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                  IconButton(
                    onClick = { pipController.enterPip() },
                    modifier = Modifier.size(28.dp)
                  ) {
                    Icon(
                      imageVector = Icons.Default.PictureInPictureAlt,
                      contentDescription = "PiP",
                      tint = Color.White,
                      modifier = Modifier.size(18.dp)
                    )
                  }

                  IconButton(
                    onClick = {
                      isFullscreen = !isFullscreen
                      activity?.requestedOrientation = if (isFullscreen) {
                        ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
                      } else {
                        ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                      }
                    },
                    modifier = Modifier.size(28.dp)
                  ) {
                    Icon(
                      imageVector = if (isFullscreen) Icons.Default.FullscreenExit else Icons.Default.Fullscreen,
                      contentDescription = if (isFullscreen) "Exit Fullscreen" else "Fullscreen",
                      tint = Color.White,
                      modifier = Modifier.size(20.dp)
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

      // If in Fullscreen or PiP mode, don't render curriculum & details below
      if (isFullscreen || isInPip) return@Scaffold

      // 2. BELOW VIDEO: LECTURE DETAILS, NOTES & RECOMMENDATIONS
      Column(
        modifier = Modifier
          .fillMaxSize()
          .verticalScroll(rememberScrollState())
          .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
      ) {
        // Lecture Title & Info Card
        ElevatedCard(
          shape = RoundedCornerShape(18.dp),
          colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
          modifier = Modifier.fillMaxWidth()
        ) {
          Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
          ) {
            Text(
              text = lecture.title,
              style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onSurface
            )

            Text(
              text = "Batch: ${batch.title}",
              style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
              color = MaterialTheme.colorScheme.primary
            )

            if (lecture.description.isNotEmpty()) {
              Text(
                text = lecture.description,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
              )
            }

            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.3f), modifier = Modifier.padding(vertical = 4.dp))

            // Theta AI Math Doubt Helper Pill
            Surface(
              shape = RoundedCornerShape(12.dp),
              color = Color(0xFFEFF6FF),
              modifier = Modifier
                .fillMaxWidth()
                .clickable { onOpenThetaAi() }
            ) {
              Row(
                modifier = Modifier.padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
              ) {
                Box(
                  modifier = Modifier
                    .size(34.dp)
                    .clip(CircleShape)
                    .background(Color(0xFF2563EB)),
                  contentAlignment = Alignment.Center
                ) {
                  Icon(Icons.Default.SmartToy, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
                }
                Column(modifier = Modifier.weight(1f)) {
                  Text(
                    text = "Doubt in this lecture?",
                    style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                    color = Color(0xFF1E3A8A)
                  )
                  Text(
                    text = "Ask Theta AI to explain any derivation step",
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                    color = Color(0xFF3B82F6)
                  )
                }
                Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, tint = Color(0xFF2563EB), modifier = Modifier.size(16.dp))
              }
            }
          }
        }

        // Attached DPP & Class PDF Notes Card
        ElevatedCard(
          shape = RoundedCornerShape(18.dp),
          colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
          modifier = Modifier.fillMaxWidth()
        ) {
          Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
          ) {
            Text(
              text = "Attached Study Materials & DPP",
              style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
              color = MaterialTheme.colorScheme.onSurface
            )

            Row(
              modifier = Modifier
                .fillMaxWidth()
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f), RoundedCornerShape(12.dp))
                .padding(12.dp),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically
            ) {
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.weight(1f)
              ) {
                Icon(Icons.Default.Description, contentDescription = null, tint = Color(0xFFDC2626), modifier = Modifier.size(20.dp))
                Column {
                  Text(
                    text = "${lecture.title} - DPP Practice Sheet.pdf",
                    style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                  )
                  Text(
                    text = "1.8 MB • PDF Document",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                  )
                }
              }

              IconButton(onClick = { /* Download DPP */ }) {
                Icon(Icons.Default.Download, contentDescription = "Download DPP", tint = MaterialTheme.colorScheme.primary)
              }
            }
          }
        }

        // Next Lectures in this Course
        if (otherLectures.isNotEmpty()) {
          Text(
            text = "More Lectures in this Batch",
            style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.Bold),
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.padding(top = 4.dp)
          )

          otherLectures.forEach { otherLec ->
            ElevatedCard(
              shape = RoundedCornerShape(16.dp),
              colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface),
              modifier = Modifier
                .fillMaxWidth()
                .clickable { onOpenOtherLecture(otherLec.id) }
            ) {
              Row(
                modifier = Modifier.padding(12.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically
              ) {
                Box(
                  modifier = Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primaryContainer),
                  contentAlignment = Alignment.Center
                ) {
                  Icon(Icons.Default.PlayArrow, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
                }
                Column(modifier = Modifier.weight(1f)) {
                  Text(
                    text = otherLec.title,
                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                  )
                  Text(
                    text = "${otherLec.durationMinutes} mins • Video Lesson",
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
}

@Composable
private fun CenterPlayPauseButton(
  isPlaying: Boolean,
  onClick: () -> Unit
) {
  Box(
    modifier = Modifier
      .size(56.dp)
      .clip(CircleShape)
      .background(MaterialTheme.colorScheme.primary)
      .clickable(onClick = onClick),
    contentAlignment = Alignment.Center
  ) {
    Icon(
      imageVector = if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
      contentDescription = if (isPlaying) "Pause" else "Play",
      tint = Color.White,
      modifier = Modifier.size(32.dp)
    )
  }
}

private class VideoPlayerWebBridge(
  private val handler: Handler,
  private val onReady: (Double, Boolean) -> Unit,
  private val onStateChange: (Int) -> Unit,
  private val onProgress: (Double, Double) -> Unit
) {
  @JavascriptInterface
  fun onReady(duration: Double, isLive: Boolean) {
    handler.post { onReady(duration, isLive) }
  }

  @JavascriptInterface
  fun onStateChange(state: Int) {
    handler.post { onStateChange(state) }
  }

  @JavascriptInterface
  fun onProgress(current: Double, duration: Double) {
    handler.post { onProgress(current, duration) }
  }
}

private fun buildYouTubePlayerHtml(youtubeId: String, appOrigin: String): String {
  return """
    <!DOCTYPE html>
    <html>
    <head>
      <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
      <style>
        * { box-sizing: border-box; }
        body, html { margin: 0; padding: 0; width: 100%; height: 100%; background-color: #000000; overflow: hidden; }
        #player { width: 100%; height: 100%; position: absolute; top: 0; left: 0; border: none; pointer-events: none; }
      </style>
    </head>
    <body>
      <div id="player"></div>
      <script src="https://www.youtube.com/iframe_api"></script>
      <script>
        var player;
        function onYouTubeIframeAPIReady() {
          player = new YT.Player('player', {
            videoId: '$youtubeId',
            playerVars: {
              'autoplay': 0,
              'playsinline': 1,
              'controls': 0,
              'rel': 0,
              'modestbranding': 1,
              'fs': 0,
              'iv_load_policy': 3,
              'disablekb': 1,
              'enablejsapi': 1,
              'origin': '$appOrigin'
            },
            events: {
              'onReady': onPlayerReady,
              'onStateChange': onPlayerStateChange
            }
          });
        }
        function onPlayerReady(event) {
          var isLive = false;
          try {
            if (player && typeof player.getVideoData === 'function') {
              var data = player.getVideoData();
              isLive = !!(data && data.isLive);
            }
          } catch(e) {}
          if (window.AndroidBridge) {
            window.AndroidBridge.onReady(player.getDuration() || 0, isLive);
          }
          if (event && event.target && typeof event.target.playVideo === 'function') {
            event.target.playVideo();
          }
        }
        function onPlayerStateChange(event) {
          if (window.AndroidBridge) {
            window.AndroidBridge.onStateChange(event.data);
          }
        }
        function playVideo() { try { if (player && player.playVideo) player.playVideo(); } catch(e){} }
        function pauseVideo() { try { if (player && player.pauseVideo) player.pauseVideo(); } catch(e){} }
        function seekTo(sec) { try { if (player && player.seekTo) player.seekTo(sec, true); } catch(e){} }
        function seekToLiveAndPlay() {
          try {
            if (player) {
              var liveEdge = (typeof player.getDuration === 'function') ? (player.getDuration() || 0) : 0;
              if (liveEdge > 0 && typeof player.seekTo === 'function') {
                player.seekTo(liveEdge, true);
              }
              if (typeof player.playVideo === 'function') {
                player.playVideo();
              }
            }
          } catch(e){}
        }
        function syncPlayerState() {
          try {
            if (player && typeof player.getPlayerState === 'function' && window.AndroidBridge) {
              window.AndroidBridge.onStateChange(player.getPlayerState());
            }
          } catch(e){}
        }
        function setPlaybackRate(rate) { try { if (player && player.setPlaybackRate) player.setPlaybackRate(rate); } catch(e){} }
        setInterval(function() {
          if (player && typeof player.getPlayerState === 'function' && player.getPlayerState() === 1 &&
              typeof player.getCurrentTime === 'function' && typeof player.getDuration === 'function') {
            var c = player.getCurrentTime() || 0;
            var d = player.getDuration() || 0;
            if (window.AndroidBridge) {
              window.AndroidBridge.onProgress(c, d);
            }
          }
        }, 500);
      </script>
    </body>
    </html>
  """.trimIndent()
}

private fun formatTime(millis: Long): String {
  val totalSeconds = (millis / 1000).coerceAtLeast(0)
  val minutes = totalSeconds / 60
  val seconds = totalSeconds % 60
  return String.format("%02d:%02d", minutes, seconds)
}
