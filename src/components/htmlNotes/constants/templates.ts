// Built-in starter sample: Vedic Mathematics — Speed Calculation & Mental Tricks (Minimal Modern Responsive + Chart UI)
export const TEMPLATE_MATRICES = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Vedic Maths: Speed Calculation & Mental Tricks</title>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;500&family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.css">
    <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.js"></script>
    <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/contrib/auto-render.min.js" onload="renderMathInElement(document.body);"></script>

    <style>
        :root {
            --ink: #0f172a;
            --ink-muted: #475569;
            --ink-soft: #64748b;
            --primary: #2563eb;
            --primary-soft: #eff6ff;
            --primary-border: #bfdbfe;
            --emerald: #059669;
            --emerald-soft: #ecfdf5;
            --emerald-border: #a7f3d0;
            --amber: #d97706;
            --amber-soft: #fffbeb;
            --surface: #ffffff;
            --surface-alt: #f8fafc;
            --border: #e2e8f0;
        }

        @page {
            size: A4 portrait;
            margin: 10mm;
        }

        *, *::before, *::after {
            box-sizing: border-box;
        }

        body {
            font-family: 'Inter', system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
            background: #f8fafc;
            color: var(--ink);
            line-height: 1.5;
            margin: 0 auto;
            padding: 0.75rem;
            width: 100%;
            max-width: 68rem;
            -webkit-font-smoothing: antialiased;
        }

        @media (min-width: 768px) {
            body { padding: 1.25rem; }
        }

        @media (min-width: 1024px) {
            body { padding: 1.75rem; }
        }

        /* Responsive Bento Grid (Mobile 1-col -> Tablet/Desktop/A4 2-col) */
        .notes-layout {
            display: grid;
            grid-template-columns: minmax(0, 1fr);
            gap: 0.9rem;
            width: 100%;
        }

        @media (min-width: 640px) {
            .notes-layout {
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 1rem;
            }
            .full-width {
                grid-column: span 2;
            }
        }

        @container (max-width: 600px) {
            .notes-layout {
                grid-template-columns: minmax(0, 1fr) !important;
                gap: 0.85rem !important;
            }
            .full-width {
                grid-column: span 1 !important;
            }
            .split-diagram-grid {
                grid-template-columns: minmax(0, 1fr) !important;
            }
            .kpi-strip {
                grid-template-columns: minmax(0, 1fr) !important;
            }
        }

        @container (min-width: 601px) {
            .notes-layout {
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 1rem;
            }
            .full-width {
                grid-column: span 2;
            }
        }

        /* Clean Minimal Header */
        .hero-header {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 12px;
            padding: 1rem 1.15rem;
            display: flex;
            flex-direction: column;
            gap: 0.65rem;
            break-inside: avoid;
        }

        .hero-badges {
            display: flex;
            flex-wrap: wrap;
            gap: 0.4rem;
        }

        .pill {
            display: inline-flex;
            align-items: center;
            font-size: 0.72rem;
            font-weight: 600;
            padding: 0.18rem 0.55rem;
            border-radius: 999px;
            border: 1px solid var(--border);
            background: var(--surface-alt);
            color: var(--ink-muted);
            letter-spacing: 0.01em;
        }

        .pill-blue {
            background: var(--primary-soft);
            border-color: var(--primary-border);
            color: #1d4ed8;
        }

        .pill-emerald {
            background: var(--emerald-soft);
            border-color: var(--emerald-border);
            color: #047857;
        }

        h1 {
            margin: 0;
            font-size: clamp(1.25rem, 2.6vw, 1.7rem);
            font-weight: 800;
            letter-spacing: -0.025em;
            color: var(--ink);
            line-height: 1.22;
        }

        .hero-sub {
            margin: 0;
            font-size: 0.88rem;
            color: var(--ink-muted);
        }

        /* Minimal Metric Strip */
        .kpi-strip {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 0.65rem;
        }

        @media (max-width: 560px) {
            .kpi-strip {
                grid-template-columns: minmax(0, 1fr);
            }
        }

        .kpi-card {
            background: var(--surface-alt);
            border: 1px solid var(--border);
            border-radius: 10px;
            padding: 0.6rem 0.75rem;
            display: flex;
            flex-direction: column;
            gap: 0.15rem;
        }

        .kpi-label {
            font-size: 0.72rem;
            font-weight: 600;
            color: var(--ink-soft);
            text-transform: uppercase;
            letter-spacing: 0.04em;
        }

        .kpi-value {
            font-size: 1.15rem;
            font-weight: 800;
            color: var(--ink);
            letter-spacing: -0.02em;
        }

        .kpi-note {
            font-size: 0.75rem;
            color: var(--ink-muted);
        }

        /* Clean Minimal Content Cards */
        .section-card,
        .chart-card {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 12px;
            padding: 0.9rem 1rem;
            display: flex;
            flex-direction: column;
            gap: 0.6rem;
            min-width: 0;
            break-inside: avoid;
            page-break-inside: avoid;
        }

        .section-card.allow-split {
            break-inside: auto;
            page-break-inside: auto;
        }

        .card-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 0.5rem;
            border-bottom: 1px solid var(--border);
            padding-bottom: 0.45rem;
            break-after: avoid;
        }

        .card-head h2 {
            margin: 0;
            font-size: 0.98rem;
            font-weight: 700;
            color: var(--ink);
            border: none;
            padding: 0;
        }

        .sutra-tag {
            font-size: 0.7rem;
            font-weight: 600;
            color: var(--primary);
            background: var(--primary-soft);
            padding: 0.14rem 0.5rem;
            border-radius: 999px;
            white-space: nowrap;
        }

        .formula-pill {
            background: var(--surface-alt);
            border: 1px solid var(--border);
            border-left: 3px solid var(--primary);
            border-radius: 8px;
            padding: 0.5rem 0.75rem;
            font-size: 0.9rem;
            overflow-x: auto;
        }

        .step-list {
            display: flex;
            flex-direction: column;
            gap: 0.4rem;
            margin: 0;
            padding: 0;
            list-style: none;
        }

        .step-list li {
            background: var(--surface-alt);
            border: 1px solid var(--border);
            border-radius: 8px;
            padding: 0.45rem 0.65rem;
            font-size: 0.84rem;
            line-height: 1.45;
            color: var(--ink);
        }

        .example-row {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
            gap: 0.5rem;
        }

        .example-chip {
            background: var(--surface-alt);
            border: 1px solid var(--border);
            border-radius: 8px;
            padding: 0.45rem 0.6rem;
            font-size: 0.82rem;
        }

        .example-chip strong {
            color: var(--primary);
            display: block;
            margin-bottom: 0.15rem;
        }

        /* Chart & Diagram Containers */
        .chart-box {
            width: 100%;
            background: var(--surface-alt);
            border: 1px solid var(--border);
            border-radius: 10px;
            padding: 0.65rem;
            overflow: hidden;
        }

        .chart-box svg {
            width: 100%;
            height: auto;
            display: block;
        }

        .chart-legend {
            display: flex;
            flex-wrap: wrap;
            gap: 0.85rem;
            font-size: 0.76rem;
            color: var(--ink-muted);
            align-items: center;
        }

        .legend-dot {
            display: inline-block;
            width: 9px;
            height: 9px;
            border-radius: 999px;
            margin-right: 0.35rem;
        }

        .split-diagram-grid {
            display: grid;
            grid-template-columns: minmax(0, 1.05fr) minmax(0, 1.15fr);
            gap: 0.85rem;
            align-items: center;
        }

        @media (max-width: 639px) {
            .split-diagram-grid {
                grid-template-columns: minmax(0, 1fr);
            }
        }

        /* Responsive Table */
        .table-wrapper {
            width: 100%;
            max-width: 100%;
            overflow-x: auto;
            -webkit-overflow-scrolling: touch;
            border: 1px solid var(--border);
            border-radius: 10px;
        }

        table.classified-table {
            width: 100%;
            border-collapse: collapse;
            text-align: left;
            background: var(--surface);
            font-size: 0.83rem;
        }

        thead {
            display: table-header-group;
        }

        tr {
            break-inside: avoid;
            page-break-inside: avoid;
        }

        table.classified-table th {
            background: #0f172a;
            color: #ffffff;
            padding: 0.5rem 0.65rem;
            font-weight: 600;
            font-size: 0.78rem;
            letter-spacing: 0.01em;
            white-space: nowrap;
        }

        table.classified-table td {
            padding: 0.48rem 0.65rem;
            border-top: 1px solid var(--border);
            vertical-align: top;
            color: var(--ink);
            line-height: 1.4;
        }

        table.classified-table tbody tr:nth-child(even) td {
            background: var(--surface-alt);
        }

        .tip-banner {
            background: var(--emerald-soft);
            border: 1px solid var(--emerald-border);
            border-left: 3.5px solid var(--emerald);
            border-radius: 8px;
            padding: 0.5rem 0.75rem;
            font-size: 0.83rem;
            color: #065f46;
        }

        @media print {
            body {
                background: #ffffff !important;
                padding: 0 !important;
                max-width: 100% !important;
                font-size: 9.2pt;
                -webkit-print-color-adjust: exact;
                print-color-adjust: exact;
            }
            .notes-layout {
                display: grid !important;
                grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
                gap: 0.7rem !important;
            }
            .full-width {
                grid-column: span 2 !important;
            }
            .section-card, .chart-card, .hero-header {
                border-color: #cbd5e1 !important;
                padding: 0.65rem 0.75rem !important;
            }
            .table-wrapper {
                overflow: visible !important;
            }
        }
    </style>
