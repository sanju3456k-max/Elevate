package com.example.elevate.data.model

import java.util.UUID

enum class HtmlViewMode(val label: String) {
  EDITOR("Code"),
  SPLIT("Split"),
  PREVIEW("Preview")
}

enum class HtmlViewportMode(val label: String, val subtitle: String) {
  SLIDE("16:9 Slide", "Lecture Presentation"),
  A4("A4 Document", "Printable Notes"),
  MOBILE("Mobile (9:16)", "Handheld Screen"),
  DESKTOP("Desktop", "Full Responsive")
}

data class HtmlNoteItem(
  val id: String = UUID.randomUUID().toString(),
  val title: String,
  val code: String,
  val viewportMode: HtmlViewportMode = HtmlViewportMode.SLIDE,
  val tags: List<String> = emptyList(),
  val createdAt: Long = System.currentTimeMillis(),
  val updatedAt: Long = System.currentTimeMillis()
)

data class HtmlProject(
  val id: String = UUID.randomUUID().toString(),
  val name: String,
  val description: String = "",
  val files: List<HtmlNoteItem> = emptyList(),
  val createdAt: Long = System.currentTimeMillis(),
  val updatedAt: Long = System.currentTimeMillis()
)

object SampleHtmlTemplates {

  val A4_ACADEMIC_DERIVATION = """<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Definite Integrals & Riemann Sums</title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.css">
    <style>
        body {
            font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
            background-color: #f8fafc;
            color: #0f172a;
            margin: 0;
            padding: 24px;
            line-height: 1.6;
        }
        .header {
            border-bottom: 2px solid #2563eb;
            padding-bottom: 12px;
            margin-bottom: 20px;
        }
        h1 {
            color: #1e3a8a;
            font-size: 24px;
            margin: 0 0 8px 0;
        }
        .badge {
            background-color: #dbeafe;
            color: #1d4ed8;
            font-size: 12px;
            font-weight: 600;
            padding: 4px 10px;
            border-radius: 9999px;
            display: inline-block;
        }
        .theorem-box {
            background-color: #eff6ff;
            border-left: 4px solid #3b82f6;
            padding: 16px;
            border-radius: 8px;
            margin: 16px 0;
        }
        .theorem-title {
            font-weight: 700;
            color: #1e40af;
            margin-bottom: 6px;
        }
        .math-display {
            background-color: #ffffff;
            border: 1px solid #e2e8f0;
            padding: 12px;
            border-radius: 6px;
            font-size: 16px;
            text-align: center;
            font-family: monospace;
            color: #1e3a8a;
            margin: 12px 0;
        }
        .trap-card {
            background-color: #fff1f2;
            border: 1px solid #fecdd3;
            border-left: 4px solid #f43f5e;
            padding: 12px 16px;
            border-radius: 6px;
            margin-top: 16px;
            color: #881337;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            margin-top: 14px;
        }
        th, td {
            border: 1px solid #cbd5e1;
            padding: 8px 12px;
            text-align: left;
        }
        th {
            background-color: #1e3a8a;
            color: white;
        }
        tr:nth-child(even) {
            background-color: #f1f5f9;
        }
    </style>
</head>
<body>
    <div class="header">
        <span class="badge">JEE ADVANCED 2026 DEEP DIVE</span>
        <h1>Definite Integrals as Riemann Limit</h1>
    </div>

    <div class="theorem-box">
        <div class="theorem-title">Fundamental Theorem: Limit of Sum</div>
        <p>If f(x) is continuous on [a, b], the limit of the Riemann sum is given by:</p>
        <div class="math-display">
            lim(n &rarr; &infin;) &sum; (1/n) &times; f(r/n) = &int;<sub>0</sub><sup>1</sup> f(x) dx
        </div>
    </div>

    <div class="trap-card">
        <strong>⚠️ Exam Trap:</strong> Always replace (r/n) with x and (1/n) with dx. Check lower and upper limits carefully as r ranges from 1 to n or 0 to n-1.
    </div>

    <table>
        <tr>
            <th>Discrete Sum Term</th>
            <th>Continuous Integral Equivalent</th>
        </tr>
        <tr>
            <td>&sum; (1/n)</td>
            <td>&int; dx</td>
        </tr>
        <tr>
            <td>(r / n)</td>
            <td>x</td>
        </tr>
        <tr>
            <td>lim (n &rarr; &infin;)</td>
            <td>Limits: 0 to 1</td>
        </tr>
    </table>
</body>
</html>""".trimIndent()

