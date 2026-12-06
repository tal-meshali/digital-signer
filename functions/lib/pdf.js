import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { fieldFrame } from './geometry.js';
import { fieldTypes } from './fieldTypes.js';

export const MAX_PAGES = 100;

let fontBytesPromise;
function loadFontBytes() {
  fontBytesPromise ??= readFile(new URL('../assets/DejaVuSans.ttf', import.meta.url));
  return fontBytesPromise;
}

/**
 * Embed the text font so that glyphs are placed exactly in the order given.
 *
 * Text reaches the font already in visual order (see text.js). Left alone,
 * fontkit detects Hebrew or Arabic and reverses the glyphs itself, which
 * would flip right-to-left text a second time and print it backwards. Forcing
 * its layout direction to left-to-right turns that off.
 */
export async function embedTextFont(pdf) {
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await loadFontBytes(), { subset: true });
  const inner = font.embedder.font;
  const layout = inner.layout.bind(inner);
  inner.layout = (text, features) => layout(text, features, undefined, undefined, 'ltr');
  return font;
}

/** Check that an upload is a PDF we can work with. Returns its page count. */
export async function inspectPdf(bytes) {
  if (bytes.length < 5 || bytes.subarray(0, 1024).indexOf('%PDF-') === -1) {
    throw Object.assign(new Error('This file is not a PDF.'), { code: 'not_pdf' });
  }
  let pageCount;
  try {
    const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
    pageCount = pdf.getPageCount();
    pdf.getPages().forEach((p) => p.getCropBox());
  } catch (err) {
    if (/encrypted/i.test(String(err?.message))) {
      throw Object.assign(new Error('This PDF is password-protected. Remove the protection and upload it again.'), { code: 'pdf_protected' });
    }
    throw Object.assign(new Error('This PDF could not be read. It may be damaged.'), { code: 'pdf_damaged' });
  }
  if (pageCount < 1) throw Object.assign(new Error('This PDF has no pages.'), { code: 'pdf_damaged' });
  if (pageCount > MAX_PAGES) throw Object.assign(new Error(`This PDF has more than ${MAX_PAGES} pages.`), { code: 'pdf_too_many_pages' });
  return { pageCount };
}

/**
 * Stamp validated values into the original PDF.
 * `values` is the Map produced by validateSubmission.
 */
export async function fillPdf(originalBytes, fields, values, meta = {}) {
  const pdf = await PDFDocument.load(originalBytes, { updateMetadata: false });
  let font;
  const getFont = async () => (font ??= await embedTextFont(pdf));
  const pages = pdf.getPages();

  for (const field of fields) {
    if (!values.has(field.id)) continue;
    const page = pages[field.page];
    const type = fieldTypes[field.type];
    if (!page || !type) continue;
    const frame = fieldFrame(page, field);
    const needsFont = field.type === 'text' || field.type === 'date';
    await type.draw({ pdf, page, frame, field, font: needsFont ? await getFont() : undefined }, values.get(field.id));
  }

  // Flatten existing interactive form fields so the result cannot be edited
  // in a PDF viewer. Not every PDF survives flattening; the stamp is what
  // matters, so carry on if it fails.
  try {
    const form = pdf.getForm();
    if (form.getFields().length) form.flatten();
  } catch {
    /* keep the document as it is */
  }

  if (meta.title) pdf.setTitle(meta.title);
  pdf.setProducer('Digital Signer');
  pdf.setModificationDate(new Date());
  return Buffer.from(await pdf.save());
}