</head>
<body>

    <div class="notes-layout">

        <!-- HERO HEADER + KPI METRICS -->
        <header class="hero-header full-width">
            <div class="hero-badges">
                <span class="pill pill-blue">Vedic Mathematics</span>
                <span class="pill pill-emerald">Mental Speed Toolkit</span>
                <span class="pill">Mobile · Tablet · A4 Print Ready</span>
            </div>
            <h1 data-note-id="head_vedic_title">Vedic Maths: Speed Calculation &amp; Mental Tricks</h1>
            <p class="hero-sub">High-speed arithmetic patterns built on minimal algebraic identities, visual step diagrams, and instant digit-root verification.</p>

            <div class="kpi-strip">
                <div class="kpi-card">
                    <span class="kpi-label">Speed Gain</span>
                    <span class="kpi-value" style="color: var(--primary);">3x – 6x Faster</span>
                    <span class="kpi-note">Fewer intermediate carry steps</span>
                </div>
                <div class="kpi-card">
                    <span class="kpi-label">Core Sutras</span>
                    <span class="kpi-value">4 Essential</span>
                    <span class="kpi-note">Squares, Base, Crosswise, Mod-9</span>
                </div>
                <div class="kpi-card">
                    <span class="kpi-label">Error Check</span>
                    <span class="kpi-value" style="color: var(--emerald);">100% Exact</span>
                    <span class="kpi-note">2-second Beejank verification</span>
                </div>
            </div>
        </header>

        <!-- CHART 1: SPEED COMPARISON BAR CHART -->
        <section class="chart-card full-width">
            <div class="card-head">
                <h2 data-note-id="head_chart_speed">1. Mental Step Benchmark: Traditional vs. Vedic Sutra</h2>
                <div class="chart-legend">
                    <span><i class="legend-dot" style="background:#cbd5e1;"></i>Traditional Steps</span>
                    <span><i class="legend-dot" style="background:#2563eb;"></i>Vedic Steps</span>
                </div>
            </div>
            <div class="chart-box">
                <svg viewBox="0 0 640 178" role="img" aria-label="Comparison chart of calculation steps: Traditional vs Vedic Maths">
                    <!-- Subtle vertical gridlines -->
                    <line x1="150" y1="14" x2="150" y2="150" stroke="#e2e8f0" stroke-width="1" />
                    <line x1="265" y1="14" x2="265" y2="150" stroke="#e2e8f0" stroke-dasharray="3 3" stroke-width="1" />
                    <line x1="380" y1="14" x2="380" y2="150" stroke="#e2e8f0" stroke-dasharray="3 3" stroke-width="1" />
                    <line x1="495" y1="14" x2="495" y2="150" stroke="#e2e8f0" stroke-dasharray="3 3" stroke-width="1" />
                    <line x1="610" y1="14" x2="610" y2="150" stroke="#e2e8f0" stroke-dasharray="3 3" stroke-width="1" />

                    <!-- Axis labels -->
                    <text x="150" y="168" font-size="10" fill="#64748b" text-anchor="middle" font-family="Inter, sans-serif">0</text>
                    <text x="265" y="168" font-size="10" fill="#64748b" text-anchor="middle" font-family="Inter, sans-serif">4 steps</text>
                    <text x="380" y="168" font-size="10" fill="#64748b" text-anchor="middle" font-family="Inter, sans-serif">8 steps</text>
                    <text x="495" y="168" font-size="10" fill="#64748b" text-anchor="middle" font-family="Inter, sans-serif">12 steps</text>
                    <text x="610" y="168" font-size="10" fill="#64748b" text-anchor="middle" font-family="Inter, sans-serif">16 steps</text>

                    <!-- Row 1: 85^2 (7 vs 2) -->
                    <text x="12" y="34" font-size="12" font-weight="600" fill="#0f172a" font-family="Inter, sans-serif">Square: 85²</text>
                    <rect x="150" y="19" width="201" height="10" rx="5" fill="#cbd5e1" />
                    <rect x="150" y="32" width="58" height="10" rx="5" fill="#2563eb" />
                    <text x="358" y="28" font-size="10.5" fill="#64748b" font-family="Inter, sans-serif">7</text>
                    <text x="215" y="41" font-size="10.5" font-weight="700" fill="#2563eb" font-family="Inter, sans-serif">2 steps</text>

                    <!-- Row 2: 97 x 94 (12 vs 2) -->
                    <text x="12" y="68" font-size="12" font-weight="600" fill="#0f172a" font-family="Inter, sans-serif">Base: 97 × 94</text>
                    <rect x="150" y="53" width="345" height="10" rx="5" fill="#cbd5e1" />
                    <rect x="150" y="66" width="58" height="10" rx="5" fill="#2563eb" />
                    <text x="502" y="62" font-size="10.5" fill="#64748b" font-family="Inter, sans-serif">12</text>
                    <text x="215" y="75" font-size="10.5" font-weight="700" fill="#2563eb" font-family="Inter, sans-serif">2 steps</text>

                    <!-- Row 3: 43 x 21 (9 vs 3) -->
                    <text x="12" y="102" font-size="12" font-weight="600" fill="#0f172a" font-family="Inter, sans-serif">Cross: 43 × 21</text>
                    <rect x="150" y="87" width="259" height="10" rx="5" fill="#cbd5e1" />
                    <rect x="150" y="100" width="86" height="10" rx="5" fill="#2563eb" />
                    <text x="416" y="96" font-size="10.5" fill="#64748b" font-family="Inter, sans-serif">9</text>
                    <text x="243" y="109" font-size="10.5" font-weight="700" fill="#2563eb" font-family="Inter, sans-serif">3 steps</text>

                    <!-- Row 4: 104 x 107 (14 vs 2) -->
                    <text x="12" y="136" font-size="12" font-weight="600" fill="#0f172a" font-family="Inter, sans-serif">Above: 104 × 107</text>
                    <rect x="150" y="121" width="402" height="10" rx="5" fill="#cbd5e1" />
                    <rect x="150" y="134" width="58" height="10" rx="5" fill="#059669" />
                    <text x="559" y="130" font-size="10.5" fill="#64748b" font-family="Inter, sans-serif">14</text>
                    <text x="215" y="143" font-size="10.5" font-weight="700" fill="#059669" font-family="Inter, sans-serif">2 steps</text>
                </svg>
            </div>
        </section>

        <!-- TRICK 1: SQUARING ENDING IN 5 -->
        <article class="section-card">
            <div class="card-head">
                <h2 data-note-id="head_trick1">2. Squaring Numbers Ending in 5</h2>
                <span class="sutra-tag">Ekadhikena Purvena</span>
            </div>
            <div class="formula-pill">
                $$(10a + 5)^2 = 100\,a(a + 1) + 25 \;\Longrightarrow\; \big[a(a+1)\big] \mid 25$$
            </div>
            <ul class="step-list">
                <li><strong>Left Part:</strong> Take the prefix $a$ before $5$ and multiply by $(a + 1)$.</li>
                <li><strong>Right Part:</strong> Always append $25$ at the end. Zero carry arithmetic needed.</li>
            </ul>
            <div class="example-row">
                <div class="example-chip">
                    <strong>$35^2$</strong>
                    $3 \times 4 \mid 25 = 1225$
                </div>
                <div class="example-chip">
                    <strong>$85^2$</strong>
                    $8 \times 9 \mid 25 = 7225$
                </div>
                <div class="example-chip">
                    <strong>$115^2$</strong>
                    $11 \times 12 \mid 25 = 13225$
                </div>
            </div>
        </article>

        <!-- TRICK 2: NIKHILAM BASE 100 -->
        <article class="section-card">
            <div class="card-head">
                <h2 data-note-id="head_trick2">3. Base-100 Multiplication</h2>
                <span class="sutra-tag">Nikhilam Sutra</span>
            </div>
            <div class="formula-pill">
                $$(B + d_1)(B + d_2) = (B + d_1 + d_2)\,B + d_1 d_2$$
            </div>
            <div class="chart-box">
                <svg viewBox="0 0 340 132" role="img" aria-label="Nikhilam Base 100 method for 97 times 94">
                    <rect x="8" y="8" width="150" height="52" rx="8" fill="#ffffff" stroke="#e2e8f0" />
                    <text x="24" y="30" font-size="13" font-weight="700" fill="#0f172a" font-family="Fira Code, monospace">97</text>
                    <text x="64" y="30" font-size="12" font-weight="600" fill="#dc2626" font-family="Fira Code, monospace">- 03</text>
                    <text x="112" y="30" font-size="10" fill="#64748b" font-family="Inter, sans-serif">(100 - 3)</text>
                    <text x="24" y="50" font-size="13" font-weight="700" fill="#0f172a" font-family="Fira Code, monospace">94</text>
                    <text x="64" y="50" font-size="12" font-weight="600" fill="#dc2626" font-family="Fira Code, monospace">- 06</text>
                    <text x="112" y="50" font-size="10" fill="#64748b" font-family="Inter, sans-serif">(100 - 6)</text>

                    <!-- Cross & Vertical arrows -->
                    <line x1="44" y1="33" x2="62" y2="45" stroke="#2563eb" stroke-width="1.8" stroke-dasharray="3 2" />
                    <line x1="78" y1="56" x2="78" y2="74" stroke="#059669" stroke-width="1.8" />

                    <!-- Result boxes -->
                    <rect x="8" y="76" width="150" height="44" rx="8" fill="#eff6ff" stroke="#bfdbfe" />
                    <text x="24" y="96" font-size="11" font-weight="700" fill="#1d4ed8" font-family="Inter, sans-serif">Cross: 97 - 6 = 91</text>
                    <text x="24" y="112" font-size="11" font-weight="700" fill="#047857" font-family="Inter, sans-serif">Right: (-3)×(-6) = 18</text>

                    <!-- Final pill -->
                    <rect x="176" y="28" width="154" height="72" rx="10" fill="#0f172a" />
                    <text x="253" y="54" font-size="10" font-weight="600" fill="#94a3b8" text-anchor="middle" font-family="Inter, sans-serif">FINAL ANSWER</text>
                    <text x="253" y="82" font-size="22" font-weight="800" fill="#ffffff" text-anchor="middle" font-family="Fira Code, monospace">9118</text>
                </svg>
            </div>
            <p style="margin:0; font-size:0.82rem; color: var(--ink-muted);"><strong>Above Base ($104 \times 107$):</strong> Cross add $(104 + 7 = 111)$, multiply excesses $(4 \times 7 = 28) \Rightarrow \mathbf{11128}$.</p>
        </article>

        <!-- TRICK 3: URDHVA TIRYAGBHYAM VISUAL DIAGRAM -->
        <section class="section-card full-width">
            <div class="card-head">
                <h2 data-note-id="head_trick3">4. Universal 2×2 Multiplication (Vertical &amp; Crosswise)</h2>
                <span class="sutra-tag">Urdhva Tiryagbhyam</span>
            </div>
            <div class="split-diagram-grid">
                <div class="chart-box">
                    <svg viewBox="0 0 360 132" role="img" aria-label="Three step vertical and crosswise diagram">
                        <!-- Step 1 -->
                        <rect x="8" y="10" width="104" height="112" rx="8" fill="#ffffff" stroke="#e2e8f0" />
                        <text x="60" y="27" font-size="10.5" font-weight="700" fill="#2563eb" text-anchor="middle" font-family="Inter, sans-serif">1. Left Vertical</text>
                        <circle cx="44" cy="52" r="10" fill="#eff6ff" stroke="#2563eb" /><text x="44" y="56" font-size="11" font-weight="700" fill="#0f172a" text-anchor="middle">4</text>
                        <circle cx="76" cy="52" r="10" fill="#f8fafc" stroke="#cbd5e1" /><text x="76" y="56" font-size="11" fill="#64748b" text-anchor="middle">3</text>
                        <circle cx="44" cy="94" r="10" fill="#eff6ff" stroke="#2563eb" /><text x="44" y="98" font-size="11" font-weight="700" fill="#0f172a" text-anchor="middle">2</text>
                        <circle cx="76" cy="94" r="10" fill="#f8fafc" stroke="#cbd5e1" /><text x="76" y="98" font-size="11" fill="#64748b" text-anchor="middle">1</text>
                        <line x1="44" y1="63" x2="44" y2="83" stroke="#2563eb" stroke-width="2.2" />
                        <text x="60" y="116" font-size="10.5" font-weight="700" fill="#0f172a" text-anchor="middle">4×2 = 8</text>

                        <!-- Step 2 -->
                        <rect x="128" y="10" width="104" height="112" rx="8" fill="#ffffff" stroke="#e2e8f0" />
                        <text x="180" y="27" font-size="10.5" font-weight="700" fill="#4f46e5" text-anchor="middle" font-family="Inter, sans-serif">2. Crosswise</text>
                        <circle cx="164" cy="52" r="10" fill="#eef2ff" stroke="#4f46e5" /><text x="164" y="56" font-size="11" font-weight="700" fill="#0f172a" text-anchor="middle">4</text>
                        <circle cx="196" cy="52" r="10" fill="#eef2ff" stroke="#4f46e5" /><text x="196" y="56" font-size="11" font-weight="700" fill="#0f172a" text-anchor="middle">3</text>
                        <circle cx="164" cy="94" r="10" fill="#eef2ff" stroke="#4f46e5" /><text x="164" y="98" font-size="11" font-weight="700" fill="#0f172a" text-anchor="middle">2</text>
                        <circle cx="196" cy="94" r="10" fill="#eef2ff" stroke="#4f46e5" /><text x="196" y="98" font-size="11" font-weight="700" fill="#0f172a" text-anchor="middle">1</text>
                        <line x1="168" y1="62" x2="192" y2="84" stroke="#4f46e5" stroke-width="2" />
                        <line x1="192" y1="62" x2="168" y2="84" stroke="#4f46e5" stroke-width="2" />
                        <text x="180" y="116" font-size="10.5" font-weight="700" fill="#0f172a" text-anchor="middle">4+6 = 10</text>

                        <!-- Step 3 -->
                        <rect x="248" y="10" width="104" height="112" rx="8" fill="#ffffff" stroke="#e2e8f0" />
                        <text x="300" y="27" font-size="10.5" font-weight="700" fill="#059669" text-anchor="middle" font-family="Inter, sans-serif">3. Right Vertical</text>
                        <circle cx="284" cy="52" r="10" fill="#f8fafc" stroke="#cbd5e1" /><text x="284" y="56" font-size="11" fill="#64748b" text-anchor="middle">4</text>
                        <circle cx="316" cy="52" r="10" fill="#ecfdf5" stroke="#059669" /><text x="316" y="56" font-size="11" font-weight="700" fill="#0f172a" text-anchor="middle">3</text>
                        <circle cx="284" cy="94" r="10" fill="#f8fafc" stroke="#cbd5e1" /><text x="284" y="98" font-size="11" fill="#64748b" text-anchor="middle">2</text>
                        <circle cx="316" cy="94" r="10" fill="#ecfdf5" stroke="#059669" /><text x="316" y="98" font-size="11" font-weight="700" fill="#0f172a" text-anchor="middle">1</text>
                        <line x1="316" y1="63" x2="316" y2="83" stroke="#059669" stroke-width="2.2" />
                        <text x="300" y="116" font-size="10.5" font-weight="700" fill="#0f172a" text-anchor="middle">3×1 = 3</text>
                    </svg>
                </div>

                <div style="display:flex; flex-direction:column; gap:0.5rem;">
                    <div class="formula-pill">
                        $$(10a + b)(10c + d) = 100\,(ac) + 10\,(ad + bc) + (bd)$$
                    </div>
                    <ul class="step-list">
                        <li><strong>Example $43 \times 21$:</strong> Buckets $= 8 \mid 10 \mid 3$. Carry the tens digit $1$ left into $8$: $(8+1) \mid 0 \mid 3 = \mathbf{903}$.</li>
                        <li><strong>Works for ANY digits:</strong> Extend to $3 \times 3$ using 5 symmetric cross steps ($1\text{-}2\text{-}3\text{-}2\text{-}1$).</li>
                    </ul>
                </div>
            </div>
        </section>

        <!-- TRICK 4 & VERIFICATION -->
        <article class="section-card">
            <div class="card-head">
                <h2 data-note-id="head_trick4">5. Instant Multiply by 11</h2>
                <span class="sutra-tag">Adjacent Sum Rule</span>
            </div>
            <p style="margin:0; font-size:0.84rem; color: var(--ink-muted);">Keep outer digits fixed and add adjacent pairs right-to-left (carrying over $>9$).</p>
            <div class="formula-pill">
                $$254 \times 11 \;\longrightarrow\; 2 \;\mid\; (2+5) \;\mid\; (5+4) \;\mid\; 4 = \mathbf{2794}$$
            </div>
            <div class="tip-banner">
                <strong>With Carry ($78 \times 11$):</strong> $7 \mid (7+8) \mid 8 = 7 \mid 15 \mid 8 = \mathbf{858}$.
            </div>
        </article>

        <article class="section-card">
            <div class="card-head">
                <h2 data-note-id="head_beejank">6. Beejank (Digital Root Verification)</h2>
                <span class="sutra-tag">Mod-9 Guard</span>
            </div>
            <p style="margin:0; font-size:0.84rem; color: var(--ink-muted);">Sum digits until 1 digit remains ($9 \equiv 0$). Verify any product in 2 seconds:</p>
            <div class="formula-pill">
                $$D(A \times B) \equiv D(A) \times D(B) \pmod{9}$$
            </div>
            <ul class="step-list">
                <li><strong>Check $97 \times 94 = 9118$:</strong> $D(97) = 7,\; D(94) = 4 \Rightarrow 7 \times 4 = 28 \to 1$. Result $9+1+1+8 = 19 \to \mathbf{1}$ ✓</li>
            </ul>
        </article>

        <!-- CHEAT-SHEET TABLE -->
        <section class="section-card full-width allow-split">
            <div class="card-head">
                <h2 data-note-id="head_summary_table">7. Quick Revision Cheat-Sheet</h2>
                <span class="sutra-tag">Print Reference</span>
            </div>
            <div class="table-wrapper">
                <table data-note-id="block_vedic_matrix" class="classified-table">
                    <thead>
                        <tr>
                            <th>Sutra / Trick</th>
                            <th>Best Trigger Condition</th>
                            <th>Core Algebraic Rule</th>
                            <th>Worked Example</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td><strong>Ekadhikena Purvena</strong></td>
                            <td>Square of number ending in $5$</td>
                            <td>$[a(a+1)] \mid 25$</td>
                            <td>$75^2 = 7\times8 \mid 25 = 5625$</td>
                        </tr>
                        <tr>
                            <td><strong>Nikhilam Base</strong></td>
                            <td>Both numbers near $10^k$ ($100, 1000$)</td>
                            <td>$(B+d_1+d_2)B + d_1 d_2$</td>
                            <td>$98 \times 96 = 94 \mid 08 = 9408$</td>
                        </tr>
                        <tr>
                            <td><strong>Urdhva Tiryagbhyam</strong></td>
                            <td>Any 2-digit or 3-digit numbers</td>
                            <td>$100ac + 10(ad+bc) + bd$</td>
                            <td>$32 \times 41 = 12 \mid 11 \mid 2 = 1312$</td>
                        </tr>
                        <tr>
                            <td><strong>Multiply by 11</strong></td>
                            <td>Multiplying any integer by $11$</td>
                            <td>Outer digits + adjacent sums</td>
                            <td>$342 \times 11 = 3762$</td>
                        </tr>
                        <tr>
                            <td><strong>Beejank Check</strong></td>
                            <td>Fast MCQ option elimination</td>
                            <td>$D(P) \equiv D(A)\cdot D(B) \pmod 9$</td>
                            <td>$43 \times 21 = 903 \Rightarrow 7\times3=21\to 3$</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </section>

    </div>

