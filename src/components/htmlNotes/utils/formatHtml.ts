/**
 * Format and prettify HTML code with clean 2-space indentation while keeping
 * inline phrasing tags (<span>, <strong>, <em>, <code>, <a>, math wrappers)
 * on the same line and preserving <pre>, <code>, <style>, <script> verbatim.
 */
const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'del',
  'dfn', 'em', 'i', 'ins', 'kbd', 'label', 'mark', 'q', 'rp', 'rt', 'ruby',
  's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr'
]);

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr', '!doctype'
]);

export function formatHtmlCode(html: string): string {
  if (!html || typeof html !== 'string') return '';

  // 1. Preserve <pre>, standalone <code>, <style>, <script>, and HTML comments verbatim
  const preservedBlocks: string[] = [];
  const placeholderPrefix = '___PRESERVED_HTML_BLOCK_';

  let sanitized = html.replace(/<(pre|style|script)(?:\s[^>]*)?>[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi, (match) => {
    const idx = preservedBlocks.length;
    preservedBlocks.push(match);
    return `\n${placeholderPrefix}${idx}___\n`;
  });

  // Preserve inline phrasing tags as atomic text spans so text spacing isn't broken by newlines
  const inlineBlocks: string[] = [];
  const inlinePrefix = '___INLINE_HTML_SPAN_';
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    sanitized = sanitized.replace(
      /<(span|strong|b|em|i|u|s|code|a|sub|sup|kbd|mark|small|abbr)(?:\s[^>]*)?>(?:(?!<\/?\1\b)[\s\S])*?<\/\1>/gi,
      (match) => {
        changed = true;
        const idx = inlineBlocks.length;
        inlineBlocks.push(match);
        return `${inlinePrefix}${idx}___`;
      }
    );
    if (!changed) break;
  }

  // 2. Break only around structural/block tags
  sanitized = sanitized
    .replace(/>\s+</g, '><')
    .replace(/<(\/?[a-zA-Z0-9_!:-][^>]*)>/g, (fullTag, inner) => {
      const tagMatch = inner.match(/^\/?([a-zA-Z0-9_!:-]+)/);
      const tagName = tagMatch ? tagMatch[1].toLowerCase() : '';
      if (INLINE_TAGS.has(tagName) && tagName !== 'br') {
        return fullTag;
      }
      return `\n${fullTag}\n`;
    });

  const lines = sanitized.split('\n').map((l) => l.trim()).filter(Boolean);
  let indentLevel = 0;
  const indentStr = '  ';
  const formattedLines: string[] = [];

  for (const line of lines) {
    if (!line) continue;

    if (line.startsWith(placeholderPrefix)) {
      formattedLines.push(indentStr.repeat(indentLevel) + line);
      continue;
    }

    const isClosing = /^<\/[a-zA-Z0-9_-]+>/.test(line);
    const tagNameMatch = line.match(/^<([a-zA-Z0-9_!:-]+)/);
    const tagName = tagNameMatch ? tagNameMatch[1].toLowerCase() : '';
    const isVoid = VOID_TAGS.has(tagName) || line.endsWith('/>');
    const isComment = /^<!--[\s\S]*?-->$/.test(line);
    const isOpening =
      !isClosing &&
      !isVoid &&
      !isComment &&
      /^<[a-zA-Z0-9_:-]+/.test(line) &&
      !INLINE_TAGS.has(tagName);

    if (isClosing && !INLINE_TAGS.has(tagName)) {
      indentLevel = Math.max(0, indentLevel - 1);
    }

    formattedLines.push(indentStr.repeat(indentLevel) + line);

    if (isOpening) {
      indentLevel++;
    }
  }

  // Preserve short inline-content leaf blocks (<p>, <h1-h6>, <li>, <td|th>, <figcaption>, <title>) on one line
  // when they contain no nested block tags or newlines, keeping inline phrasing tags intact with their text.
  let result = formattedLines.join('\n');
  result = result.replace(
    /^([ \t]*)<(p|h[1-6]|li|td|th|figcaption|caption|title|summary)(\b[^>]*)>\n[ \t]*([^\n<]+(?:___INLINE_HTML_SPAN_\d+___[^\n<]*)*)\n[ \t]*<\/\2>$/gmi,
    '$1<$2$3>$4</$2>'
  );

  // Restore inline spans in reverse order (to resolve nested spans cleanly)
  for (let idx = inlineBlocks.length - 1; idx >= 0; idx--) {
    result = result.replace(`${inlinePrefix}${idx}___`, inlineBlocks[idx]);
  }

  // Restore preserved block tags (<pre>, <style>, <script>, comments)
  for (let idx = 0; idx < preservedBlocks.length; idx++) {
    result = result.replace(`${placeholderPrefix}${idx}___`, preservedBlocks[idx]);
  }

  return result.trim();
}
