import { CopyFormat, ParsedVariable } from '../types/workspace';
import {
  ensureImagesLoaded,
  extractLocalImageIds,
  getCachedImage,
  isSafeImageDataUrl,
  isSafeLocalImageId,
} from './mediaStore';

const VARIABLE_REGEX = /\{\{\s*([a-zA-Z0-9_.\- ]+?)(?:\|([^}]*))?\s*\}\}/g;
// Supports balanced single-level parentheses inside URLs (e.g. Wikipedia or img_(1).png)
const BALANCED_URL_PATTERN = '(?:[^()\\s\\n]+|\\([^()\\s\\n]*\\))+';
const MARKDOWN_IMAGE_REGEX = new RegExp(
  `!\\[([^\\]]*)\\]\\((${BALANCED_URL_PATTERN})\\)`,
  'g'
);
const MARKDOWN_LINK_REGEX = new RegExp(
  `\\[([^\\]]+)\\]\\((${BALANCED_URL_PATTERN})\\)`,
  'g'
);
const STANDALONE_IMAGE_LINE_REGEX = new RegExp(
  `^\\s*!\\[([^\\]]*)\\]\\((${BALANCED_URL_PATTERN})\\)\\s*$`
);

export interface MarkdownRenderOptions {
  highlightVariables?: boolean;
  resolveLocalImage?: (id: string) => string | null;
}

export type ResolvedImageSource =
  | { status: 'ok'; src: string; isLocal: boolean; localId?: string }
  | { status: 'missing-local'; localId: string; isLocal: true }
  | { status: 'invalid' };

export type RenderedMarkdownSegment =
  | { type: 'markdown'; content: string }
  | { type: 'image'; alt: string; rawSrc: string };

/**
 * Extracts unique {{variable}} or {{variable|default}} tokens in order of first appearance.
 */
export function extractVariables(content: string): ParsedVariable[] {
  const seen = new Set<string>();
  const result: ParsedVariable[] = [];
  const regex = new RegExp(VARIABLE_REGEX.source, 'g');
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    const name = match[1].trim();
    const defaultValue = match[2] !== undefined ? match[2].trim() : '';
    if (!seen.has(name)) {
      seen.add(name);
      result.push({
        raw: match[0],
        name,
        defaultValue,
      });
    }
  }

  return result;
}

/**
 * Substitutes {{variable}} tokens with provided values (or default if value is empty/missing).
 */
export function substituteVariables(
  content: string,
  values: Record<string, string>,
  fallbackToDefault = true
): string {
  return content.replace(VARIABLE_REGEX, (full, rawName: string, rawDefault?: string) => {
    const name = rawName.trim();
    const provided = values[name];
    if (provided !== undefined && provided.length > 0) {
      return provided;
    }
    if (fallbackToDefault && rawDefault !== undefined && rawDefault.trim().length > 0) {
      return rawDefault.trim();
    }
    return full;
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUrl(url: string): string {
  const trimmed = url.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('mailto:')
  ) {
    return escapeHtml(trimmed);
  }
  return '#';
}

/**
 * Strictly validates and resolves an image URL from Markdown:
 * - Allows https:// and http:// URLs
 * - Resolves local-img://img_... references via resolveLocalImage (accepting only safe raster data URLs)
 * - Rejects javascript:, data:image/svg+xml, file:, and other unsafe schemes
 */
export function resolveMarkdownImageSrc(
  rawUrl: string,
  resolveLocalImage?: (id: string) => string | null
): ResolvedImageSource {
  const trimmed = rawUrl.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!trimmed) {
    return { status: 'invalid' };
  }

  if (trimmed.startsWith('local-img://')) {
    const localId = trimmed.slice('local-img://'.length);
    if (!isSafeLocalImageId(localId)) {
      return { status: 'invalid' };
    }
    const resolved = resolveLocalImage ? resolveLocalImage(localId) : null;
    if (resolved && isSafeImageDataUrl(resolved)) {
      return { status: 'ok', src: resolved, isLocal: true, localId };
    }
    return { status: 'missing-local', localId, isLocal: true };
  }

  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    return { status: 'ok', src: trimmed, isLocal: false };
  }

  return { status: 'invalid' };
}

