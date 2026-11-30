package com.example.elevate.util

object MathTypographyUtil {
  fun formatMathText(raw: String?): String {
    if (raw.isNullOrBlank()) return ""
    var text = raw.trim()

    // Replace common LaTeX symbols with Unicode mathematical representations
    text = text
      .replace("\\alpha", "α")
      .replace("\\beta", "β")
      .replace("\\gamma", "γ")
      .replace("\\delta", "δ")
      .replace("\\theta", "θ")
      .replace("\\lambda", "λ")
      .replace("\\mu", "μ")
      .replace("\\sigma", "σ")
      .replace("\\omega", "ω")
      .replace("\\pi", "π")
      .replace("\\infty", "∞")
      .replace("\\pm", "±")
      .replace("\\times", "×")
      .replace("\\div", "÷")
      .replace("\\cdot", "·")
      .replace("\\neq", "≠")
      .replace("\\ne", "≠")
      .replace("\\leq", "≤")
      .replace("\\le", "≤")
      .replace("\\geq", "≥")
      .replace("\\ge", "≥")
      .replace("\\approx", "≈")
      .replace("\\equiv", "≡")
      .replace("\\in", "∈")
      .replace("\\notin", "∉")
      .replace("\\subset", "⊂")
      .replace("\\cap", "∩")
      .replace("\\cup", "∪")
      .replace("\\forall", "∀")
      .replace("\\exists", "∃")
      .replace("\\nabla", "∇")
      .replace("\\int", "∫")
      .replace("\\sum", "∑")
      .replace("\\prod", "∏")
      .replace("\\sqrt", "√")
      .replace("\\circ", "°")
      .replace("\\degree", "°")
      .replace("\\lim", "lim")
      .replace("\\sin", "sin")
      .replace("\\cos", "cos")
      .replace("\\tan", "tan")
      .replace("\\cot", "cot")
      .replace("\\sec", "sec")
      .replace("\\csc", "csc")
      .replace("\\log", "log")
      .replace("\\ln", "ln")
      .replace("\\to", "→")
      .replace("\\rightarrow", "→")
      .replace("\\Rightarrow", "⇒")
      .replace("\\Longleftrightarrow", "⇔")
      .replace("\\mathbf", "")
      .replace("\\boldsymbol", "")
      .replace("\\text", "")
      .replace("\\mathrm", "")

    // Handle \frac{a}{b} -> (a / b)
    val fracRegex = Regex("""\\frac\{([^}]+)\}\{([^}]+)\}""")
    text = fracRegex.replace(text) { m ->
      "(${m.groupValues[1]} / ${m.groupValues[2]})"
    }

    // Handle superscripts
    text = text
      .replace("^2", "²")
      .replace("^3", "³")
      .replace("^0", "⁰")
      .replace("^1", "¹")
      .replace("^4", "⁴")
      .replace("^5", "⁵")
      .replace("^6", "⁶")
      .replace("^7", "⁷")
      .replace("^8", "⁸")
      .replace("^9", "⁹")
      .replace("^n", "ⁿ")
      .replace("^x", "ˣ")
      .replace("^+", "⁺")
      .replace("^-", "⁻")

    // Handle subscripts
    text = text
      .replace("_0", "₀")
      .replace("_1", "₁")
      .replace("_2", "₂")
      .replace("_3", "₃")
      .replace("_4", "₄")
      .replace("_5", "₅")
      .replace("_6", "₆")
      .replace("_7", "₇")
      .replace("_8", "₈")
      .replace("_9", "₉")
      .replace("_n", "ₙ")
      .replace("_x", "ₓ")
      .replace("_y", "ᵧ")
      .replace("_z", "₂")

    // Strip curly braces remaining from LaTeX formatting
    text = text.replace("{", "").replace("}", "")

    // Strip $ markers
    text = text.replace("$", "")
    return text.trim()
  }
}
