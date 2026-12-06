import bidiFactory from 'bidi-js';
import { degrees, rgb } from 'pdf-lib';

const bidi = bidiFactory();

/** Remove control characters and replace anything the font cannot draw. */
export function sanitize(text, font) {
  const supported = new Set(font.getCharacterSet());
  let out = '';
  for (const ch of String(text).normalize('NFC')) {
    const cp = ch.codePointAt(0);
    if (ch === '\n') out += ch;
    else if (ch === '\t') out += ' ';
    else if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) continue;
    // Direction marks and joiners: meaningful to bidi, invisible on paper.
    else if ((cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069)) continue;
    else out += supported.has(cp) ? ch : '?';
  }
  return out;
}

/** Is the base direction of this paragraph right-to-left? */
export function isRtl(paragraph) {
  if (!paragraph) return false;
  return (bidi.getEmbeddingLevels(paragraph).paragraphs[0]?.level ?? 0) % 2 === 1;
}

/** Convert one logical line to visual order, given its paragraph direction. */
export function toVisual(line, rtl = isRtl(line)) {
  if (!line) return '';
  const levels = bidi.getEmbeddingLevels(line, rtl ? 'rtl' : 'ltr');
  return bidi.getReorderedString(line, levels);
}

function wrapParagraph(paragraph, font, size, maxWidth) {
  const words = paragraph.split(/ +/).filter(Boolean);
  const lines = [];
  let current = '';
  const fits = (s) => font.widthOfTextAtSize(s, size) <= maxWidth;
  for (let word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (fits(candidate)) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    // A single word wider than the box: break it by characters.
    while (!fits(word) && word.length > 1) {
      let cut = word.length - 1;
      while (cut > 1 && !fits(word.slice(0, cut))) cut--;
      lines.push(word.slice(0, cut));
      word = word.slice(cut);
    }
    current = word;
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

/** Wrap into lines; each line remembers its paragraph's direction. */
export function wrapText(text, font, size, maxWidth) {
  return text.split('\n').flatMap((p) => {
    const rtl = isRtl(p);
    return wrapParagraph(p, font, size, maxWidth).map((line) => ({ text: line, rtl }));
  });
}

const LINE_HEIGHT = 1.25;

/**
 * Pick the largest font size (within limits) at which the text fits the box,
 * wrapping onto several lines when the box is tall enough.
 */
export function layoutText(text, font, boxWidth, boxHeight, opts = {}) {
  const pad = Math.min(3, boxWidth * 0.04);
  const maxWidth = Math.max(1, boxWidth - pad * 2);
  const maxSize = opts.maxSize ?? 14;
  const minSize = opts.minSize ?? 5;
  let size = Math.max(minSize, Math.min(maxSize, boxHeight * 0.68));
  let lines;
  for (;;) {
    lines = wrapText(text, font, size, maxWidth);
    const tooTall = lines.length * size * LINE_HEIGHT > boxHeight + 0.01 && lines.length > 1;
    const tooWide = lines.some((l) => font.widthOfTextAtSize(l.text, size) > maxWidth + 0.01);
    if ((!tooTall && !tooWide) || size <= minSize) break;
    size = Math.max(minSize, size - 0.5);
  }
  // Still too tall at the minimum size: keep what fits.
  const maxLines = Math.max(1, Math.floor((boxHeight + 0.01) / (size * LINE_HEIGHT)));
  if (lines.length > maxLines) lines = lines.slice(0, maxLines);
  return { size, lines, pad, lineHeight: size * LINE_HEIGHT };
}

/** Draw text inside a field frame (see geometry.fieldFrame). */
export function drawTextInFrame(page, frame, rawText, font, opts = {}) {
  const text = sanitize(rawText, font).trim();
  if (!text) return;
  const { size, lines, pad, lineHeight } = layoutText(text, font, frame.width, frame.height, opts);
  const blockHeight = lines.length * lineHeight;
  // Single line: centre vertically. Several lines: start from the top.
  const startTop = lines.length === 1 ? (frame.height - lineHeight) / 2 : Math.max(0, Math.min(pad, frame.height - blockHeight));
  const ascent = font.heightAtSize(size, { descender: false });
  lines.forEach(({ text: logical, rtl }, i) => {
    const visual = toVisual(logical, rtl);
    const width = font.widthOfTextAtSize(visual, size);
    const align = opts.align || (rtl ? 'right' : 'left');
    let offsetX = pad;
    if (align === 'right') offsetX = frame.width - pad - width;
    else if (align === 'center') offsetX = (frame.width - width) / 2;
    const u = frame.left + Math.max(0, offsetX);
    const v = frame.top + startTop + i * lineHeight + (lineHeight - size) / 2 + ascent * 0.92;
    const p = frame.place(u, v);
    page.drawText(visual, {
      x: p.x,
      y: p.y,
      size,
      font,
      color: rgb(0.05, 0.05, 0.2),
      rotate: degrees(frame.rotation),
    });
  });
}