/**
 * Splits Markdown into alternating prose segments and standalone image blocks while
 * respecting fenced code blocks so preview panes can render interactive image cards.
 */
export function splitMarkdownForPreview(markdown: string): RenderedMarkdownSegment[] {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const segments: RenderedMarkdownSegment[] = [];
  let buffer: string[] = [];
  let inCodeFence = false;

  const flushBuffer = () => {
    if (buffer.length === 0) return;
    const joined = buffer.join('\n');
    if (joined.trim().length > 0) {
      segments.push({ type: 'markdown', content: joined });
    }
    buffer = [];
  };

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      inCodeFence = !inCodeFence;
      buffer.push(line);
      continue;
    }

    if (!inCodeFence) {
      const imageMatch = line.match(STANDALONE_IMAGE_LINE_REGEX);
      if (imageMatch) {
        flushBuffer();
        segments.push({
          type: 'image',
          alt: imageMatch[1].trim(),
          rawSrc: imageMatch[2].trim(),
        });
        continue;
      }
    }

    buffer.push(line);
  }

  flushBuffer();
  return segments;
}

interface InlineContext {
  options: MarkdownRenderOptions;
  store: string[];
}

interface InlinePassFlags {
  allowCode: boolean;
  allowImages: boolean;
  allowLinks: boolean;
  allowUnderline: boolean;
}

function stashToken(ctx: InlineContext, html: string): string {
  const idx = ctx.store.length;
  ctx.store.push(html);
  return `\uE000PH${idx}\uE001`;
}

function restoreTokens(text: string, store: string[]): string {
  let result = text;
  for (let pass = 0; pass < 10; pass++) {
    if (!result.includes('\uE000PH')) break;
    result = result.replace(/\uE000PH(\d+)\uE001/g, (_m, idx: string) => {
      const val = store[Number(idx)];
      return val !== undefined ? val : '';
    });
  }
  return result;
}

