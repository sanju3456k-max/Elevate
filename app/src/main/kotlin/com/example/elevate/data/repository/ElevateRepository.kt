package com.example.elevate.data.repository

import com.example.elevate.data.model.Announcement
import com.example.elevate.data.model.Batch
import com.example.elevate.data.model.Chapter
import com.example.elevate.data.model.DocumentNote
import com.example.elevate.data.model.ExamTest
import com.example.elevate.data.model.HtmlNoteItem
import com.example.elevate.data.model.HtmlProject
import com.example.elevate.data.model.HtmlViewportMode
import com.example.elevate.data.model.Lecture
import com.example.elevate.data.model.MathQuestion
import com.example.elevate.data.model.NotesResource
import com.example.elevate.data.model.QuestionAttemptDetail
import com.example.elevate.data.model.QuestionType
import com.example.elevate.data.model.RevisionNote
import com.example.elevate.data.model.SampleHtmlNotesData
import com.example.elevate.data.model.SampleNotesData
import com.example.elevate.data.model.TestAttemptResult
import android.util.Log
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

data class ElevateUser(
  val uid: String,
  val displayName: String?,
  val email: String?,
  val photoUrl: String?,
  val isAnonymous: Boolean = false,
  val role: String = "student"
) {
  val isMasterAdmin: Boolean
    get() = isMasterUser(email) || role == "admin" || role == "teacher"
}

fun isMasterUser(email: String?): Boolean {
  if (email.isNullOrBlank()) return false
  val lower = email.lowercase().trim()
  val owner = com.example.elevate.BuildConfig.OWNER_EMAIL.lowercase().trim()
  if (lower == owner) return true
  return owner == "sanju3456k@gmail.com" && lower == "student3456k@gmail.com"
}

fun FirebaseUser.toElevateUser(): ElevateUser {
  return ElevateUser(
    uid = uid,
    displayName = displayName ?: email?.substringBefore("@") ?: "Student",
    email = email,
    photoUrl = photoUrl?.toString(),
    isAnonymous = isAnonymous
  )
}

object ElevateRepository {

  const val GOOGLE_WEB_CLIENT_ID = "649642031919-tmtgoi10dbdq6jka2662pqdrnkdkpp9s.apps.googleusercontent.com"

  private val auth: FirebaseAuth by lazy { FirebaseAuth.getInstance() }
  private val _currentUser = MutableStateFlow<ElevateUser?>(try { FirebaseAuth.getInstance().currentUser?.toElevateUser() } catch (_: Exception) { null })
  val currentUser: StateFlow<ElevateUser?> = _currentUser.asStateFlow()

  init {
    try {
      auth.addAuthStateListener { fbAuth ->
        val user = fbAuth.currentUser
        _currentUser.value = user?.toElevateUser()
        Log.i("ElevateAuth", "Auth state changed: user=${user?.email}, uid=${user?.uid}")
        if (user != null) {
          syncUserData(user.uid)
        } else {
          userAttemptsListener?.remove()
          userTestsListener?.remove()
          userProfileListener?.remove()
        }
      }
    } catch (e: Exception) {
      Log.w("ElevateAuth", "Failed to add auth state listener: ${e.message}")
    }
  }

  fun signInWithGoogleIdToken(idToken: String, onResult: (Boolean, String?) -> Unit) {
    try {
      val credential = GoogleAuthProvider.getCredential(idToken, null)
      auth.signInWithCredential(credential)
        .addOnSuccessListener { result ->
          val user = result.user
          _currentUser.value = user?.toElevateUser()
          Log.i("ElevateAuth", "Google sign-in successful: ${user?.email}")
          if (user != null) {
            syncUserData(user.uid)
          }
          onResult(true, null)
        }
        .addOnFailureListener { err ->
          Log.e("ElevateAuth", "Google sign-in failed: ${err.message}", err)
          onResult(false, err.message)
        }
    } catch (e: Exception) {
      Log.e("ElevateAuth", "Error creating credential: ${e.message}", e)
      onResult(false, e.message)
    }
  }

  fun signInAsDemoUser(
    name: String = "Sanju Kumar",
    email: String = "sanju3456k@gmail.com",
    uid: String = "B0DeZmlpyGToNoNm9laiTQ3KNqp1"
  ) {
    _currentUser.value = ElevateUser(
      uid = uid,
      displayName = name,
      email = email,
      photoUrl = "https://lh3.googleusercontent.com/a/ACg8ocKCaY8nFjEDNflxyIJe_jWPne9pjYY8V_9Myy7_1HPKDuRXzA=s96-c",
      isAnonymous = false
    )
    syncUserData(uid)
  }

  fun signOut() {
    try {
      auth.signOut()
    } catch (_: Exception) {}
    userAttemptsListener?.remove()
    userTestsListener?.remove()
    userProfileListener?.remove()
    _currentUser.value = null
    _attempts.value = emptyList()
    _enrolledBatchIds.value = emptySet()
  }

  // Reactive State Flows: Strictly backed by real Cloud Firestore data
  private val _batches = MutableStateFlow<List<Batch>>(emptyList())
  val batches: StateFlow<List<Batch>> = _batches.asStateFlow()

  private val _chapters = MutableStateFlow<List<Chapter>>(emptyList())
  val chapters: StateFlow<List<Chapter>> = _chapters.asStateFlow()

  private val _lectures = MutableStateFlow<List<Lecture>>(emptyList())
  val lectures: StateFlow<List<Lecture>> = _lectures.asStateFlow()

