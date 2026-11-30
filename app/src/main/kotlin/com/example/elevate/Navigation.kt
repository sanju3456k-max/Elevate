package com.example.elevate

import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.navigation3.runtime.entryProvider
import androidx.navigation3.runtime.rememberNavBackStack
import androidx.navigation3.ui.NavDisplay
import com.example.elevate.ui.analytics.AnalyticsScreen
import com.example.elevate.ui.batch.BatchDetailScreen
import com.example.elevate.ui.main.MainScreen
import com.example.elevate.ui.notes.HtmlNotesStudioScreen
import com.example.elevate.ui.notes.NotesStudioScreen
import com.example.elevate.ui.notif.NotificationCenterScreen
import com.example.elevate.ui.omr.OmrAttemptStudioScreen
import com.example.elevate.ui.omr.OmrScannerScreen
import com.example.elevate.ui.player.VideoPlayerScreen
import com.example.elevate.ui.test.CbtTestScreen
import com.example.elevate.ui.test.CustomTestBuilderScreen
import com.example.elevate.ui.test.TestCreatorStudioScreen
import com.example.elevate.ui.test.TestSolutionScreen
import com.example.elevate.ui.theta.ThetaAiScreen

@Composable
fun MainNavigation() {
  val backStack = rememberNavBackStack(Main)
  val activity = LocalActivity.current

  NavDisplay(
    backStack = backStack,
    onBack = {
      if (backStack.size > 1) {
        backStack.removeLastOrNull()
      } else {
        activity?.finish()
      }
    },
    entryProvider =
      entryProvider {
        entry<Main> {
          MainScreen(onItemClick = { navKey -> backStack.add(navKey) })
        }
        entry<BatchDetail> { key ->
          BatchDetailScreen(
            batchId = key.batchId,
            onBack = { backStack.removeLastOrNull() },
            onPlayLecture = { bId, lecId ->
              backStack.add(VideoPlayer(bId, lecId))
            },
            onOpenTest = { testId ->
              backStack.add(CbtTest(testId))
            },
            onOpenOmrTest = { testId ->
              backStack.add(OmrAttemptStudio(testId))
            }
          )
        }
        entry<VideoPlayer> { key ->
          VideoPlayerScreen(
            batchId = key.batchId,
            lectureId = key.lectureId,
            onBack = { backStack.removeLastOrNull() },
            onOpenOtherLecture = { newLecId ->
              backStack.removeLastOrNull()
              backStack.add(VideoPlayer(key.batchId, newLecId))
            },
            onOpenThetaAi = {
              backStack.add(ThetaAi)
            }
          )
        }
        entry<CbtTest> { key ->
          CbtTestScreen(
            testId = key.testId,
            onBack = { backStack.removeLastOrNull() },
            onFinishTest = { backStack.removeLastOrNull() },
            onViewSolution = { attemptId ->
              backStack.removeLastOrNull()
              backStack.add(TestSolution(attemptId))
            },
            onOpenLeaderboard = { testId ->
              backStack.add(Leaderboard(testId))
            }
          )
        }
        entry<TestSolution> { key ->
          TestSolutionScreen(
            attemptId = key.attemptId,
            onNavigateBack = { backStack.removeLastOrNull() },
            onRetakeTest = { testId ->
              backStack.removeLastOrNull()
              backStack.add(CbtTest(testId))
            },
            onOpenLeaderboard = { testId ->
              backStack.add(Leaderboard(testId))
            }
          )
        }
        entry<Leaderboard> { key ->
          com.example.elevate.ui.leaderboard.LeaderboardScreen(
            testId = key.testId,
            onNavigateBack = { backStack.removeLastOrNull() }
          )
        }
        entry<TestCreator> {
          TestCreatorStudioScreen(
            onNavigateBack = { backStack.removeLastOrNull() },
            onTestSaved = { newTestId ->
              backStack.removeLastOrNull()
              backStack.add(CbtTest(newTestId))
            }
          )
        }
        entry<OmrScanner> {
          OmrScannerScreen(
            onNavigateBack = { backStack.removeLastOrNull() }
          )
        }
        entry<Notifications> {
          NotificationCenterScreen(
            onNavigateBack = { backStack.removeLastOrNull() },
            onOpenLecture = { bId, lecId ->
              backStack.add(VideoPlayer(bId, lecId))
            },
            onOpenTest = { tId ->
              backStack.add(CbtTest(tId))
            }
          )
        }
        entry<Analytics> {
          AnalyticsScreen(
            onNavigateBack = { backStack.removeLastOrNull() },
            onOpenAttemptDetail = { attemptId ->
              backStack.add(TestSolution(attemptId))
            },
            onOpenLeaderboard = { testId ->
              backStack.add(Leaderboard(testId))
            }
          )
        }
        entry<OmrAttemptStudio> { key ->
          OmrAttemptStudioScreen(
            testId = key.testId,
            onNavigateBack = { backStack.removeLastOrNull() },
            onViewSolution = { attemptId ->
              backStack.removeLastOrNull()
              backStack.add(TestSolution(attemptId))
            }
          )
        }
        entry<CustomTestBuilder> {
          CustomTestBuilderScreen(
            onNavigateBack = { backStack.removeLastOrNull() },
            onStartCbtTest = { tId ->
              backStack.removeLastOrNull()
              backStack.add(CbtTest(tId))
            },
            onStartOmrTest = { tId ->
              backStack.removeLastOrNull()
              backStack.add(OmrAttemptStudio(tId))
            }
          )
        }
        entry<NotesStudio> {
          NotesStudioScreen(
            onNavigateBack = { backStack.removeLastOrNull() },
            onStartTest = { testId ->
              backStack.add(CbtTest(testId))
            },
            onOpenHtmlStudio = {
              backStack.add(HtmlNotesStudio)
            }
          )
        }
        entry<HtmlNotesStudio> {
          HtmlNotesStudioScreen(
            onNavigateBack = { backStack.removeLastOrNull() }
          )
        }
        entry<ThetaAi> {
          ThetaAiScreen(
            onNavigateBack = { backStack.removeLastOrNull() }
          )
        }
      },
  )
}