function formatInlineInternal(
  text: string,
  ctx: InlineContext,
  flags: InlinePassFlags
): string {
  let working = text;

  // 1. Extract inline code first so all syntax inside backticks remains literal
  if (flags.allowCode) {
    working = working.replace(/`([^`\n]+)`/g, (_m, code: string) =>
      stashToken(ctx, `<code>${escapeHtml(code)}</code>`)
    );
  }

  // 2. Extract Markdown images ![alt](url) BEFORE links [label](url)
  if (flags.allowImages) {
    working = working.replace(
      new RegExp(MARKDOWN_IMAGE_REGEX.source, 'g'),
      (full, rawAlt: string, rawUrl: string) => {
        const resolved = resolveMarkdownImageSrc(rawUrl, ctx.options.resolveLocalImage);
        const cleanAlt = rawAlt.trim() || 'Screenshot';

        if (resolved.status === 'ok') {
          return stashToken(
            ctx,
            `<img src="${escapeHtml(resolved.src)}" alt="${escapeHtml(cleanAlt)}" class="notely-inline-img" referrerpolicy="no-referrer" style="max-width:100%;height:auto;border-radius:6px;display:block;margin:8px 0;" />`
          );
        }

        if (resolved.status === 'missing-local') {
          return stashToken(
            ctx,
            `<span class="notely-img-missing-inline">[Screenshot unavailable on this device: ${escapeHtml(cleanAlt)}]</span>`
          );
        }

        return full;
      }
    );
  }

  // 3. Extract Markdown links [label](url), recursively formatting inline styles inside labels
  if (flags.allowLinks) {
    working = working.replace(
      new RegExp(MARKDOWN_LINK_REGEX.source, 'g'),
      (_m, label: string, url: string) => {
        const safeUrl = sanitizeUrl(url);
        const formattedLabel = formatInlineInternal(label, ctx, {
          allowCode: false,
          allowImages: false,
          allowLinks: false,
          allowUnderline: flags.allowUnderline,
        });
        return stashToken(
          ctx,
          `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${formattedLabel}</a>`
        );
      }
    );
  }

  // 4. Extract strictly balanced attribute-free <u>...</u> tags from innermost outward
  if (flags.allowUnderline) {
    const underlinePattern = /<u>((?:(?!<\/?u>)[\s\S])+?)<\/u>/gi;
    for (let depth = 0; depth < 6; depth++) {
      let replaced = false;
      working = working.replace(underlinePattern, (_m, inner: string) => {
        replaced = true;
        const formattedInner = formatInlineInternal(inner, ctx, {
          allowCode: false,
          allowImages: false,
          allowLinks: false,
          allowUnderline: false,
        });
        return stashToken(ctx, `<u>${formattedInner}</u>`);
      });
      if (!replaced) break;
    }
  }

  // 5. Extract variable tokens if highlighting for preview
  if (ctx.options.highlightVariables) {
    working = working.replace(VARIABLE_REGEX, (full) =>
      stashToken(ctx, `<span class="var-token">${escapeHtml(full)}</span>`)
    );
  }

  // 6. Escape all remaining untrusted HTML (blocks <script>, <u onclick=...>, etc.)
  working = escapeHtml(working);

  // 7. Apply emphasis & strikethrough with nested support and non-space guards
  // Bold + Italic (***text***)
  working = working.replace(
    /(?<!\*)\*\*\*(?!\s)((?:(?!\*\*\*)[\s\S])+?)(?<!\s)\*\*\*(?!\*)/g,
    '<strong><em>$1</em></strong>'
  );
  // Bold (**text**) — allows single *italic* inside **bold**
  working = working.replace(
    /(?<!\*)\*\*(?!\s)((?:(?!\*\*)[\s\S])+?)(?<!\s)\*\*(?!\*)/g,
    '<strong>$1</strong>'
  );
  // Double-underscore Bold (__text__) with word/punctuation/entity boundary guards
  working = working.replace(
    /(^|[\s([{"'.,!?;:\uE000-\uE001>])__(?!\s)((?:(?!__)[\s\S])+?)(?<!\s)__(?=$|[\s)\]}"'.,!?;:&\uE000-\uE001<])/g,
    '$1<strong>$2</strong>'
  );
  // Italic (*text*) — guards against math like "2 * 3 * 4"
  working = working.replace(
    /(?<!\*)\*(?!\s)([^*]+?)(?<!\s)\*(?!\*)/g,
    '<em>$1</em>'
  );
  // Underscore Italic (_text_) — protects snake_case while allowing (_italic_) and "_quoted_"
  working = working.replace(
    /(^|[\s([{"';:>])_(?!\s)([^_]+?)(?<!\s)_(?=$|[\s)\]}"'.,!?;:&<])/g,
    '$1<em>$2</em>'
  );
  // Strikethrough (~~text~~)
  working = working.replace(
    /~~(?!\s)((?:(?!~~)[\s\S])+?)(?<!\s)~~/g,
    '<s>$1</s>'
  );

  // 8. Convert soft line breaks within multi-line paragraphs/underlines/bold blocks
  working = working.replace(/\n/g, '<br />');

  return working;
}

function formatInlineMarkdown(text: string, options: MarkdownRenderOptions): string {
  const ctx: InlineContext = {
    options,
    store: [],
  };
  const formatted = formatInlineInternal(text, ctx, {
    allowCode: true,
    allowImages: true,
    allowLinks: true,
    allowUnderline: true,
  });
  return restoreTokens(formatted, ctx.store);
}

/**
 * Compiles Markdown to clean semantic HTML suitable for previewing and pasting into
 * Outlook, Gmail, Microsoft Teams, Slack, Zendesk, and documentation editors.
 */
export function markdownToHtml(markdown: string, options?: MarkdownRenderOptions): string {
  const renderOptions: MarkdownRenderOptions = {
    highlightVariables: options?.highlightVariables ?? false,
    resolveLocalImage: options?.resolveLocalImage,
  };
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const htmlBlocks: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (line.trim() === '') {
      i++;
      continue;
    }

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) {
        i++;
      }
      htmlBlocks.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      htmlBlocks.push('<hr />');
      i++;
      continue;
    }

    // Standalone image line
    if (STANDALONE_IMAGE_LINE_REGEX.test(line)) {
      const renderedImage = formatInlineMarkdown(line.trim(), renderOptions);
      htmlBlocks.push(`<p>${renderedImage}</p>`);
      i++;
      continue;
    }

    // Headings (# through ######)
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(headingMatch[1].length, 6);
      const content = formatInlineMarkdown(headingMatch[2].trim(), renderOptions);
      htmlBlocks.push(`<h${level}>${content}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote (formatted as a joined block so multi-line bold/underline works across > lines)
    if (line.trim().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const quoteHtml = formatInlineMarkdown(quoteLines.join('\n'), renderOptions);
      htmlBlocks.push(`<blockquote><p>${quoteHtml}</p></blockquote>`);
      continue;
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*[-*+]\s+/, '');
        items.push(`<li>${formatInlineMarkdown(itemText, renderOptions)}</li>`);
        i++;
      }
      htmlBlocks.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push(`<li>${formatInlineMarkdown(itemText, renderOptions)}</li>`);
        i++;
      }
      htmlBlocks.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (formatted as a joined block so multi-line bold/italic/underline works cleanly)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !/^\s*([-*_])\1{2,}\s*$/.test(lines[i]) &&
      !STANDALONE_IMAGE_LINE_REGEX.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith('>') &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    const paraHtml = formatInlineMarkdown(paraLines.join('\n'), renderOptions);
    htmlBlocks.push(`<p>${paraHtml}</p>`);
  }

  return htmlBlocks.join('\n');
}

