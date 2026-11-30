package com.example.elevate.util

import android.content.Context
import android.content.Intent
import android.print.PrintAttributes
import android.print.PrintManager
import android.webkit.WebView
import android.webkit.WebViewClient
import com.example.elevate.data.model.ExamTest
import com.example.elevate.data.model.MathQuestion

object PrintUtil {

  /**
   * Triggers Android's native PrintManager spooler using an offscreen WebView.
   * This allows the candidate to print directly to any WiFi/Bluetooth printer or "Save as PDF".
   */
  fun printHtml(context: Context, htmlContent: String, jobName: String) {
    try {
      val webView = WebView(context)
      webView.webViewClient = object : WebViewClient() {
        override fun onPageFinished(view: WebView?, url: String?) {
          val printManager = context.getSystemService(Context.PRINT_SERVICE) as? PrintManager
          val printAdapter = webView.createPrintDocumentAdapter(jobName)
          val printAttributes = PrintAttributes.Builder()
            .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
            .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
            .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
            .build()
          printManager?.print(jobName, printAdapter, printAttributes)
        }
      }
      webView.loadDataWithBaseURL("file:///android_asset/", htmlContent, "text/html", "UTF-8", null)
    } catch (e: Exception) {
      e.printStackTrace()
    }
  }

  /**
   * Shares plain text representation via system share sheet.
   */
  fun shareText(context: Context, text: String, title: String) {
    val sendIntent = Intent().apply {
      action = Intent.ACTION_SEND
      putExtra(Intent.EXTRA_TEXT, text)
      putExtra(Intent.EXTRA_TITLE, title)
      type = "text/plain"
    }
    val shareIntent = Intent.createChooser(sendIntent, title)
    context.startActivity(shareIntent)
  }

  /**
   * Generates A4 printable HTML for Question Paper matching web app OmrQuestionPaper.tsx
   */
  fun generateQuestionPaperHtml(test: ExamTest, questions: List<MathQuestion>): String {
    val totalMarks = test.totalMarks.takeIf { it > 0 } ?: (questions.size * 4)
    val durationMins = test.durationMinutes.takeIf { it > 0 } ?: 60

    val questionsHtml = questions.mapIndexed { idx, q ->
      val formattedPrompt = MathTypographyUtil.formatMathText(q.promptText)
      val formattedLatex = if (q.mathLatex.isNotBlank()) {
        """<div class="math-latex">${MathTypographyUtil.formatMathText(q.mathLatex)}</div>"""
      } else ""

      val optionsHtml = q.options.mapIndexed { optIdx, opt ->
        val letter = listOf("A", "B", "C", "D").getOrElse(optIdx) { "A" }
        """<div class="option-item"><strong>($letter)</strong> ${MathTypographyUtil.formatMathText(opt)}</div>"""
      }.joinToString("\n")

      """
      <div class="question-card">
        <div class="q-header">
          <span class="q-num">Q${idx + 1}</span>
          <span class="q-sec">${q.section.ifBlank { "SECTION A" }}</span>
          <span class="q-marks">+4 / -1</span>
        </div>
        <div class="q-text">$formattedPrompt</div>
        $formattedLatex
        <div class="options-grid">
          $optionsHtml
        </div>
      </div>
      """.trimIndent()
    }.joinToString("\n")

    return """
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>${test.title} - Question Paper</title>
        <style>
          @page { size: A4; margin: 12mm 15mm; }
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; margin: 0; padding: 0; font-size: 12px; line-height: 1.45; }
          .header-box { text-align: center; border-bottom: 2.5px solid #0284c7; padding-bottom: 8px; margin-bottom: 12px; }
          .inst-title { font-size: 18px; font-weight: 900; letter-spacing: 0.5px; color: #0284c7; margin: 0; text-transform: uppercase; }
          .test-title { font-size: 14px; font-weight: 700; color: #0f172a; margin: 4px 0; }
          .meta-strip { display: flex; justify-content: space-between; background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 6px; padding: 6px 12px; font-size: 11px; font-weight: 700; margin-bottom: 14px; }
          .instructions-box { background: #fefce8; border: 1px solid #fef08a; border-radius: 6px; padding: 6px 10px; font-size: 10px; color: #854d0e; margin-bottom: 14px; }
          .questions-container { display: flex; flex-direction: column; gap: 12px; }
          .question-card { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #ffffff; page-break-inside: avoid; }
          .q-header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px dashed #cbd5e1; padding-bottom: 4px; margin-bottom: 6px; }
          .q-num { font-weight: 800; color: #0284c7; font-size: 12px; }
          .q-sec { font-size: 10px; font-weight: 700; color: #64748b; }
          .q-marks { font-size: 10px; font-weight: 800; color: #059669; }
          .q-text { font-size: 12px; margin-bottom: 6px; color: #1e293b; }
          .math-latex { background: #f8fafc; border-left: 3px solid #0284c7; padding: 4px 8px; font-family: monospace; font-size: 11px; color: #0369a1; margin-bottom: 6px; }
          .options-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
          .option-item { border: 1px solid #e2e8f0; border-radius: 6px; padding: 5px 8px; font-size: 11px; background: #fafafa; }
          .option-item strong { color: #0284c7; margin-right: 4px; }
        </style>
      </head>
      <body>
        <div class="header-box">
          <div class="inst-title">ELEVATE ACADEMY</div>
          <div class="test-title">${test.title}</div>
        </div>
        <div class="meta-strip">
          <span>Total Marks: $totalMarks</span>
          <span>Time: $durationMins Mins</span>
          <span>Questions: ${questions.size}</span>
        </div>
        <div class="instructions-box">
          <strong>GENERAL INSTRUCTIONS:</strong> Each question carries +4 marks for correct and -1 for wrong response. Record all responses on the official OMR Bubble Sheet by darkening the corresponding circular bubble.
        </div>
        <div class="questions-container">
          $questionsHtml
        </div>
      </body>
      </html>
    """.trimIndent()
  }