</body>
</html>
`;

export const TEMPLATE_LANDSCAPE_SLIDES = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>A4 Widescreen Slide Deck Reference</title>
    <style>
        :root {
            --primary: #2563eb;
            --primary-dark: #1d4ed8;
            --primary-light: #eff6ff;
            --primary-border: #bfdbfe;
            --accent: #0f172a;
            --success: #10b981;
            --warning: #f59e0b;
            --text-main: #0f172a;
            --text-muted: #64748b;
            --bg-body: #f8fafc;
            --bg-card: #ffffff;
        }

        * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }

        body {
            font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            background-color: var(--bg-body);
            color: var(--text-main);
            line-height: 1.5;
            padding: 12px;
        }

        /* Slide Deck Container */
        .slide {
            background: var(--bg-card);
            border: 1px solid #e2e8f0;
            border-radius: 12px;
            padding: 24px 28px;
            margin-bottom: 24px;
            box-shadow: 0 4px 20px rgba(0,0,0,0.06);
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            min-height: 675px;
            aspect-ratio: 16 / 9;
            page-break-after: always;
            break-after: page;
        }

        .slide-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            border-bottom: 2px solid var(--primary-border);
            padding-bottom: 12px;
            margin-bottom: 16px;
        }

        .slide-header h1 {
            color: var(--primary);
            font-size: 1.6rem;
            font-weight: 800;
            letter-spacing: -0.02em;
        }

        .slide-badge {
            background: var(--primary-light);
            color: var(--primary-dark);
            border: 1px solid var(--primary-border);
            font-size: 0.75rem;
            font-weight: 700;
            padding: 4px 10px;
            border-radius: 9999px;
            text-transform: uppercase;
        }

        .slide-body {
            flex: 1;
            display: flex;
            flex-direction: column;
            gap: 14px;
        }

        .slide-footer {
            margin-top: 16px;
            padding-top: 10px;
            border-top: 1px dashed #e2e8f0;
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 0.8rem;
            color: var(--text-muted);
        }

        /* Grid Layouts */
        .grid-2 {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 16px;
        }

        .grid-3 {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 14px;
        }

        /* Cards & Metric Panels */
        .metric-card {
            background: #ffffff;
            border: 1px solid #cbd5e1;
            border-radius: 10px;
            padding: 14px;
            text-align: center;
            box-shadow: 0 2px 6px rgba(0,0,0,0.02);
        }

        .metric-val {
            font-size: 1.8rem;
            font-weight: 800;
            color: var(--primary);
            line-height: 1.1;
        }

        .metric-lbl {
            font-size: 0.8rem;
            font-weight: 600;
            color: var(--text-muted);
            margin-top: 4px;
            text-transform: uppercase;
        }

        .panel {
            background: #ffffff;
            border: 1px solid #cbd5e1;
            border-left: 4px solid var(--primary);
            border-radius: 8px;
            padding: 14px;
            display: flow-root;
        }

        .panel-success { border-left-color: var(--success); background-color: #f0fdf4; }
        .panel-warning { border-left-color: var(--warning); background-color: #fffbeb; }

        /* Tables */
        table {
            width: 100%;
            border-collapse: collapse;
            border-radius: 8px;
            overflow: hidden;
            border: 1px solid #cbd5e1;
            font-size: 0.88rem;
        }

        th, td {
            padding: 10px 14px;
            border: 1px solid #e2e8f0;
            text-align: left;
        }

        th {
            background-color: var(--primary-light);
            color: var(--primary-dark);
            font-weight: 700;
        }

        tr:nth-child(even) {
            background-color: #f8fafc;
        }

        /* Code Blocks */
        pre {
            background: #0f172a;
            color: #f8fafc;
            padding: 14px;
            border-radius: 8px;
            font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
            font-size: 0.85rem;
            overflow-x: auto;
            border: 1px solid #334155;
        }

        .tag-pill {
            display: inline-block;
            background: #e2e8f0;
            color: #334155;
            padding: 2px 8px;
            border-radius: 4px;
            font-size: 0.75rem;
            font-weight: 600;
            margin-right: 4px;
        }

        /* Checklists */
        .task-list {
            list-style: none;
            padding: 0;
        }

        .task-list li {
            padding: 8px 12px;
            border: 1px solid #e2e8f0;
            border-radius: 6px;
            margin-bottom: 6px;
            background: #ffffff;
            display: flex;
            align-items: center;
            gap: 10px;
            font-size: 0.9rem;
        }

        .task-list input[type="checkbox"] {
            width: 16px;
            height: 16px;
            accent-color: var(--primary);
        }

        @page { size: A4 landscape; margin: 0; }
        @media print {
            body { background: white !important; padding: 0 !important; }
            .slide {
                box-shadow: none !important;
                border: none !important;
                border-radius: 0 !important;
                margin: 0 !important;
                width: 297mm !important;
                height: 210mm !important;
                padding: 18mm 20mm !important;
                break-after: page !important;
                page-break-after: always !important;
            }
        }
    </style>
</head>
<body>

    <!-- SLIDE 1 -->
    <div class="slide">
        <div class="slide-header">
            <div>
                <h1>A4 Widescreen Slide Deck Reference</h1>
                <p style="color: #64748b; font-size: 0.88rem; font-weight: 500;">Interactive 16:9 Landscape Note Template for Notes Studio</p>
            </div>
            <span class="slide-badge">Slide 01 / 04</span>
        </div>

        <div class="slide-body">
            <div class="grid-3">
                <div class="metric-card">
                    <div class="metric-val">100%</div>
                    <div class="metric-lbl">A4 Landscape Match</div>
                </div>
                <div class="metric-card">
                    <div class="metric-val">16 : 9</div>
                    <div class="metric-lbl">Widescreen Layout</div>
                </div>
                <div class="metric-card">
                    <div class="metric-val">0 Cutoff</div>
                    <div class="metric-lbl">Zero Content Clipping</div>
                </div>
            </div>

            <div class="grid-2" style="margin-top: 8px;">
                <div class="panel">
                    <h3 style="color: #2563eb; font-size: 1rem; margin-bottom: 6px;">Key Strategic Advantages</h3>
                    <ul style="padding-left: 18px; font-size: 0.88rem; color: #334155; line-height: 1.6;">
                        <li><strong>Full Width Utilization:</strong> Utilizes full 297mm width of A4 paper in landscape mode.</li>
                        <li><strong>Structured Elements:</strong> Resizable tables, callouts, and code blocks fit without awkward line wrapping.</li>
                        <li><strong>Zero Overflow:</strong> Each slide is rendered as a clean, self-contained presentation card.</li>
                    </ul>
                </div>

                <div class="panel panel-success">
                    <h3 style="color: #059669; font-size: 1rem; margin-bottom: 6px;">Interactive Editing Features</h3>
                    <ul style="padding-left: 18px; font-size: 0.88rem; color: #334155; line-height: 1.6;">
                        <li><strong>Font Scaling (A+ / A-):</strong> Select any element to scale font size up or down.</li>
                        <li><strong>Slide Transport:</strong> Instantly move tables or blocks to the Next or Previous slide.</li>
                        <li><strong>Drag-to-Resize:</strong> Live handles for adjusting table columns and callout boxes.</li>
                    </ul>
                </div>
            </div>
        </div>

        <div class="slide-footer">
            <span>Notes Studio · 16:9 Landscape Reference</span>
            <span>Page 1 of 4</span>
        </div>
    </div>

    <!-- SLIDE 2 -->
    <div class="slide">
        <div class="slide-header">
            <div>
                <h1>Data Matrix & Operational Metrics</h1>
                <p style="color: #64748b; font-size: 0.88rem; font-weight: 500;">Formatted performance table and highlights</p>
            </div>
            <span class="slide-badge">Slide 02 / 04</span>
        </div>

        <div class="slide-body">
            <table>
                <thead>
                    <tr>
                        <th>Performance Metric</th>
                        <th>Target Q1</th>
                        <th>Actual Q1</th>
                        <th>Variance</th>
                        <th>Status</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td><strong>Page Load Velocity</strong></td>
                        <td>&lt; 300 ms</td>
                        <td>180 ms</td>
                        <td style="color: #059669; font-weight: 700;">+40% Fast</td>
                        <td><span class="tag-pill" style="background: #dcfce7; color: #166534;">Optimal</span></td>
                    </tr>
                    <tr>
                        <td><strong>Print Accuracy Score</strong></td>
                        <td>98.0%</td>
                        <td>99.9%</td>
                        <td style="color: #059669; font-weight: 700;">+1.9%</td>
                        <td><span class="tag-pill" style="background: #dcfce7; color: #166534;">Verified</span></td>
                    </tr>
                    <tr>
                        <td><strong>Slide Alignment Ratio</strong></td>
                        <td>16:9 Ratio</td>
                        <td>16:9 Widescreen</td>
                        <td style="color: #2563eb; font-weight: 700;">Exact</td>
                        <td><span class="tag-pill" style="background: #dbeafe; color: #1e40af;">Standard</span></td>
                    </tr>
                    <tr>
                        <td><strong>Export Render Time</strong></td>
                        <td>&lt; 1.5s</td>
                        <td>0.8s</td>
                        <td style="color: #059669; font-weight: 700;">-0.7s</td>
                        <td><span class="tag-pill" style="background: #dcfce7; color: #166534;">Instant</span></td>
                    </tr>
                </tbody>
            </table>

            <div class="panel panel-warning" style="margin-top: 10px;">
                <strong style="color: #d97706; font-size: 0.95rem;">Operational Summary:</strong>
                <p style="font-size: 0.88rem; color: #451a03; margin-top: 4px;">
                    All 16:9 slides automatically maintain landscape page boundary compliance during PDF print generation. Click table cells to edit or drag edge handles to adjust column widths.
                </p>
            </div>
        </div>

        <div class="slide-footer">
            <span>Notes Studio · Performance Audit</span>
            <span>Page 2 of 4</span>
        </div>
    </div>

    <!-- SLIDE 3 -->
    <div class="slide">
        <div class="slide-header">
            <div>
                <h1>Technical Architecture & Code Snippets</h1>
                <p style="color: #64748b; font-size: 0.88rem; font-weight: 500;">Implementation code and formulas</p>
            </div>
            <span class="slide-badge">Slide 03 / 04</span>
        </div>

        <div class="slide-body">
            <div class="grid-2">
                <div>
                    <h3 style="font-size: 0.95rem; color: #0f172a; margin-bottom: 8px;">CSS Print Engine Configuration</h3>
                    <pre><code>@page {
  size: A4 landscape !important;
  margin: 0 !important;
}

@media print {
  .slide {
    width: 297mm !important;
    height: 210mm !important;
    break-after: page !important;
    page-break-after: always !important;
  }
}</code></pre>
                </div>

                <div class="panel">
                    <h3 style="font-size: 0.95rem; color: #2563eb; margin-bottom: 6px;">KaTeX Mathematical Proofs</h3>
                    <p style="font-size: 0.85rem; color: #334155;">Matrix Transformations for 16:9 scaling:</p>
                    <p style="text-align: center; margin: 12px 0; font-size: 1.1rem;">
                        $$\mathbf{S} = \begin{pmatrix} s_x & 0 \\ 0 & s_y \end{pmatrix}, \quad \text{where } \frac{s_x}{s_y} = \frac{16}{9}$$
                    </p>
                    <p style="font-size: 0.82rem; color: #64748b;">
                        Ensures aspect ratio preservation across both screen display and landscape A4 print outputs.
                    </p>
                </div>
            </div>
        </div>

        <div class="slide-footer">
            <span>Notes Studio · System Design</span>
            <span>Page 3 of 4</span>
        </div>
    </div>

    <!-- SLIDE 4 -->
    <div class="slide">
        <div class="slide-header">
            <div>
                <h1>Execution Roadmap & Verification Checklist</h1>
                <p style="color: #64748b; font-size: 0.88rem; font-weight: 500;">Action items for slide deck completion</p>
            </div>
            <span class="slide-badge">Slide 04 / 04</span>
        </div>

        <div class="slide-body">
            <ul class="task-list">
                <li>
                    <input type="checkbox" checked disabled>
                    <span><strong>16:9 Slide Deck Viewport:</strong> Default mode activated across Notes Studio workspace.</span>
                </li>
                <li>
                    <input type="checkbox" checked disabled>
                    <span><strong>A4 Landscape Print Engine:</strong> Standard @page setup configured for full 297mm x 210mm pages.</span>
                </li>
                <li>
                    <input type="checkbox" checked disabled>
                    <span><strong>Interactive Element Editing:</strong> Floating toolbar added for font scaling (A+/A-) and slide transport.</span>
                </li>
                <li>
                    <input type="checkbox" checked disabled>
                    <span><strong>Reference Sample Template:</strong> Rich, perfectly filled 4-slide note loaded for instant reference.</span>
                </li>
            </ul>

            <div class="panel panel-success" style="margin-top: 10px;">
                <strong style="color: #059669;">Ready for Export:</strong>
                <p style="font-size: 0.88rem; color: #064e3b; margin-top: 2px;">
                    Click the <strong>Print / Export PDF</strong> button in the top toolbar to output these slides as an exact A4 Landscape document!
                </p>
            </div>
        </div>

        <div class="slide-footer">
            <span>Notes Studio · Final Summary</span>
            <span>Page 4 of 4</span>
        </div>
    </div>
</body>
</html>`;