  val officialSampleQuestions: List<MathQuestion> = listOf(
    MathQuestion(
      id = "diag-q1",
      questionNumber = 1,
      section = "Statics, Dynamics & Conic Sections",
      type = QuestionType.SINGLE_CHOICE,
      promptText = "A block of mass m rests on an inclined plane of inclination \\theta with coefficient of friction \\mu. Refer to the diagram below. What is the minimum coefficient of static friction \\mu required to prevent the block from slipping down the incline?",
      mathLatex = "\\mu \\ge \\tan \\theta",
      options = listOf(
        "\\mu \\ge \\tan \\theta",
        "\\mu \\ge \\sin \\theta",
        "\\mu \\ge \\cos \\theta",
        "\\mu \\ge \\cot \\theta"
      ),
      correctOptionIndex = 0,
      positiveMarks = 1,
      negativeMarks = 0,
      explanationLatex = "Resolving forces along the incline: mg \\sin \\theta - f_s = 0. Normal force N = mg \\cos \\theta. Since maximum friction f_s \\le \\mu N, we have mg \\sin \\theta \\le \\mu mg \\cos \\theta \\implies \\mu \\ge \\tan \\theta.",
      shortcutTip = "Equate component of gravity along the incline to the limiting friction force."
    ),
    MathQuestion(
      id = "diag-q2",
      questionNumber = 2,
      section = "Statics, Dynamics & Conic Sections",
      type = QuestionType.SINGLE_CHOICE,
      promptText = "Refer to the parabola y^2 = 4ax depicted in the diagram. What is the equation of the directrix line and the coordinates of the focus S?",
      mathLatex = "y^2 = 4ax",
      options = listOf(
        "Focus S(a, 0), Directrix x = -a",
        "Focus S(0, a), Directrix y = -a",
        "Focus S(-a, 0), Directrix x = a",
        "Focus S(2a, 0), Directrix x = -2a"
      ),
      correctOptionIndex = 0,
      positiveMarks = 1,
      negativeMarks = 0,
      explanationLatex = "By standard definition of the parabola y^2 = 4ax, every point P(x,y) is equidistant from focus (a, 0) and directrix x = -a.",
      shortcutTip = "Recall that for y^2 = 4ax, the axis of symmetry is the x-axis."
    ),
    MathQuestion(
      id = "diag-q3",
      questionNumber = 3,
      section = "Statics, Dynamics & Conic Sections",
      type = QuestionType.SINGLE_CHOICE,
      promptText = "A projectile is launched from ground level with speed u at angle \\theta to the horizontal as shown in the trajectory diagram. What is the total horizontal range R (neglecting air resistance)?",
      mathLatex = "R = \\frac{u^2 \\sin(2\\theta)}{g}",
      options = listOf(
        "R = \\frac{u^2 \\sin(2\\theta)}{g}",
        "R = \\frac{u^2 \\sin^2 \\theta}{2g}",
        "R = \\frac{2u \\sin \\theta}{g}",
        "R = \\frac{u^2 \\cos(2\\theta)}{g}"
      ),
      correctOptionIndex = 0,
      positiveMarks = 1,
      negativeMarks = 0,
      explanationLatex = "Time of flight is T = \\frac{2u\\sin\\theta}{g}. Horizontal speed is constant at u_x = u\\cos\\theta. Thus horizontal range R = u_x T = \\frac{2u^2 \\sin\\theta \\cos\\theta}{g} = \\frac{u^2 \\sin(2\\theta)}{g}.",
      shortcutTip = "Multiply horizontal velocity component by total time of flight."
    ),
    MathQuestion(
      id = "diag-q4",
      questionNumber = 4,
      section = "Statics, Dynamics & Conic Sections",
      type = QuestionType.SINGLE_CHOICE,
      promptText = "For the ellipse \\frac{x^2}{a^2} + \\frac{y^2}{b^2} = 1 (a > b) illustrated with foci F_1 and F_2, what is the sum of focal distances PF_1 + PF_2 for any point P on the curve?",
      mathLatex = "PF_1 + PF_2 = 2a",
      options = listOf(
        "2a",
        "2b",
        "a + b",
        "2\\sqrt{a^2 - b^2}"
      ),
      correctOptionIndex = 0,
      positiveMarks = 1,
      negativeMarks = 0,
      explanationLatex = "By the geometric focal definition of an ellipse, the locus of points whose sum of distances from two fixed points (foci) is constant and equals the major axis length: PF_1 + PF_2 = 2a.",
      shortcutTip = "The sum of distances from any point on an ellipse to both foci is equal to the length of the major axis."
    ),
    MathQuestion(
      id = "diag-q5",
      questionNumber = 5,
      section = "Statics, Dynamics & Conic Sections",
      type = QuestionType.SINGLE_CHOICE,
      promptText = "Three coplanar forces F_1, F_2, F_3 act at a point O in static equilibrium as illustrated in the force diagram. According to Lami's Theorem, which relation correctly relates the forces and their opposite angles \\alpha, \\beta, \\gamma?",
      mathLatex = "\\frac{F_1}{\\sin\\alpha} = \\frac{F_2}{\\sin\\beta} = \\frac{F_3}{\\sin\\gamma}",
      options = listOf(
        "\\frac{F_1}{\\sin\\alpha} = \\frac{F_2}{\\sin\\beta} = \\frac{F_3}{\\sin\\gamma}",
        "\\frac{F_1}{\\cos\\alpha} = \\frac{F_2}{\\cos\\beta} = \\frac{F_3}{\\cos\\gamma}",
        "F_1 \\sin\\alpha = F_2 \\sin\\beta = F_3 \\sin\\gamma",
        "\\frac{F_1}{\\tan\\alpha} = \\frac{F_2}{\\tan\\beta} = \\frac{F_3}{\\tan\\gamma}"
      ),
      correctOptionIndex = 0,
      positiveMarks = 1,
      negativeMarks = 0,
      explanationLatex = "Lami's Theorem states that if three coplanar forces acting at a point are in equilibrium, each force is directly proportional to the sine of the angle between the other two forces.",
      shortcutTip = "Forces are in equilibrium when each is proportional to the sine of the angle opposite to it."
    )
  )

