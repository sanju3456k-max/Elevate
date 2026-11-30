package com.example.elevate.data.model

import kotlinx.serialization.Serializable

@Serializable
enum class NoteTag(val label: String, val colorHex: String) {
  FORMULA("Formula", "#0284c7"),
  TRICK("Short Trick", "#ea580c"),
  MISTAKE("Common Mistake", "#dc2626"),
  TABLE("Formula Table", "#0d9488"),
  GENERAL("Concept Summary", "#64748b")
}

@Serializable
data class RevisionNote(
  val id: String,
  val title: String,
  val topic: String,
  val tag: NoteTag,
  val mathLatex: String,
  val explanation: String,
  val keyShortcuts: List<String> = emptyList(),
  val isBookmarked: Boolean = false,
  val attachedTestId: String? = null,
  val attachedLectureId: String? = null,
  val createdDate: String = "Nov 15, 2026"
)

@Serializable
data class DocumentNote(
  val id: String,
  val title: String,
  val category: String,
  val readingTimeMinutes: Int,
  val summary: String,
  val keyEquations: List<String> = emptyList(),
  val htmlContent: String = ""
)

@Serializable
data class NotesResource(
  val id: String,
  val title: String,
  val type: String, // "PDF", "PNG", "DOC"
  val size: String,
  val pages: Int = 1,
  val downloadUrl: String = ""
)

object SampleNotesData {
  val defaultRevisionNotes: List<RevisionNote> = listOf(
    RevisionNote(
      id = "note-01",
      title = "King's Symmetry Property for Definite Integrals",
      topic = "Calculus & Integrals",
      tag = NoteTag.FORMULA,
      mathLatex = "\\int_{a}^{b} f(x) \\, dx = \\int_{a}^{b} f(a + b - x) \\, dx",
      explanation = "Used to eliminate complicated sinusoidal/rational integrands by adding I + I = 2I.",
      keyShortcuts = listOf(
        "If f(x) + f(a + b - x) = C (constant), then I = C * (b - a) / 2.",
        "Crucial for integrals with sin^n(x) / (sin^n(x) + cos^n(x)) from 0 to pi/2."
      ),
      isBookmarked = true,
      attachedTestId = "test-jee-adv-01",
      attachedLectureId = "lec-03"
    ),
    RevisionNote(
      id = "note-02",
      title = "Parabola Director Circle Degeneration",
      topic = "Coordinate Geometry",
      tag = NoteTag.TRICK,
      mathLatex = "x + a = 0 \\quad (\\text{Directrix line})",
      explanation = "Locus of point of intersection of two perpendicular tangents to y^2 = 4ax is always the directrix.",
      keyShortcuts = listOf(
        "Product of slopes of perpendicular tangents m1 * m2 = -1.",
        "No actual circle exists; director circle degenerates into a straight line."
      ),
      isBookmarked = true,
      attachedTestId = "test-conics-01",
      attachedLectureId = "lec-dpp-01"
    ),
    RevisionNote(
      id = "note-03",
      title = "Shortest Distance Between Skew Lines",
      topic = "Vectors & 3D",
      tag = NoteTag.FORMULA,
      mathLatex = "d = \\left| \\frac{(\\vec{a}_2 - \\vec{a}_1) \\cdot (\\vec{b}_1 \\times \\vec{b}_2)}{|\\vec{b}_1 \\times \\vec{b}_2|} \\right|",
      explanation = "Shortest distance along common perpendicular. If numerator is zero, lines are coplanar and intersect.",
      keyShortcuts = listOf(
        "Scalar triple product [a2 - a1, b1, b2] = 0 <=> lines intersect.",
        "If b1 and b2 are parallel, use parallel lines distance formula."
      ),
      isBookmarked = false,
      attachedTestId = "test-jee-adv-01"
    ),
    RevisionNote(
      id = "note-04",
      title = "Warning: Sign Error in Integration by Parts",
      topic = "Calculus & Integrals",
      tag = NoteTag.MISTAKE,
      mathLatex = "\\int u \\, dv = uv - \\int v \\, du \\quad (\\text{Watch the minus!})",
      explanation = "Common negative sign slip when differentiating trigonometric or exponential terms inside the integral.",
      keyShortcuts = listOf(
        "Always use ILATE precedence: Inverse, Log, Algebraic, Trig, Exponential.",
        "Double check negative signs when integrating cos(x) vs sin(x)."
      ),
      isBookmarked = false
    ),
    RevisionNote(
      id = "note-05",
      title = "Eigenvalues & Adjoint Determinant Rule",
      topic = "Algebra & Matrices",
      tag = NoteTag.FORMULA,
      mathLatex = "\\det(\\operatorname{adj}(A)) = (\\det A)^{n - 1}",
      explanation = "For an n x n matrix with eigenvalues lambda_1, lambda_2, ..., lambda_n, det(A) is their product.",
      keyShortcuts = listOf(
        "For 3x3 matrix: det(adj(A)) = |A|^2.",
        "det(adj(adj(A))) = |A|^{(n-1)^2} = |A|^4 for n = 3."
      ),
      isBookmarked = true,
      attachedTestId = "test-jee-adv-01"
    ),
    RevisionNote(
      id = "note-06",
      title = "Standard Limits Series Expansion Table",
      topic = "Calculus & Integrals",
      tag = NoteTag.TABLE,
      mathLatex = "\\lim_{x \\to 0} \\frac{\\tan x - \\sin x}{x^3} = \\frac{1}{2}",
      explanation = "Derived by Taylor expansion: tan(x) = x + x^3/3 + ... and sin(x) = x - x^3/6 + ...",
      keyShortcuts = listOf(
        "tan(x) - x ~ x^3/3",
        "x - sin(x) ~ x^3/6",
        "tan(x) - sin(x) ~ x^3/2"
      ),
      isBookmarked = false
    )
  )

