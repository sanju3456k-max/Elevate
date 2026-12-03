/**
 * Balanced-brace extractor and stylesheet helpers for clean A4/Letter note printing.
 */

export type PaperSize = 'a4' | 'letter';

export const PAPER_DIMENSIONS: Record<PaperSize, { widthCss: string; heightCss: string; printHeightCss: string; pxWidth: number; pxHeight: number }> = {
  a4: {
    widthCss: '210mm',
    heightCss: '297mm',
    printHeightCss: '296.5mm',
    pxWidth: 794,
    pxHeight: 1123,
  },
  letter: {
    widthCss: '8.5in',
    heightCss: '11in',
    printHeightCss: '10.96in',
    pxWidth: 816,
    pxHeight: 1056,
  },
};

/**
 * Extracts all `@media print { ... }` blocks using brace counting so nested selectors
 * inside `@media print` are never truncated early by non-greedy regexes.
 */
export function extractMediaPrintCss(styleTexts: string[]): string {
  const results: string[] = [];

  for (const rawCss of styleTexts) {
    if (!rawCss || !/@media\b/i.test(rawCss)) continue;
    const regex = /@media\s+[^{]*\bprint\b[^{]*\{/gi;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(rawCss)) !== null) {
      const openBraceIdx = match.index + match[0].length - 1;
      let depth = 1;
      let pos = openBraceIdx + 1;

      while (pos < rawCss.length && depth > 0) {
        const ch = rawCss[pos];
        if (ch === '"' || ch === "'") {
          // Skip quoted string literals cleanly
          const quote = ch;
          pos++;
          while (pos < rawCss.length && rawCss[pos] !== quote) {
            if (rawCss[pos] === '\\') pos++;
            pos++;
          }
        } else if (ch === '/' && rawCss[pos + 1] === '*') {
          // Skip CSS comments
          const endComment = rawCss.indexOf('*/', pos + 2);
          pos = endComment === -1 ? rawCss.length : endComment + 1;
        } else if (ch === '{') {
          depth++;
        } else if (ch === '}') {
          depth--;
        }
        pos++;
      }

      if (depth === 0) {
        const inner = rawCss.slice(openBraceIdx + 1, pos - 1);
        const sanitizedInner = inner.replace(/(\bbody\s*\{)([^}]*)(\})/gi, (_m, prefix, props, suffix) => {
          const cleanProps = props
            .replace(/(^|;)\s*padding[^;]*;?/gi, ';')
            .replace(/(^|;)\s*margin[^;]*;?/gi, ';');
          return `${prefix}${cleanProps}${suffix}`;
        });
        const transformed = sanitizedInner
          .replace(/\bbody\b/g, '.a4-sheet')
          .replace(/\bhtml\b/g, '#preview-canvas');
        results.push(transformed.trim());
      }
    }
  }

  return results.filter(Boolean).join('\n');
}

/**
 * Collects ONLY KaTeX & note-relevant stylesheets from `document.head` instead of dumping
 * the entire host app's Tailwind/Material UI styles into the isolated print iframe.
 */
export function collectEssentialPrintHeadStyles(): string {
  if (typeof document === 'undefined' || !document.head) return '';
  const kept: string[] = [];

  document.head.querySelectorAll('link[rel="stylesheet"], style').forEach((el) => {
    const tag = el.tagName.toUpperCase();
    if (tag === 'LINK') {
      const href = (el.getAttribute('href') || '').toLowerCase();
      // Keep local/bundled CSS (includes Vite KaTeX chunk) or explicit katex/fonts links
      if (href.includes('katex') || href.includes('fonts.googleapis.com') || href.includes('/assets/vendor-katex') || href.includes('vendor-katex')) {
        kept.push(el.outerHTML);
      }
      return;
    }

    const id = el.id || '';
    const txt = el.textContent || '';
    // Keep KaTeX inline styles, skip massive studio chrome CSS
    if (id === 'notes-studio-singleton-styles') return;
    if (txt.includes('.katex') || id.includes('katex')) {
      kept.push(el.outerHTML);
    }
  });

  return kept.join('\n');
}

const CANVAS_SCOPE = ':is(#preview-canvas, .preview-canvas)';
const HOST_SCOPE = '.studio-preview-host:not(.is-a4-mode)';
const PASSTHROUGH_AT_RULES = /^@(?:keyframes|-webkit-keyframes|-moz-keyframes|font-face|page|property|counter-style|font-palette-values)\b/i;
const NESTED_AT_RULES = /^@(?:media|container|supports|layer)\b/i;