// Default New Academic Note Template with Responsive Flow & KaTeX Integration

// Default New Academic Note Template with Responsive Flow & KaTeX Integration
export const createNewNoteTemplate = (title: string) => {
  return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${title}</title>
    <!-- Google Fonts: Inter & Fira Code -->
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;500&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
    
    <!-- KaTeX CSS -->
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.css">
    
    <!-- KaTeX JS & Auto-render extension -->
    <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.js"></script>
    <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/contrib/auto-render.min.js" onload="renderMathInElement(document.body);"></script>

    <style>
        :root {
            --primary-color: #0f172a;
            --secondary-color: #2563eb;
            --accent-color: #059669;
            --background-color: #f8fafc;
            --card-background: #ffffff;
            --text-color: #0f172a;
            --muted-color: #475569;
            --subtle-color: #64748b;
            --border-color: #e2e8f0;
            --soft-surface: #f1f5f9;
            --accent-soft: #eff6ff;
            --table-header-bg: #0f172a;
            --table-header-color: #ffffff;
            --table-alt-bg: #f8fafc;
        }

        @page {
            size: A4 portrait;
            margin: 10mm;
        }

        * {
            box-sizing: border-box;
        }

        body {
            font-family: 'Inter', system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            font-weight: 400;
            background-color: var(--background-color);
            color: var(--text-color);
            line-height: 1.55;
            margin: 0 auto;
            padding: 0.75rem;
            width: 100%;
            max-width: 72rem;
            -webkit-font-smoothing: antialiased;
        }

        @media (min-width: 600px) {
            body {
                padding: 1.15rem 1.25rem;
            }
        }

        @media (min-width: 960px) {
            body {
                padding: 1.5rem 2rem;
            }
        }

        /* --- Multi-Device Grid Flow (Mobile: 1 Col -> Tablet/Desktop/Print: 2 Col) --- */
        .notes-layout {
            display: grid;
            grid-template-columns: 1fr;
            gap: 0.9rem;
        }

        @media (min-width: 600px) {
            .notes-layout {
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 1.1rem;
            }
            .full-width {
                grid-column: span 2;
            }
        }

        @container (max-width: 600px) {
            body {
                padding: 0.5rem !important;
            }
            .notes-layout {
                grid-template-columns: 1fr !important;
                gap: 0.8rem !important;
            }
            .full-width {
                grid-column: span 1 !important;
            }
        }

        @container (min-width: 601px) {
            .notes-layout {
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 1.1rem;
            }
            .full-width {
                grid-column: span 2;
            }
        }

        /* --- Minimal Header & KPI Strip --- */
        .hero-header {
            background: var(--card-background);
            border: 1px solid var(--border-color);
            border-radius: 0.75rem;
            padding: 1.1rem 1.25rem;
            display: flex;
            flex-direction: column;
            gap: 0.55rem;
            page-break-after: avoid;
            break-after: avoid;
        }

        .hero-eyebrow {
            display: inline-flex;
            align-items: center;
            align-self: flex-start;
            gap: 0.35rem;
            padding: 0.2rem 0.6rem;
            border-radius: 9999px;
            background: var(--accent-soft);
            color: var(--secondary-color);
            font-size: 0.72rem;
            font-weight: 600;
            letter-spacing: 0.03em;
            text-transform: uppercase;
        }

        .hero-subtitle {
            color: var(--muted-color);
            font-size: 0.9rem;
            margin: 0;
        }

        .kpi-strip {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
            gap: 0.75rem;
        }

        .kpi-card {
            background: var(--card-background);
            border: 1px solid var(--border-color);
            border-radius: 0.625rem;
            padding: 0.8rem 0.95rem;
            display: flex;
            flex-direction: column;
            gap: 0.2rem;
            break-inside: avoid;
            page-break-inside: avoid;
        }

        .kpi-label {
            font-size: 0.72rem;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            color: var(--subtle-color);
        }

        .kpi-value {
            font-size: clamp(1.05rem, 2vw, 1.35rem);
            font-weight: 700;
            color: var(--primary-color);
            letter-spacing: -0.02em;
        }

        .kpi-meta {
            font-size: 0.78rem;
            color: var(--muted-color);
        }

        /* --- Cards & Charts --- */
        .section-card,
        .chart-card,
        .panel {
            background: var(--card-background);
            border: 1px solid var(--border-color);
            border-radius: 0.75rem;
            padding: 1rem 1.1rem;
            display: flex;
            flex-direction: column;
            gap: 0.65rem;
            min-width: 0;
            page-break-inside: auto;
            break-inside: auto;
        }

        .keep-together {
            break-inside: avoid;
            page-break-inside: avoid;
        }

        .module-header {
            display: flex;
            align-items: baseline;
            justify-content: space-between;
            gap: 0.5rem;
            border-bottom: 1px solid var(--border-color);
            padding-bottom: 0.45rem;
            margin: 0;
            page-break-after: avoid;
            break-after: avoid;
        }

        h1 {
            color: var(--primary-color);
            font-size: clamp(1.3rem, 2.8vw, 1.85rem);
            margin: 0;
            font-weight: 700;
            letter-spacing: -0.025em;
            line-height: 1.2;
            page-break-after: avoid;
            break-after: avoid;
        }

        h2 {
            color: var(--primary-color);
            font-size: clamp(1rem, 1.8vw, 1.18rem);
            margin: 0;
            font-weight: 700;
            letter-spacing: -0.015em;
            page-break-after: avoid;
            break-after: avoid;
        }

        .chart-box {
            width: 100%;
            overflow: hidden;
        }

        .chart-box svg {
            width: 100%;
            height: auto;
            display: block;
        }

        .formula-pill {
            background: var(--soft-surface);
            border: 1px solid var(--border-color);
            border-left: 3px solid var(--secondary-color);
            border-radius: 0.5rem;
            padding: 0.55rem 0.8rem;
            font-size: 0.92rem;
            overflow-x: auto;
            break-inside: avoid;
            page-break-inside: avoid;
        }

        ul {
            list-style-type: none;
            padding: 0;
            margin: 0;
            display: flex;
            flex-direction: column;
            gap: 0.45rem;
        }

        li {
            background: var(--soft-surface);
            padding: 0.55rem 0.75rem;
            border-radius: 0.45rem;
            border-left: 3px solid var(--secondary-color);
            font-size: 0.9rem;
            word-break: break-word;
            page-break-inside: avoid;
            break-inside: avoid;
        }

        .definition-term {
            font-weight: 600;
            color: var(--primary-color);
        }

        strong {
            font-weight: 600;
        }

        p {
            margin: 0.25rem 0;
            orphans: 2;
            widows: 2;
        }

        pre, code {
            font-family: 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        }

        pre {
            background: var(--soft-surface);
            border: 1px solid var(--border-color);
            border-radius: 0.5rem;
            padding: 0.7rem 0.85rem;
            overflow-x: auto;
            font-size: 0.82rem;
            line-height: 1.5;
            margin: 0.25rem 0;
            break-inside: avoid;
            page-break-inside: avoid;
        }

        .table-wrapper {
            width: 100%;
            max-width: 100%;
            overflow-x: auto;
            -webkit-overflow-scrolling: touch;
            margin: 0.25rem 0 0 0;
            border: 1px solid var(--border-color);
            border-radius: 0.5rem;
            scrollbar-width: thin;
            page-break-inside: auto;
            break-inside: auto;
        }

        table.classified-table {
            width: 100%;
            border-collapse: collapse;
            text-align: left;
            background: var(--card-background);
            min-width: 480px;
            page-break-inside: auto;
            break-inside: auto;
        }

        thead {
            display: table-header-group;
            page-break-inside: avoid;
            break-inside: avoid;
        }

        tr {
            page-break-inside: avoid;
            break-inside: avoid;
        }

        table.classified-table th {
            background-color: var(--table-header-bg);
            color: var(--table-header-color);
            padding: 0.55rem 0.7rem;
            font-size: 0.8rem;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.03em;
        }

        table.classified-table td {
            padding: 0.55rem 0.7rem;
            border-top: 1px solid var(--border-color);
            vertical-align: middle;
            background: var(--card-background);
            font-size: 0.86rem;
            line-height: 1.45;
            word-break: break-word;
            overflow-wrap: break-word;
        }

        table.classified-table tr:nth-child(even) td {
            background-color: var(--table-alt-bg);
        }

        /* --- Mobile Screen Optimization (Prevents Right-Side Clipping) --- */
        @media (max-width: 600px) {
            body {
                padding: 0.5rem;
                overflow-x: hidden;
            }
            .notes-layout {
                grid-template-columns: 1fr !important;
                gap: 0.75rem !important;
            }
            .full-width {
                grid-column: span 1 !important;
            }
            .hero-header,
            .section-card,
            .chart-card,
            .panel {
                padding: 0.85rem;
                border-radius: 0.625rem;
            }
            table.classified-table th,
            table.classified-table td {
                padding: 0.45rem 0.5rem;
                font-size: 0.8rem;
            }
            li {
                padding: 0.45rem 0.6rem;
                font-size: 0.84rem;
            }
        }

        /* --- Production Print Flow (Preserves Clean 2-Column A4 Layout) --- */
        @media print {
            body {
                background: #ffffff !important;
                padding: 0 !important;
                max-width: 100% !important;
                font-size: 9.2pt;
                line-height: 1.4;
                -webkit-print-color-adjust: exact;
                print-color-adjust: exact;
            }
            .notes-layout {
                display: grid !important;
                grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
                gap: 0.8rem !important;
                width: 100% !important;
            }
            .full-width {
                grid-column: span 2 !important;
                width: 100% !important;
            }
            .section-card,
            .chart-card,
            .panel {
                break-inside: auto !important;
                page-break-inside: auto !important;
                padding: 0.75rem 0.85rem !important;
            }
            .section-card:not(.full-width),
            .chart-card:not(.full-width),
            .panel:not(.full-width) {
                grid-column: span 1 !important;
                width: 100% !important;
                margin: 0 !important;
            }
            .table-wrapper {
                overflow: visible !important;
            }
            table.classified-table {
                min-width: 100% !important;
                width: 100% !important;
                break-inside: auto !important;
                page-break-inside: auto !important;
            }
            thead {
                display: table-header-group !important;
            }
            tr, li, pre, .kpi-card, .formula-pill, .keep-together {
                break-inside: avoid !important;
                page-break-inside: avoid !important;
            }
            h1, h2, .module-header, .hero-header {
                break-after: avoid !important;
                page-break-after: avoid !important;
            }
        }
    </style>
</head>
<body>

    <div class="notes-layout">

        <!-- HERO HEADER -->
        <div class="hero-header full-width">
            <span class="hero-eyebrow">Study Sheet • Clean Minimal UI</span>
            <h1 data-note-id="head_title">${title}</h1>
            <p class="hero-subtitle">Responsive study notes structured for Mobile, Tablet, Desktop, and crisp A4 printouts.</p>
        </div>

        <!-- KPI STRIP -->
        <div class="kpi-strip full-width">
            <div class="kpi-card">
                <span class="kpi-label">Key Focus</span>
                <span class="kpi-value">Core Ideas</span>
                <span class="kpi-meta">Definitions &amp; rules</span>
            </div>
            <div class="kpi-card">
                <span class="kpi-label">Formula Check</span>
                <span class="kpi-value">KaTeX Ready</span>
                <span class="kpi-meta">Inline &amp; block math</span>
            </div>
            <div class="kpi-card">
                <span class="kpi-label">Print Target</span>
                <span class="kpi-value">A4 2-Col</span>
                <span class="kpi-meta">Repeatable headers</span>
            </div>
        </div>

        <!-- SECTION 1 -->
        <div class="section-card full-width">
            <div class="module-header">
                <h2 data-note-id="head_sec1">1. Fundamental Concepts &amp; Definitions</h2>
            </div>
            <div class="table-wrapper">
                <table data-note-id="block_sec1_table" class="classified-table">
                    <thead>
                        <tr>
                            <th style="width: 24%;">Term / Principle</th>
                            <th style="width: 46%;">Formal Definition &amp; Conditions</th>
                            <th style="width: 30%;">Notation &amp; Example</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td><strong>Linear Transformation</strong></td>
                            <td>A mapping $T: V \\to W$ satisfying $T(u + v) = T(u) + T(v)$ and $T(cu) = cT(u)$ for all $u,v \\in V$ and scalar $c$.</td>
                            <td>$T(c_1 v_1 + c_2 v_2) = c_1 T(v_1) + c_2 T(v_2)$</td>
                        </tr>
                        <tr>
                            <td><strong>Eigenvalues &amp; Eigenvectors</strong></td>
                            <td>Scalar $\\lambda$ and non-zero vector $v$ such that multiplying $A$ by $v$ only scales $v$.</td>
                            <td>$A v = \\lambda v \\iff \\det(A - \\lambda I) = 0$</td>
                        </tr>
                        <tr>
                            <td><strong>Matrix Invertibility</strong></td>
                            <td>Square matrix $A$ has inverse $A^{-1}$ if and only if determinant is non-zero.</td>
                            <td>$A A^{-1} = A^{-1} A = I \\iff \\det(A) \\neq 0$</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        </div>

        <!-- SECTION 2 -->
        <div class="section-card">
            <div class="module-header">
                <h2 data-note-id="head_sec2">2. Key Properties &amp; Theorems</h2>
            </div>
            <div class="formula-pill">
                $$\\dim(\\operatorname{range}(T)) + \\dim(\\ker(T)) = \\dim(V)$$
            </div>
            <ul>
                <li><span class="definition-term">Rank-Nullity Theorem:</span> Relates image dimension and nullspace dimension to domain dimension.</li>
                <li><span class="definition-term">Determinant Product:</span> $\\det(AB) = \\det(A)\\det(B)$ and $\\det(A^{-1}) = \\frac{1}{\\det(A)}$.</li>
            </ul>
        </div>

        <!-- SECTION 3 -->
        <div class="section-card">
            <div class="module-header">
                <h2 data-note-id="head_sec3">3. Exam Recognition &amp; Takeaways</h2>
            </div>
            <div class="formula-pill">
                $$A^{-1} = \\frac{1}{ad - bc} \\begin{bmatrix} d &amp; -b \\\\ -c &amp; a \\end{bmatrix}$$
            </div>
            <ul>
                <li><span class="definition-term">Fast $2 \\times 2$ Inverse:</span> Swap diagonal entries, negate off-diagonal entries, divide by $ad - bc$.</li>
                <li><span class="definition-term">Trace &amp; Determinant:</span> $\\operatorname{tr}(A) = \\sum \\lambda_i$ and $\\det(A) = \\prod \\lambda_i$.</li>
            </ul>
        </div>

    </div>

</body>
</html>`;
};