  val defaultDocumentNotes: List<DocumentNote> = listOf(
    DocumentNote(
      id = "doc-01",
      title = "Module 1: Set Cardinality & Countability Deep Dive",
      category = "Discrete Math & Sets",
      readingTimeMinutes = 12,
      summary = "Rigorous treatment of finite vs countably infinite sets, Cantor's diagonal argument, and power set cardinality theorem.",
      keyEquations = listOf(
        "|A| < |\\mathcal{P}(A)| \\quad (\\text{Cantor's Theorem})",
        "|\\mathbb{Q}| = |\\mathbb{N}| = \\aleph_0, \\quad |\\mathbb{R}| = 2^{\\aleph_0} = \\mathfrak{c}"
      )
    ),
    DocumentNote(
      id = "doc-02",
      title = "Module 2: Complete Matrices & Linear Systems Guide",
      category = "Algebra & Matrices",
      readingTimeMinutes = 18,
      summary = "Cramer's Rule, Cayley-Hamilton Theorem, characteristic polynomials, rank of matrix, and orthogonal diagonalization.",
      keyEquations = listOf(
        "A \\cdot \\operatorname{adj}(A) = |A| \\, I_n",
        "P_A(\\lambda) = \\det(A - \\lambda I) = 0"
      )
    ),
    DocumentNote(
      id = "doc-03",
      title = "Module 3: Conic Sections & Director Circles Compendium",
      category = "Coordinate Geometry",
      readingTimeMinutes = 15,
      summary = "Parametric forms, pole and polar lines, chord with given middle point T = S1, and reflective properties of conics.",
      keyEquations = listOf(
        "T = S_1 \\implies xx_1/a^2 + yy_1/b^2 = x_1^2/a^2 + y_1^2/b^2",
        "x^2 + y^2 = a^2 + b^2 \\quad (\\text{Ellipse Director Circle})"
      )
    )
  )

  val defaultResources: List<NotesResource> = listOf(
    NotesResource(
      id = "res-01",
      title = "Handwritten DPP & Formula Chart.pdf",
      type = "PDF",
      size = "1.4 MB",
      pages = 5
    ),
    NotesResource(
      id = "res-02",
      title = "High-Res Conic Sections & Geometry Summary.png",
      type = "PNG",
      size = "850 KB",
      pages = 1
    ),
    NotesResource(
      id = "res-03",
      title = "JEE Advanced Rapid Calculus Formula Booklet.pdf",
      type = "PDF",
      size = "2.8 MB",
      pages = 14
    )
  )
}