  val SLIDE_PRESENTATION = """<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Lecture Slide: Eigenvalues & Cayley-Hamilton</title>
    <style>
        body {
            background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 100%);
            color: #f8fafc;
            font-family: 'Segoe UI', system-ui, sans-serif;
            margin: 0;
            padding: 32px;
            box-sizing: border-box;
            height: 100vh;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
        }
        .slide-tag {
            background: rgba(99, 102, 241, 0.2);
            color: #818cf8;
            border: 1px solid rgba(99, 102, 241, 0.4);
            padding: 4px 14px;
            border-radius: 20px;
            font-size: 14px;
            font-weight: 600;
            width: fit-content;
        }
        h1 {
            font-size: 32px;
            margin: 12px 0;
            background: linear-gradient(to right, #ffffff, #93c5fd);
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
        }
        .content-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 20px;
            margin-top: 16px;
        }
        .card {
            background: rgba(30, 41, 59, 0.7);
            border: 1px solid rgba(148, 163, 184, 0.2);
            border-radius: 12px;
            padding: 20px;
            backdrop-filter: blur(10px);
        }
        .card-title {
            color: #38bdf8;
            font-weight: 700;
            font-size: 18px;
            margin-bottom: 10px;
        }
        .formula-box {
            background: #020617;
            border-radius: 8px;
            padding: 12px;
            text-align: center;
            font-family: monospace;
            font-size: 20px;
            color: #fbbf24;
            margin: 10px 0;
        }
        .footer {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-top: 1px solid rgba(148, 163, 184, 0.2);
            padding-top: 14px;
            font-size: 12px;
            color: #94a3b8;
        }
    </style>
</head>
<body>
    <div>
        <div class="slide-tag">SLIDE 04 / LINEAR ALGEBRA</div>
        <h1>Cayley-Hamilton Theorem & Inverse Shortcut</h1>
    </div>

    <div class="content-grid">
        <div class="card">
            <div class="card-title">Theorem Definition</div>
            <p>Every square matrix A satisfies its own characteristic equation:</p>
            <div class="formula-box">|A - &lambda;I| = 0 &rArr; p(A) = O</div>
            <p style="color: #94a3b8; font-size: 14px;">Allows rapid calculation of higher matrix powers A<sup>n</sup> without direct multiplication.</p>
        </div>
        <div class="card">
            <div class="card-title">Inverse Derivation Tip</div>
            <p>For a 2x2 matrix with trace T and determinant D:</p>
            <div class="formula-box">A<sup>2</sup> - T&middot;A + D&middot;I = O</div>
            <div class="formula-box">A<sup>-1</sup> = (T&middot;I - A) / D</div>
        </div>
    </div>

    <div class="footer">
        <span>Elevate JEE Mathematics &bull; Faculty Deep-Dive</span>
        <span>Interactive Slide Presentation</span>
    </div>
</body>
</html>""".trimIndent()

  val BLANK_CANVAS = """<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>New HTML Note</title>
    <style>
        body {
            font-family: system-ui, sans-serif;
            padding: 20px;
            background: #ffffff;
            color: #1e293b;
        }
        h1 { color: #2563eb; }
        .highlight { background: #fef08a; padding: 2px 6px; border-radius: 4px; }
    </style>
</head>
<body>
    <h1>My Study Notes</h1>
    <p>Type HTML and CSS here to build custom study slides or cheat sheets.</p>
    <p class="highlight">Edit code on the left and see instant preview!</p>
</body>
</html>""".trimIndent()
}

object SampleHtmlNotesData {
  val initialProjects = listOf(
    HtmlProject(
      id = "proj-jee-core",
      name = "JEE Advanced Core Mathematics",
      description = "Interactive derivations, proof slides, and A4 cheat sheets for 2026 aspirants.",
      files = listOf(
        HtmlNoteItem(
          id = "note-riemann-sum",
          title = "Definite Integrals & Riemann Limit",
          code = SampleHtmlTemplates.A4_ACADEMIC_DERIVATION,
          viewportMode = HtmlViewportMode.A4,
          tags = listOf("Calculus", "Definite Integrals", "A4 Doc")
        ),
        HtmlNoteItem(
          id = "note-cayley-hamilton",
          title = "Cayley-Hamilton Slide Deck",
          code = SampleHtmlTemplates.SLIDE_PRESENTATION,
          viewportMode = HtmlViewportMode.SLIDE,
          tags = listOf("Algebra", "Matrices", "16:9 Slides")
        )
      )
    ),
    HtmlProject(
      id = "proj-physics-formulae",
      name = "Physics & Coordinate Systems",
      description = "Coordinate Geometry, Vectors & Conic Sections reference cards.",
      files = listOf(
        HtmlNoteItem(
          id = "note-conics",
          title = "Conic Sections Standard Forms",
          code = SampleHtmlTemplates.BLANK_CANVAS,
          viewportMode = HtmlViewportMode.MOBILE,
          tags = listOf("Geometry", "Conics", "Quick Reference")
        )
      )
    )
  )
}