/**
 * Strips Markdown formatting, <u> tags, and image tokens into clean, readable plain text
 * for text/plain clipboard fallback and snippet list previews while keeping code literal.
 */
export function markdownToPlainText(markdown: string): string {
  const protectedBlocks: string[] = [];
  const stashPlain = (literal: string): string => {
    const idx = protectedBlocks.length;
    protectedBlocks.push(literal);
    return `\uE000PT${idx}\uE001`;
  };

  let working = markdown.replace(/\r\n/g, '\n');

  // Protect fenced code blocks first so inner markdown/tags stay intact
  working = working.replace(/```[^\n]*\n([\s\S]*?)```/g, (_m, code: string) =>
    stashPlain(code.trimEnd())
  );

  // Protect inline code spans so inner markdown/tags stay intact
  working = working.replace(/`([^`\n]+)`/g, (_m, code: string) => stashPlain(code));

  working = working
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/^\s*([-*_])\1{2,}\s*$/gm, '---')
    .replace(
      new RegExp(MARKDOWN_IMAGE_REGEX.source, 'g'),
      (_m, alt: string) => (alt.trim() ? `[Image: ${alt.trim()}]` : '[Image]')
    )
    .replace(
      new RegExp(MARKDOWN_LINK_REGEX.source, 'g'),
      (_m, label: string, url: string) =>
        label.trim() === url.trim() ? url.trim() : `${label} (${url})`
    )
    .replace(/<\/?u>/gi, '')
    .replace(/(?<!\*)\*\*\*(?!\s)((?:(?!\*\*\*)[\s\S])+?)(?<!\s)\*\*\*(?!\*)/g, '$1')
    .replace(/(?<!\*)\*\*(?!\s)((?:(?!\*\*)[\s\S])+?)(?<!\s)\*\*(?!\*)/g, '$1')
    .replace(
      /(^|[\s([{"'.,!?;:\uE000-\uE001])__(?!\s)((?:(?!__)[\s\S])+?)(?<!\s)__(?=$|[\s)\]}"'.,!?;:\uE000-\uE001])/g,
      '$1$2'
    )
    .replace(/(?<!\*)\*(?!\s)([^*]+?)(?<!\s)\*(?!\*)/g, '$1')
    .replace(
      /(^|[\s([{"'])_(?!\s)([^_]+?)(?<!\s)_(?=$|[\s)\]}"'.,!?;:])/g,
      '$1$2'
    )
    .replace(/~~(?!\s)((?:(?!~~)[\s\S])+?)(?<!\s)~~/g, '$1');

  // Restore protected code literals
  working = working.replace(/\uE000PT(\d+)\uE001/g, (_m, idx: string) => {
    const val = protectedBlocks[Number(idx)];
    return val !== undefined ? val : '';
  });

  return working.trim();
}

/**
 * Fallback rich copy using a temporary off-screen element + Selection/execCommand.
 */
function legacyRichCopy(html: string, plainText: string): boolean {
  const container = document.createElement('div');
  container.setAttribute('contenteditable', 'true');
  container.style.position = 'fixed';
  container.style.left = '-9999px';
  container.style.top = '0';
  container.style.opacity = '0';
  container.innerHTML = html;

  const handleCopy = (e: ClipboardEvent) => {
    if (e.clipboardData) {
      e.preventDefault();
      e.clipboardData.setData('text/html', html);
      e.clipboardData.setData('text/plain', plainText);
    }
  };

  document.body.appendChild(container);
  document.addEventListener('copy', handleCopy);

  let copied = false;
  try {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(container);
    selection?.removeAllRanges();
    selection?.addRange(range);
    copied = document.execCommand('copy');
    selection?.removeAllRanges();
  } catch {
    copied = false;
  } finally {
    document.removeEventListener('copy', handleCopy);
    document.body.removeChild(container);
  }

  return copied;
}

function legacyPlainCopy(text: string): boolean {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return copied;
}

/**
 * Copies template content in the requested format:
 * - 'rich': Writes both text/html (with resolved inline screenshots + underline) and text/plain
 * - 'plain': Strips Markdown syntax and copies clean plain text
 * - 'markdown': Copies exact raw Markdown source
 */
export async function copyTemplateToClipboard(
  content: string,
  format: CopyFormat = 'rich'
): Promise<{ success: boolean; actualFormat: CopyFormat }> {
  const plainText = format === 'markdown' ? content : markdownToPlainText(content);

  let wrappedHtml: string | undefined;
  if (format === 'rich') {
    const localIds = extractLocalImageIds(content);
    if (localIds.length > 0) {
      await ensureImagesLoaded(localIds);
    }
    wrappedHtml = `<div>${markdownToHtml(content, {
      highlightVariables: false,
      resolveLocalImage: (id) => getCachedImage(id)?.dataUrl ?? null,
    })}</div>`;
  }

  // Native Windows desktop clipboard (zero browser permission prompts, full HTML + text fidelity)
  if (window.fluentDesktop?.isElectron) {
    const ok = await window.fluentDesktop.writeClipboard({
      format,
      html: wrappedHtml,
      text: plainText,
    });
    if (ok) {
      return { success: true, actualFormat: format };
    }
  }

  if (format === 'markdown') {
    try {
      await navigator.clipboard.writeText(content);
      return { success: true, actualFormat: 'markdown' };
    } catch {
      const ok = legacyPlainCopy(content);
      return { success: ok, actualFormat: 'markdown' };
    }
  }

  if (format === 'plain') {
    try {
      await navigator.clipboard.writeText(plainText);
      return { success: true, actualFormat: 'plain' };
    } catch {
      const ok = legacyPlainCopy(plainText);
      return { success: ok, actualFormat: 'plain' };
    }
  }

  // Format-preserving rich copy (text/html + text/plain)
  if (wrappedHtml && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      const item = new ClipboardItem({
        'text/html': new Blob([wrappedHtml], { type: 'text/html' }),
        'text/plain': new Blob([plainText], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      return { success: true, actualFormat: 'rich' };
    } catch {
      // Fall through to legacy rich copy
    }
  }

  if (wrappedHtml && legacyRichCopy(wrappedHtml, plainText)) {
    return { success: true, actualFormat: 'rich' };
  }

  // Final fallback to plain text
  try {
    await navigator.clipboard.writeText(plainText);
    return { success: true, actualFormat: 'plain' };
  } catch {
    const ok = legacyPlainCopy(plainText);
    return { success: ok, actualFormat: 'plain' };
  }
}

/**
 * Generates a single-line clean preview string for list rows.
 */
export function getSnippetPreview(markdown: string, maxLength = 120): string {
  const plain = markdownToPlainText(markdown).replace(/\s+/g, ' ').trim();
  if (plain.length <= maxLength) return plain;
  return `${plain.slice(0, maxLength - 1).trimEnd()}…`;
}