  /**
   * Generates A4 printable HTML for Authentic OMR Bubble Sheet matching OmrSheetGenerator.tsx
   */
  fun generateOmrSheetHtml(test: ExamTest, totalQuestions: Int): String {
    val qCount = totalQuestions.coerceAtLeast(1)
    val halfCount = (qCount + 1) / 2

    fun renderColumn(start: Int, end: Int): String {
      val rows = StringBuilder()
      for (q in start..end) {
        rows.append("""
          <div class="omr-row">
            <span class="omr-qnum">${q.toString().padStart(2, '0')}</span>
            <div class="bubbles">
              <span class="bubble">A</span>
              <span class="bubble">B</span>
              <span class="bubble">C</span>
              <span class="bubble">D</span>
            </div>
          </div>
        """.trimIndent())
      }
      return rows.toString()
    }

    val col1Html = renderColumn(1, halfCount)
    val col2Html = if (qCount > 1) renderColumn(halfCount + 1, qCount) else ""

    return """
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>${test.title} - OMR Sheet</title>
        <style>
          @page { size: A4; margin: 8mm; }
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #000; margin: 0; padding: 0; position: relative; }
          .corner-square { width: 18px; height: 18px; background: #000; position: absolute; }
          .tl { top: 0; left: 0; }
          .tr { top: 0; right: 0; }
          .bl { bottom: 0; left: 0; }
          .br { bottom: 0; right: 0; }
          
          .sheet-content { padding: 12px 28px; }
          .sheet-header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 6px; margin-bottom: 10px; }
          .title-inst { font-size: 16px; font-weight: 900; letter-spacing: 1px; }
          .title-sub { font-size: 12px; font-weight: 700; margin-top: 2px; }
          
          .candidate-grid { display: grid; grid-template-columns: 2fr 1fr 1fr; gap: 8px; border: 1.5px solid #000; padding: 6px 10px; margin-bottom: 12px; font-size: 10px; }
          .field-label { font-weight: 800; font-size: 9px; text-transform: uppercase; margin-bottom: 2px; }
          .field-line { border-bottom: 1px solid #666; height: 16px; }

          .instruction-banner { background: #f5f5f5; border: 1px solid #ccc; padding: 4px 8px; font-size: 9px; font-weight: bold; margin-bottom: 12px; text-align: center; }
          
          .bubble-grid-container { display: flex; justify-content: space-around; gap: 24px; border: 1.5px solid #000; padding: 12px; border-radius: 4px; }
          .omr-col { display: flex; flex-direction: column; gap: 6px; flex: 1; }
          .omr-row { display: flex; align-items: center; justify-content: space-between; padding: 2px 4px; border-bottom: 1px dotted #ccc; }
          .omr-qnum { font-weight: 800; font-size: 10px; width: 22px; }
          .bubbles { display: flex; gap: 8px; }
          .bubble { width: 18px; height: 18px; border: 1.5px solid #000; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 9px; font-weight: 800; }
          
          .sheet-footer { margin-top: 14px; text-align: center; font-size: 9px; color: #444; border-top: 1px solid #aaa; padding-top: 6px; }
          .barcode-mock { letter-spacing: 3px; font-family: monospace; font-size: 14px; font-weight: bold; margin-top: 2px; }
        </style>
      </head>
      <body>
        <div class="corner-square tl"></div>
        <div class="corner-square tr"></div>
        <div class="corner-square bl"></div>
        <div class="corner-square br"></div>
        
        <div class="sheet-content">
          <div class="sheet-header">
            <div class="title-inst">ELEVATE ACADEMY • OFFICIAL OMR ANSWER SHEET</div>
            <div class="title-sub">${test.title} • TOTAL QUESTIONS: $qCount</div>
          </div>
          
          <div class="candidate-grid">
            <div>
              <div class="field-label">Candidate Name</div>
              <div class="field-line"></div>
            </div>
            <div>
              <div class="field-label">Roll Number</div>
              <div class="field-line"></div>
            </div>
            <div>
              <div class="field-label">Invigilator Sign</div>
              <div class="field-line"></div>
            </div>
          </div>
          
          <div class="instruction-banner">
            USE BLUE OR BLACK BALLPOINT PEN ONLY • DARKEN CIRCLE COMPLETELY • NO STRAY MARKS
          </div>
          
          <div class="bubble-grid-container">
            <div class="omr-col">
              $col1Html
            </div>
            ${if (col2Html.isNotBlank()) """<div class="omr-col">$col2Html</div>""" else ""}
          </div>
          
          <div class="sheet-footer">
            <span>ELEVATE OPTICAL SCANNER COMPATIBLE SHEET • DO NOT FOLD OR CRUMPLE</span>
            <div class="barcode-mock">||| | |||| | ||| || |||| | ||| | ||</div>
          </div>
        </div>
      </body>
      </html>
    """.trimIndent()
  }
}