  val officialSampleTest = ExamTest(
    id = "sample-mechanics-conics-diagrams",
    title = "Statics, Dynamics & Conic Sections",
    batchId = "batch_1794900009520",
    durationMinutes = 15,
    totalQuestions = 5,
    totalMarks = 5,
    questions = officialSampleQuestions
  )

  val defaultQuestions: List<MathQuestion> = officialSampleQuestions

  private val _tests = MutableStateFlow<List<ExamTest>>(listOf(officialSampleTest))
  val tests: StateFlow<List<ExamTest>> = _tests.asStateFlow()

  private val _attempts = MutableStateFlow<List<TestAttemptResult>>(emptyList())
  val attempts: StateFlow<List<TestAttemptResult>> = _attempts.asStateFlow()

  // In guest mode (matching web initialData.ts), enrolledBatchIds is empty by default
  private val _enrolledBatchIds = MutableStateFlow<Set<String>>(emptySet())
  val enrolledBatchIds: StateFlow<Set<String>> = _enrolledBatchIds.asStateFlow()

  private val _watchProgress = MutableStateFlow<Map<String, Int>>(emptyMap())
  val watchProgress: StateFlow<Map<String, Int>> = _watchProgress.asStateFlow()

  private val _revisionNotes = MutableStateFlow(SampleNotesData.defaultRevisionNotes)
  val revisionNotes: StateFlow<List<RevisionNote>> = _revisionNotes.asStateFlow()

  private val _documentNotes = MutableStateFlow(SampleNotesData.defaultDocumentNotes)
  val documentNotes: StateFlow<List<DocumentNote>> = _documentNotes.asStateFlow()

  private val _resources = MutableStateFlow(SampleNotesData.defaultResources)
  val resources: StateFlow<List<NotesResource>> = _resources.asStateFlow()

  private val _htmlProjects = MutableStateFlow(SampleHtmlNotesData.initialProjects)
  val htmlProjects: StateFlow<List<HtmlProject>> = _htmlProjects.asStateFlow()

  fun createHtmlProject(name: String, description: String = "") {
    val newProject = HtmlProject(
      name = name,
      description = description,
      files = listOf(
        HtmlNoteItem(
          title = "Slide 1 - Introduction",
          code = com.example.elevate.data.model.SampleHtmlTemplates.SLIDE_PRESENTATION,
          viewportMode = HtmlViewportMode.SLIDE
        )
      )
    )
    _htmlProjects.update { listOf(newProject) + it }
  }

  fun addNoteToProject(projectId: String, title: String, templateCode: String, viewportMode: HtmlViewportMode = HtmlViewportMode.SLIDE) {
    val newNote = HtmlNoteItem(
      title = title,
      code = templateCode,
      viewportMode = viewportMode
    )
    _htmlProjects.update { projects ->
      projects.map { p ->
        if (p.id == projectId) {
          p.copy(files = p.files + newNote, updatedAt = System.currentTimeMillis())
        } else p
      }
    }
  }

  fun updateNoteCode(projectId: String, noteId: String, newCode: String) {
    _htmlProjects.update { projects ->
      projects.map { p ->
        if (p.id == projectId) {
          p.copy(
            files = p.files.map { f ->
              if (f.id == noteId) f.copy(code = newCode, updatedAt = System.currentTimeMillis()) else f
            },
            updatedAt = System.currentTimeMillis()
          )
        } else p
      }
    }
  }

  fun updateNoteTitle(projectId: String, noteId: String, newTitle: String) {
    _htmlProjects.update { projects ->
      projects.map { p ->
        if (p.id == projectId) {
          p.copy(
            files = p.files.map { f ->
              if (f.id == noteId) f.copy(title = newTitle, updatedAt = System.currentTimeMillis()) else f
            },
            updatedAt = System.currentTimeMillis()
          )
        } else p
      }
    }
  }

  fun updateNoteViewport(projectId: String, noteId: String, viewportMode: HtmlViewportMode) {
    _htmlProjects.update { projects ->
      projects.map { p ->
        if (p.id == projectId) {
          p.copy(
            files = p.files.map { f ->
              if (f.id == noteId) f.copy(viewportMode = viewportMode, updatedAt = System.currentTimeMillis()) else f
            },
            updatedAt = System.currentTimeMillis()
          )
        } else p
      }
    }
  }

  fun deleteNote(projectId: String, noteId: String) {
    _htmlProjects.update { projects ->
      projects.map { p ->
        if (p.id == projectId) {
          p.copy(files = p.files.filter { it.id != noteId }, updatedAt = System.currentTimeMillis())
        } else p
      }
    }
  }

  fun deleteProject(projectId: String) {
    _htmlProjects.update { projects -> projects.filter { it.id != projectId } }
  }

  fun addRevisionNote(note: RevisionNote) {
    _revisionNotes.update { listOf(note) + it }
  }

  fun toggleBookmark(noteId: String) {
    _revisionNotes.update { current ->
      current.map { if (it.id == noteId) it.copy(isBookmarked = !it.isBookmarked) else it }
    }
  }

  fun deleteRevisionNote(noteId: String) {
    _revisionNotes.update { current -> current.filter { it.id != noteId } }
  }