function splitSelectorsTopLevel(selectorText: string): string[] {
  const out: string[] = [];
  let buf = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let i = 0;
  while (i < selectorText.length) {
    const ch = selectorText[i];
    if (ch === '"' || ch === "'") {
      const q = ch;
      buf += ch;
      i++;
      while (i < selectorText.length) {
        buf += selectorText[i];
        if (selectorText[i] === '\\' && i + 1 < selectorText.length) {
          i++;
          buf += selectorText[i];
        } else if (selectorText[i] === q) {
          break;
        }
        i++;
      }
      i++;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function splitDeclarationsTopLevel(declText: string): string[] {
  const out: string[] = [];
  let buf = '';
  let parenDepth = 0;
  let i = 0;
  while (i < declText.length) {
    const ch = declText[i];
    if (ch === '"' || ch === "'") {
      const q = ch;
      buf += ch;
      i++;
      while (i < declText.length) {
        buf += declText[i];
        if (declText[i] === '\\' && i + 1 < declText.length) {
          i++;
          buf += declText[i];
        } else if (declText[i] === q) {
          break;
        }
        i++;
      }
      i++;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === ';' && parenDepth === 0) {
      if (buf.trim()) out.push(buf.trim());
      buf = '';
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function filterDeclarations(
  declText: string,
  predicate: (prop: string, rawDecl: string) => boolean
): string {
  const decls = splitDeclarationsTopLevel(declText);
  const kept: string[] = [];
  for (const d of decls) {
    const colonIdx = d.indexOf(':');
    if (colonIdx === -1) continue;
    const prop = d.slice(0, colonIdx).trim().toLowerCase();
    if (predicate(prop, d)) {
      kept.push(d);
    }
  }
  return kept.length > 0 ? kept.join('; ') + ';' : '';
}

function transformSingleSelector(rawSel: string): {
  canvasSelector: string;
  isExactRootOrBody: boolean;
  hadBody: boolean;
} {
  const trimmed = rawSel.trim();
  const hadBody = /(^|[\s>+~,])body(?![\w-])/i.test(trimmed);
  const rootMarker = '__STUDIO_ROOT__';
  // Replace :root, html, body tokens when not part of a class/id/identifier
  let mapped = trimmed.replace(
    /(^|[\s>+~,(])(?::root|html|body)(?=$|[\s>+~,.:#\[)])/gi,
    `$1${rootMarker}`
  );
  // Collapse `html body`, `html > body`, `:root body` into a single root marker
  mapped = mapped.replace(
    new RegExp(`${rootMarker}(?:\\s*>\\s*|\\s+)${rootMarker}`, 'g'),
    rootMarker
  );

  if (mapped === rootMarker) {
    return {
      canvasSelector: CANVAS_SCOPE,
      isExactRootOrBody: true,
      hadBody,
    };
  }

  if (mapped.includes(rootMarker)) {
    return {
      canvasSelector: mapped.split(rootMarker).join(CANVAS_SCOPE),
      isExactRootOrBody: false,
      hadBody,
    };
  }

  if (/^\*(?=$|::?)/.test(trimmed)) {
    const suffix = trimmed.slice(1);
    return {
      canvasSelector: `${CANVAS_SCOPE}${suffix}, ${CANVAS_SCOPE} *${suffix}`,
      isExactRootOrBody: false,
      hadBody: false,
    };
  }

  return {
    canvasSelector: `${CANVAS_SCOPE} ${trimmed}`,
    isExactRootOrBody: false,
    hadBody: false,
  };
}

/**
 * Scopes document `<style>` CSS to the preview canvas while mapping `:root`, `html`, and `body`
 * rules onto `#preview-canvas` (plus `.studio-preview-host` / `.a4-sheet` for authentic backgrounds
 * and CSS variables) so real HTML document colors and surfaces render faithfully inside Notes Studio.
 */
export function scopeDocumentCssForPreview(rawCss: string, mode: 'continuous' | 'a4'): string {
  if (!rawCss || !rawCss.trim()) return '';
  let out = '';
  let i = 0;
  const len = rawCss.length;

  const skipComment = () => {
    const end = rawCss.indexOf('*/', i + 2);
    i = end === -1 ? len : end + 2;
  };

  const readBalancedBlock = (openIdx: number): number => {
    let depth = 1;
    let p = openIdx + 1;
    while (p < len && depth > 0) {
      const ch = rawCss[p];
      if (ch === '"' || ch === "'") {
        const q = ch;
        p++;
        while (p < len && rawCss[p] !== q) {
          if (rawCss[p] === '\\') p++;
          p++;
        }
      } else if (ch === '/' && rawCss[p + 1] === '*') {
        const end = rawCss.indexOf('*/', p + 2);
        p = end === -1 ? len : end + 1;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
      }
      p++;
    }
    return p;
  };

  while (i < len) {
    // Skip whitespace & comments
    while (i < len) {
      if (/\s/.test(rawCss[i])) {
        out += rawCss[i];
        i++;
      } else if (rawCss[i] === '/' && rawCss[i + 1] === '*') {
        skipComment();
      } else {
        break;
      }
    }
    if (i >= len) break;

    if (rawCss[i] === '@') {
      // Read prelude up to '{' or ';'
      let p = i;
      while (p < len && rawCss[p] !== '{' && rawCss[p] !== ';') {
        if (rawCss[p] === '"' || rawCss[p] === "'") {
          const q = rawCss[p];
          p++;
          while (p < len && rawCss[p] !== q) {
            if (rawCss[p] === '\\') p++;
            p++;
          }
        }
        p++;
      }
      if (p >= len || rawCss[p] === ';') {
        out += rawCss.slice(i, Math.min(len, p + 1));
        i = Math.min(len, p + 1);
        continue;
      }
      const prelude = rawCss.slice(i, p).trim();
      const blockEnd = readBalancedBlock(p);
      const inner = rawCss.slice(p + 1, blockEnd - 1);
      if (PASSTHROUGH_AT_RULES.test(prelude)) {
        out += `${prelude} {${inner}}\n`;
      } else if (NESTED_AT_RULES.test(prelude)) {
        out += `${prelude} {\n${scopeDocumentCssForPreview(inner, mode)}\n}\n`;
      } else {
        out += `${prelude} {${inner}}\n`;
      }
      i = blockEnd;
      continue;
    }

    // Normal rule: read selector until '{'
    let braceIdx = i;
    while (braceIdx < len && rawCss[braceIdx] !== '{') {
      if (rawCss[braceIdx] === '"' || rawCss[braceIdx] === "'") {
        const q = rawCss[braceIdx];
        braceIdx++;
        while (braceIdx < len && rawCss[braceIdx] !== q) {
          if (rawCss[braceIdx] === '\\') braceIdx++;
          braceIdx++;
        }
      } else if (rawCss[braceIdx] === '/' && rawCss[braceIdx + 1] === '*') {
        const end = rawCss.indexOf('*/', braceIdx + 2);
        braceIdx = end === -1 ? len : end + 1;
      }
      braceIdx++;
    }
    if (braceIdx >= len) break;

    const rawSelectors = rawCss.slice(i, braceIdx).trim();
    const blockEnd = readBalancedBlock(braceIdx);
    const body = rawCss.slice(braceIdx + 1, blockEnd - 1);
    i = blockEnd;

    if (!rawSelectors || !body.trim()) continue;

    const selectors = splitSelectorsTopLevel(rawSelectors);
    const canvasSelectors: string[] = [];
    let needsHostMirror = false;
    let needsA4SheetBodyMirror = false;

    for (const sel of selectors) {
      const transformed = transformSingleSelector(sel);
      canvasSelectors.push(transformed.canvasSelector);
      if (transformed.isExactRootOrBody) {
        needsHostMirror = true;
        if (mode === 'a4' && transformed.hadBody) {
          needsA4SheetBodyMirror = true;
        }
      }
    }

    if (mode === 'a4' && needsHostMirror) {
      // On #preview-canvas in A4 mode, strip body layout/background props so the outer wrapper stays neutral,
      // while keeping CSS custom properties (--*) and letting .a4-sheet receive body background/colors.
      const rootVarsOnly = filterDeclarations(body, (prop) => prop.startsWith('--'));
      if (rootVarsOnly) {
        out += `${canvasSelectors.join(', ')} { ${rootVarsOnly} }\n`;
      }
      const nonRootSelectors = canvasSelectors.filter((s) => s !== CANVAS_SCOPE);
      if (nonRootSelectors.length > 0) {
        out += `${nonRootSelectors.join(', ')} { ${body} }\n`;
      }
      if (needsA4SheetBodyMirror) {
        const sheetProps = filterDeclarations(
          body,
          (prop) =>
            prop.startsWith('--') ||
            prop.startsWith('background') ||
            prop === 'color' ||
            prop.startsWith('font') ||
            prop === 'line-height' ||
            prop === 'letter-spacing'
        );
        if (sheetProps) {
          out += `${CANVAS_SCOPE} .a4-sheet { ${sheetProps} }\n`;
        }
      }
    } else {
      out += `${canvasSelectors.join(', ')} { ${body} }\n`;
      if (needsHostMirror) {
        const hostProps = filterDeclarations(
          body,
          (prop) =>
            prop.startsWith('--') ||
            prop.startsWith('background') ||
            prop === 'color'
        );
        if (hostProps) {
          out += `${HOST_SCOPE} { ${hostProps} }\n`;
        }
      }
    }
  }

  return out;
}

export const PRINT_CODE_AND_PAGE_CSS = `
  .page-break,
  hr.page-break,
  [data-page-break="true"] {
    display: block !important;
    height: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    border: none !important;
    page-break-before: always !important;
    break-before: page !important;
  }

  .keep-together,
  [data-keep-together="true"],
  .panel,
  .def-box,
  .callout,
  .graph-card,
  figure {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
  }

  pre,
  pre code {
    font-family: 'Fira Code', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important;
    white-space: pre-wrap !important;
    word-break: break-word !important;
    overflow-wrap: anywhere !important;
    overflow-x: visible !important;
  }

  pre {
    background: #f8fafc !important;
    border: 1px solid #cbd5e1 !important;
    border-radius: 6px !important;
    padding: 9px 12px !important;
    margin: 8px 0 !important;
    font-size: 8.5pt !important;
    line-height: 1.45 !important;
    color: #0f172a !important;
    page-break-inside: auto !important;
    break-inside: auto !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
  }

  code {
    font-family: 'Fira Code', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace !important;
    font-size: 0.9em;
  }
`;