  // Batch Access & Enrollment Logic (1:1 with Web App LmsContext.tsx lines 1190-1385)
  fun isMasterAdmin(): Boolean {
    return _currentUser.value?.isMasterAdmin == true
  }

  fun isGuestUser(): Boolean {
    val u = _currentUser.value
    return u == null || u.isAnonymous || u.uid == "guest"
  }

  fun isGuestAllowedForBatch(batchId: String): Boolean {
    val b = getBatch(batchId) ?: return false
    // Rule 1: DRAFT LOCK - Unpublished (Draft) batches can NEVER be accessed by guests!
    if (!b.isPublished) return false
    // Rule 2: SECRET ROSTER LOCK - Stealth/Private batches can NEVER be accessed by guests!
    if (b.isPrivateRosterOnly) return false
    // Rule 3: Batch-Specific Guest Pass - If batch has allowGuestAccess === true, guests ALWAYS have access!
    return b.allowGuestAccess
  }

  fun isEnrolled(batchId: String): Boolean {
    // 1. Authenticated Master Admin or Faculty always has preview and authoring rights
    if (isMasterAdmin()) return true
    // 2. Check if student is explicitly enrolled in the roster
    return _enrolledBatchIds.value.contains(batchId)
  }

  fun canAccessBatchContent(batchId: String): Boolean {
    if (isMasterAdmin()) return true
    if (isEnrolled(batchId)) return true
    return isGuestAllowedForBatch(batchId)
  }

  /**
   * Visibility Rule: Cloned 1:1 from Web App HomeDashboard.tsx (lines 3769-3780)
   * 1. Master Admin: Always sees all batches (Draft, Secret Roster-Only, and Published).
   * 2. Enrolled Students: An officially enrolled student can ALWAYS see their enrolled course,
   *    even if Draft (isPublished == false) or Secret Roster-Only (isPrivateRosterOnly == true).
   * 3. Rule 'publish_used_to_student_test_pass': Draft batches are NOT for student test pass or catalog.
   *    Non-enrolled users and guests can NEVER see Draft batches.
   * 4. Rule 'selected_students_means_roster_only': Stealth / Roster-exclusive batches are strictly for
   *    selected admitted students and are 100% HIDDEN from catalog for non-enrolled students and guests.
   */
  fun isBatchVisibleToUser(batch: Batch): Boolean {
    if (isMasterAdmin()) return true
    if (isEnrolled(batch.id)) return true
    if (!batch.isPublished) return false
    if (batch.isPrivateRosterOnly) return false
    return true
  }

  fun getVisibleBatches(): List<Batch> {
    return _batches.value.filter { isBatchVisibleToUser(it) }
  }

  fun enrollBatch(batchId: String, onResult: (Boolean, String) -> Unit = { _, _ -> }) {
    val isGuest = isGuestUser()
    val targetBatch = getBatch(batchId)
    val batchTitle = targetBatch?.title ?: "Batch"

    if (isGuest) {
      if (!isGuestAllowedForBatch(batchId)) {
        onResult(false, "Official Roster Admission Required: Sign in with registered student account.")
        return
      }
      _enrolledBatchIds.update { it + batchId }
      onResult(true, "🎉 Free Guest Pass Activated for \"$batchTitle\"!")
      return
    }

    val user = currentUser.value
    val uid = user?.uid ?: return

    if (targetBatch != null && !targetBatch.allowGuestAccess && !isMasterAdmin()) {
      onResult(false, "Official Roster Admission Required: Contact administration to enroll.")
      return
    }

    _enrolledBatchIds.update { it + batchId }
    onResult(true, "Enrolled in \"$batchTitle\" successfully!")

    try {
      val enrollData = mapOf(
        "batchId" to batchId,
        "userId" to uid,
        "studentEmail" to (user.email ?: ""),
        "studentName" to (user.displayName ?: "Student"),
        "enrolledAt" to java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US).format(java.util.Date()),
        "status" to "active"
      )
      firestore.collection("batches").document(batchId)
        .collection("enrollments").document(uid).set(enrollData)
        .addOnSuccessListener {
          Log.i("ElevateFirebase", "Synced enrollment for batch $batchId to Firestore")
        }

      firestore.collection("users").document(uid)
        .update("enrolledBatchIds", com.google.firebase.firestore.FieldValue.arrayUnion(batchId))
    } catch (e: Exception) {
      Log.w("ElevateFirebase", "Error syncing enrollment: ${e.message}")
    }
  }

  fun unenrollBatch(batchId: String) {
    _enrolledBatchIds.update { it - batchId }
    try {
      val user = currentUser.value
      val uid = user?.uid ?: "guest"
      if (uid != "guest" && !user!!.isAnonymous) {
        firestore.collection("batches").document(batchId)
          .collection("enrollments").document(uid).delete()
        firestore.collection("users").document(uid)
          .update("enrolledBatchIds", com.google.firebase.firestore.FieldValue.arrayRemove(batchId))
      }
    } catch (_: Exception) {}
  }

  fun getBatch(batchId: String): Batch? {
    return _batches.value.find { it.id == batchId }
  }

  fun getTest(testId: String): ExamTest? {
    return _tests.value.find { it.id == testId }
  }

  fun saveCustomTest(test: ExamTest) {
    _tests.update { current ->
      val index = current.indexOfFirst { it.id == test.id }
      if (index >= 0) {
        current.toMutableList().apply { set(index, test) }
      } else {
        listOf(test) + current
      }
    }
    try {
      val user = currentUser.value
      val uid = user?.uid ?: "guest"
      if (uid != "guest" && !user!!.isAnonymous) {
        val testData = hashMapOf(
          "id" to test.id,
          "title" to test.title,
          "batchId" to test.batchId,
          "durationMinutes" to test.durationMinutes,
          "totalQuestions" to test.totalQuestions,
          "questionCount" to test.totalQuestions,
          "totalMarks" to test.totalMarks,
          "authorId" to uid,
          "authorName" to (user.displayName ?: "Student"),
          "createdAt" to java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US).format(java.util.Date()),
          "updatedAt" to java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US).format(java.util.Date()),
          "questions" to test.questions.map { q ->
            mapOf(
              "id" to q.id,
              "text" to q.promptText,
              "mathLatex" to q.mathLatex,
              "options" to q.options,
              "correctAnswer" to q.correctOptionIndex,
              "points" to q.positiveMarks,
              "negativeMarks" to q.negativeMarks,
              "explanation" to q.explanationLatex,
              "shortcutTip" to q.shortcutTip,
              "topic" to q.section
            )
          }
        )
        firestore.collection("users").document(uid).collection("tests").document(test.id).set(testData)
      }
    } catch (_: Exception) {}
  }

  fun saveAttempt(attempt: TestAttemptResult) {
    _attempts.update { listOf(attempt) + it }
    try {
      val user = currentUser.value
      val uid = user?.uid ?: "guest"
      val uName = user?.displayName ?: "Guest Student"
      val uEmail = user?.email ?: "guest@elevate.app"
      val isoTime = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US).format(java.util.Date(attempt.completedAt))

      val attemptData = hashMapOf(
        "id" to attempt.id,
        "userId" to uid,
        "userName" to uName,
        "userEmail" to uEmail,
        "testId" to attempt.testId,
        "testTitle" to attempt.testTitle,
        "score" to attempt.score,
        "maxScore" to attempt.maxScore,
        "totalPoints" to attempt.maxScore,
        "percentage" to attempt.percentage,
        "totalQuestions" to attempt.totalQuestions,
        "correctCount" to attempt.correctCount,
        "incorrectCount" to attempt.incorrectCount,
        "skippedCount" to attempt.skippedCount,
        "timeSpentSeconds" to attempt.timeSpentSeconds,
        "completedAt" to isoTime,
        "createdAt" to isoTime,
        "updatedAt" to isoTime,
        "passed" to (attempt.percentage >= 40f),
        "attemptMode" to "online",
        "questionDetails" to attempt.questionDetails.map { q ->
          hashMapOf(
            "questionId" to q.questionId,
            "questionNumber" to q.questionNumber,
            "promptText" to q.promptText,
            "mathLatex" to q.mathLatex,
            "options" to q.options,
            "selectedOptionIndex" to q.selectedOptionIndex,
            "correctOptionIndex" to q.correctOptionIndex,
            "isCorrect" to q.isCorrect,
            "marksObtained" to q.marksObtained,
            "explanationLatex" to q.explanationLatex,
            "shortcutTip" to q.shortcutTip
          )
        }
      )

      if (uid != "guest" && !user!!.isAnonymous) {
        // Direct real-time write to /users/{uid}/attempts/{attempt.id} (matching web app App.tsx)
        firestore.collection("users").document(uid).collection("attempts").document(attempt.id).set(attemptData)
          .addOnSuccessListener {
            Log.i("ElevateFirebase", "Successfully persisted attempt ${attempt.id} to users/$uid/attempts")
          }
          .addOnFailureListener { e ->
            Log.w("ElevateFirebase", "Failed to persist attempt to Firestore: ${e.message}")
          }

        // Publish to /test_leaderboards/{testId}/attempts/{uid}
        firestore.collection("test_leaderboards").document(attempt.testId).collection("attempts").document(uid).set(attemptData)
          .addOnSuccessListener {
            Log.i("ElevateFirebase", "Successfully published to test_leaderboards/${attempt.testId}/attempts/$uid")
          }
      }
    } catch (e: Exception) {
      Log.w("ElevateFirebase", "Error in saveAttempt: ${e.message}")
    }
  }

  fun getAttempt(attemptId: String): TestAttemptResult? {
    return _attempts.value.find { it.id == attemptId }
  }

  fun updateWatchProgress(lectureId: String, seconds: Int) {
    _watchProgress.update { current ->
      current + (lectureId to seconds)
    }
  }

  // --- Real-time Firebase Firestore Synchronization ---
  private val firestore by lazy { FirebaseFirestore.getInstance() }
  private var batchesListener: ListenerRegistration? = null
  private var userAttemptsListener: ListenerRegistration? = null
  private var userTestsListener: ListenerRegistration? = null
  private var userProfileListener: ListenerRegistration? = null
  private val batchSubListeners = mutableMapOf<String, MutableList<ListenerRegistration>>()

  init {
    startFirestoreSync()
  }

  fun parseExamTestFromDocument(doc: com.google.firebase.firestore.DocumentSnapshot, defaultBatchId: String = ""): ExamTest? {
    val rawQuestions = doc.get("questions") as? List<*>
    val parsedQuestions: List<MathQuestion> = rawQuestions?.mapIndexedNotNull { index, item ->
      val qMap = item as? Map<*, *> ?: return@mapIndexedNotNull null
      val qId = qMap["id"]?.toString() ?: "q-${index + 1}"
      val qText = qMap["text"]?.toString() ?: qMap["promptText"]?.toString() ?: ""
      val qMath = qMap["mathLatex"]?.toString() ?: ""
      val rawOptions = qMap["options"] as? List<*>
      val optionsList = rawOptions?.mapNotNull { opt ->
        when (opt) {
          is String -> opt
          is Map<*, *> -> opt["stringValue"]?.toString() ?: opt.values.firstOrNull()?.toString()
          else -> opt?.toString()
        }
      } ?: emptyList()
      val correctIdx = (qMap["correctAnswer"] as? Number)?.toInt()
        ?: (qMap["correctOptionIndex"] as? Number)?.toInt()
        ?: 0
      val explanation = qMap["explanation"]?.toString() ?: qMap["solution"]?.toString() ?: qMap["explanationLatex"]?.toString() ?: ""
      val tip = qMap["shortcutTip"]?.toString() ?: qMap["hint"]?.toString() ?: ""
      val posMarks = (qMap["points"] as? Number)?.toInt() ?: (qMap["positiveMarks"] as? Number)?.toInt() ?: 1
      val negMarks = (qMap["negativeMarks"] as? Number)?.toInt() ?: 0

      MathQuestion(
        id = qId,
        questionNumber = (qMap["questionNumber"] as? Number)?.toInt() ?: (index + 1),
        section = qMap["topic"]?.toString() ?: qMap["section"]?.toString() ?: "Mathematics",
        type = QuestionType.SINGLE_CHOICE,
        promptText = qText,
        mathLatex = qMath,
        options = optionsList,
        correctOptionIndex = correctIdx,
        positiveMarks = posMarks,
        negativeMarks = negMarks,
        explanationLatex = explanation,
        shortcutTip = tip
      )
    } ?: emptyList()

    val dur = (doc.getLong("timeLimitMinutes")
      ?: doc.getLong("durationMinutes")
      ?: doc.getLong("time")
      ?: 50L).toInt()

    val totalQ = if (parsedQuestions.isNotEmpty()) parsedQuestions.size
      else (doc.getLong("questionCount") ?: doc.getLong("totalQuestions") ?: 10L).toInt()

    return ExamTest(
      id = doc.id,
      title = doc.getString("title") ?: "Assessment Test",
      batchId = doc.getString("batchId") ?: defaultBatchId,
      durationMinutes = dur,
      totalQuestions = totalQ,
      totalMarks = (doc.getLong("totalMarks") ?: (totalQ * 1L)).toInt(),
      questions = if (parsedQuestions.isNotEmpty()) parsedQuestions else officialSampleQuestions
    )
  }

  fun parseAttemptFromDocument(doc: com.google.firebase.firestore.DocumentSnapshot): TestAttemptResult? {
    try {
      val testId = doc.getString("testId") ?: ""
      val testTitle = doc.getString("testTitle") ?: "Assessment"
      val score = (doc.getLong("score") ?: 0L).toInt()
      val maxScore = (doc.getLong("maxScore") ?: (doc.getLong("totalPoints") ?: 0L)).toInt()
      val pct = (doc.getDouble("percentage") ?: (doc.getLong("percentage") ?: 0L).toDouble()).toFloat()
      val totalQ = (doc.getLong("totalQuestions") ?: (if (maxScore > 0) maxScore else 5)).toInt()
      val correctCount = (doc.getLong("correctCount") ?: score.toLong()).toInt()
      val incorrectCount = (doc.getLong("incorrectCount") ?: (doc.getLong("wrongCount") ?: 0L)).toInt()
      val skippedCount = (doc.getLong("skippedCount") ?: (doc.getLong("unattemptedCount") ?: (totalQ - correctCount - incorrectCount).coerceAtLeast(0).toLong())).toInt()
      val timeSpent = (doc.getLong("timeSpentSeconds") ?: 0L).toInt()

      val rawCompletedAt = doc.get("completedAt")
      val completedTimestamp: Long = when (rawCompletedAt) {
        is Number -> rawCompletedAt.toLong()
        is String -> {
          try {
            java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", java.util.Locale.US).parse(rawCompletedAt.substringBefore("."))?.time ?: System.currentTimeMillis()
          } catch (_: Exception) {
            System.currentTimeMillis()
          }
        }
        is com.google.firebase.Timestamp -> rawCompletedAt.toDate().time
        else -> System.currentTimeMillis()
      }

      val rawDetails = doc.get("questionDetails") as? List<Map<String, Any?>>
      val questionDetails = rawDetails?.mapNotNull { map ->
        try {
          QuestionAttemptDetail(
            questionId = map["questionId"] as? String ?: "",
            questionNumber = (map["questionNumber"] as? Number)?.toInt() ?: 1,
            promptText = map["promptText"] as? String ?: "",
            mathLatex = map["mathLatex"] as? String ?: "",
            options = (map["options"] as? List<String>) ?: emptyList(),
            selectedOptionIndex = (map["selectedOptionIndex"] as? Number)?.toInt(),
            correctOptionIndex = (map["correctOptionIndex"] as? Number)?.toInt() ?: 0,
            isCorrect = map["isCorrect"] as? Boolean ?: false,
            marksObtained = (map["marksObtained"] as? Number)?.toInt() ?: 0,
            explanationLatex = map["explanationLatex"] as? String ?: "",
            shortcutTip = map["shortcutTip"] as? String ?: ""
          )
        } catch (_: Exception) { null }
      } ?: emptyList()

      return TestAttemptResult(
        id = doc.id,
        testId = testId,
        testTitle = testTitle,
        score = score,
        maxScore = if (maxScore > 0) maxScore else 5,
        percentage = pct,
        totalQuestions = totalQ,
        correctCount = correctCount,
        incorrectCount = incorrectCount,
        skippedCount = skippedCount,
        timeSpentSeconds = timeSpent,
        completedAt = completedTimestamp,
        questionDetails = questionDetails
      )
    } catch (e: Exception) {
      Log.w("ElevateFirebase", "Error parsing attempt ${doc.id}: ${e.message}")
      return null
    }
  }

  fun syncUserData(uid: String) {
    if (uid.isEmpty() || uid == "guest") return
    Log.i("ElevateFirebase", "Starting real-time sync for user: $uid")

    try {
      // 1. Sync User Profile (/users/{uid})
      userProfileListener?.remove()
      userProfileListener = firestore.collection("users").document(uid)
        .addSnapshotListener { snap, err ->
          if (err != null || snap == null || !snap.exists()) return@addSnapshotListener
          val dName = snap.getString("displayName") ?: snap.getString("name")
          val dEmail = snap.getString("email")
          val photo = snap.getString("photoURL") ?: snap.getString("photoUrl")
          val role = snap.getString("role") ?: "student"
          val rawEnrolled = snap.get("enrolledBatchIds") as? List<*>
          val cloudEnrolledIds = rawEnrolled?.mapNotNull { it?.toString() }?.toSet() ?: emptySet()
          if (cloudEnrolledIds.isNotEmpty()) {
            _enrolledBatchIds.update { it + cloudEnrolledIds }
          }
          if (dName != null || dEmail != null) {
            _currentUser.update { curr ->
              curr?.copy(
                displayName = dName ?: curr.displayName,
                email = dEmail ?: curr.email,
                photoUrl = photo ?: curr.photoUrl,
                role = role
              )
            }
          }
        }

      // 2. Sync User Attempts (/users/{uid}/attempts)
      userAttemptsListener?.remove()
      userAttemptsListener = firestore.collection("users").document(uid).collection("attempts")
        .addSnapshotListener { snapshot, error ->
          if (error != null) {
            Log.w("ElevateFirebase", "Error listening to user attempts: ${error.message}")
            return@addSnapshotListener
          }
          if (snapshot != null && !snapshot.isEmpty) {
            val cloudAttempts = snapshot.documents.mapNotNull { parseAttemptFromDocument(it) }
            if (cloudAttempts.isNotEmpty()) {
              _attempts.update { current ->
                val currentMap = current.associateBy { it.id }.toMutableMap()
                cloudAttempts.forEach { ca ->
                  val existing = currentMap[ca.id]
                  if (existing != null && existing.questionDetails.isNotEmpty() && ca.questionDetails.isEmpty()) {
                    currentMap[ca.id] = ca.copy(questionDetails = existing.questionDetails)
                  } else {
                    currentMap[ca.id] = ca
                  }
                }
                currentMap.values.sortedByDescending { it.completedAt }
              }
              Log.i("ElevateFirebase", "Synced ${cloudAttempts.size} user attempts from Firestore for $uid")
            }
          }
        }

      // 3. Sync User Custom Tests (/users/{uid}/tests)
      userTestsListener?.remove()
      userTestsListener = firestore.collection("users").document(uid).collection("tests")
        .addSnapshotListener { snapshot, error ->
          if (error != null || snapshot == null) return@addSnapshotListener
          val userTests = snapshot.documents.mapNotNull { parseExamTestFromDocument(it, "custom") }
          if (userTests.isNotEmpty()) {
            _tests.update { current ->
              val other = current.filter { !userTests.any { u -> u.id == it.id } }
              other + userTests
            }
            Log.i("ElevateFirebase", "Synced ${userTests.size} custom tests for $uid")
          }
        }

      // 4. Sync User Batch Enrollments
      _batches.value.forEach { batch ->
        firestore.collection("batches").document(batch.id)
          .collection("enrollments").document(uid).get()
          .addOnSuccessListener { enrollDoc ->
            if (enrollDoc != null && enrollDoc.exists() && enrollDoc.getString("status") == "active") {
              _enrolledBatchIds.update { it + batch.id }
            }
          }
      }
    } catch (e: Exception) {
      Log.w("ElevateFirebase", "Error in syncUserData: ${e.message}")
    }
  }

  fun startFirestoreSync() {
    try {
      batchesListener?.remove()
      batchesListener = firestore.collection("batches")
        .addSnapshotListener { snapshot, error ->
          if (error != null) {
            Log.w("ElevateFirebase", "Error listening to batches: ${error.message}")
            return@addSnapshotListener
          }
          if (snapshot != null && !snapshot.isEmpty) {
            val cloudBatches = snapshot.documents.mapNotNull { doc ->
              try {
                val instructorMap = doc.get("instructor") as? Map<*, *>
                val instructorName = instructorMap?.get("name")?.toString()
                  ?: doc.getString("instructor")
                  ?: "Elevate Faculty"
                val instructorDesignation = instructorMap?.get("designation")?.toString() ?: "Master Educator"
                val instructorAvatar = instructorMap?.get("avatarUrl")?.toString() ?: ""
                val category = doc.getString("category") ?: "Batch #01"
                val rating = doc.getDouble("rating") ?: 4.9

                Batch(
                  id = doc.id,
                  title = doc.getString("title") ?: "Coaching Batch",
                  tagline = doc.getString("tagline") ?: "",
                  description = doc.getString("description") ?: "",
                  instructor = instructorName,
                  facultyDesignation = instructorDesignation,
                  facultyAvatarUrl = instructorAvatar,
                  category = category,
                  rating = rating,
                  lectureCount = (doc.getLong("lectureCount") ?: 0L).toInt(),
                  testCount = (doc.getLong("testCount") ?: 0L).toInt(),
                  progressPercentage = (doc.getLong("progressPercentage") ?: 0L).toInt(),
                  startDate = doc.getString("startDate") ?: "Instant Access",
                  bannerUrl = doc.getString("bannerUrl") ?: "",
                  thumbnailUrl = doc.getString("thumbnailUrl") ?: "",
                  isPublished = doc.getBoolean("isPublished") ?: true,
                  allowGuestAccess = doc.getBoolean("allowGuestAccess") ?: false,
                  isPrivateRosterOnly = doc.getBoolean("isPrivateRosterOnly") ?: false,
                  price = doc.getDouble("price") ?: 0.0,
                  originalPrice = doc.getDouble("originalPrice") ?: 0.0,
                  bannerColorHex = doc.getString("bannerColorHex") ?: "#0B57D0"
                )
              } catch (e: Exception) {
                null
              }
            }
            if (cloudBatches.isNotEmpty()) {
              _batches.value = cloudBatches
              Log.i("ElevateFirebase", "Successfully synced ${cloudBatches.size} batches from Firestore")
              cloudBatches.forEach { batch ->
                fetchCurriculumForBatch(batch.id)
              }
              currentUser.value?.uid?.let { uid ->
                if (uid.isNotEmpty() && uid != "guest") {
                  cloudBatches.forEach { batch ->
                    firestore.collection("batches").document(batch.id)
                      .collection("enrollments").document(uid).get()
                      .addOnSuccessListener { enrollDoc ->
                        if (enrollDoc != null && enrollDoc.exists() && enrollDoc.getString("status") == "active") {
                          _enrolledBatchIds.update { it + batch.id }
                        }
                      }
                  }
                }
              }
            }
          }
        }
    } catch (e: Exception) {
      Log.w("ElevateFirebase", "Failed to start batches sync: ${e.message}")
    }

    // Trigger user data sync if currently signed in
    currentUser.value?.uid?.let { uid ->
      syncUserData(uid)
    }
  }

  fun fetchCurriculumForBatch(batchId: String) {
    if (batchId.isEmpty()) return
    try {
      val listeners = batchSubListeners.getOrPut(batchId) { mutableListOf() }
      listeners.forEach { it.remove() }
      listeners.clear()

      // 1. Chapters
      val chapListener = firestore.collection("batches").document(batchId).collection("chapters")
        .addSnapshotListener { snap, err ->
          if (err != null || snap == null) return@addSnapshotListener
          val cloudChapters = snap.documents.mapNotNull { doc ->
            try {
              Chapter(
                id = doc.id,
                batchId = batchId,
                title = doc.getString("title") ?: "Chapter",
                description = doc.getString("description") ?: "",
                order = (doc.getLong("order") ?: 1L).toInt(),
                totalLectures = (doc.getLong("totalLectures") ?: 0L).toInt(),
                completedLectures = (doc.getLong("completedLectures") ?: 0L).toInt()
              )
            } catch (e: Exception) { null }
          }
          if (cloudChapters.isNotEmpty()) {
            _chapters.update { current ->
              val other = current.filter { it.batchId != batchId }
              other + cloudChapters
            }
            Log.i("ElevateFirebase", "Synced ${cloudChapters.size} chapters for $batchId")
          }
        }
      listeners.add(chapListener)

      // 2. Lectures
      val lecListener = firestore.collection("batches").document(batchId).collection("lectures")
        .addSnapshotListener { snap, err ->
          if (err != null || snap == null) return@addSnapshotListener
          val cloudLectures = snap.documents.mapNotNull { doc ->
            try {
              val encId = doc.getString("encryptedVideoId") ?: ""
              val rawThumb = doc.getString("thumbnailUrl") ?: ""
              val resolvedThumb = com.example.elevate.util.VideoSecurityUtil.getLectureThumbnailUrl(encId, rawThumb)

              Lecture(
                id = doc.id,
                batchId = batchId,
                chapterId = doc.getString("chapterId") ?: "",
                title = doc.getString("title") ?: "Lecture",
                description = doc.getString("description") ?: "",
                durationMinutes = (doc.getLong("durationMinutes") ?: 45L).toInt(),
                videoUrl = doc.getString("videoUrl") ?: "",
                encryptedVideoId = encId,
                videoSourceType = doc.getString("videoSourceType") ?: "youtube",
                isLive = doc.getBoolean("isLive") ?: false,
                thumbnailUrl = resolvedThumb,
                isFreePreview = doc.getBoolean("isFreePreview") ?: true
              )
            } catch (e: Exception) { null }
          }
          if (cloudLectures.isNotEmpty()) {
            _lectures.update { current ->
              val other = current.filter { it.batchId != batchId }
              other + cloudLectures
            }
            Log.i("ElevateFirebase", "Synced ${cloudLectures.size} lectures for $batchId")
          }
        }
      listeners.add(lecListener)

      // 3. Batch Tests (/batches/{batchId}/tests)
      val testListener = firestore.collection("batches").document(batchId).collection("tests")
        .addSnapshotListener { snap, err ->
          if (err != null || snap == null) return@addSnapshotListener
          val cloudBatchTests = snap.documents.mapNotNull { doc ->
            try {
              parseExamTestFromDocument(doc, batchId)
            } catch (e: Exception) {
              Log.w("ElevateFirebase", "Error parsing batch test ${doc.id}: ${e.message}")
              null
            }
          }
          if (cloudBatchTests.isNotEmpty()) {
            _tests.update { current ->
              val other = current.filter { it.batchId != batchId && !cloudBatchTests.any { c -> c.id == it.id } }
              other + cloudBatchTests
            }
            Log.i("ElevateFirebase", "Synced ${cloudBatchTests.size} tests for batch $batchId from Firestore")
          }
        }
      listeners.add(testListener)

    } catch (e: Exception) {
      Log.w("ElevateFirebase", "Failed to sync curriculum for $batchId: ${e.message}")
    }
  }
}
