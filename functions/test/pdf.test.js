import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { readFile } from 'node:fs/promises';
import { validateFieldDefinitions, validateSubmission } from '../lib/fieldTypes.js';
import { embedTextFont, fillPdf, inspectPdf } from '../lib/pdf.js';
import { isRtl, layoutText, sanitize, toVisual } from '../lib/text.js';
import { makePdf, signatureDataUrl } from './helpers.js';

const fields = [
  { id: 'sig', type: 'signature', page: 0, x: 0.1, y: 0.7, w: 0.3, h: 0.08, label: 'Signature', required: true },
  { id: 'name', type: 'text', page: 0, x: 0.1, y: 0.2, w: 0.4, h: 0.04, label: 'Full name', required: true },
  { id: 'date', type: 'date', page: 1, x: 0.1, y: 0.2, w: 0.2, h: 0.03, label: 'Date', required: false },
  { id: 'agree', type: 'checkbox', page: 1, x: 0.5, y: 0.2, w: 0.04, h: 0.03, label: 'I agree', required: true },
];

async function loadFont() {
  return embedTextFont(await PDFDocument.create());
}

/** The characters a string is actually drawn as, left to right on the page. */
function drawnOrder(font, text) {
  return font.embedder.font
    .layout(text)
    .glyphs.map((g) => String.fromCodePoint(...g.codePoints))
    .join('');
}

test('Hebrew is drawn right to left, with numbers and Latin kept readable', async () => {
  const font = await loadFont();
  // Reading the drawn glyphs from the right edge must give back the original.
  const reversed = (s) => [...s].reverse().join('');
  for (const hebrew of ['שלום', 'דנה לוי', 'רחוב הרצל']) {
    assert.equal(reversed(drawnOrder(font, toVisual(hebrew))), hebrew);
  }
  // Mixed text: Hebrew runs right to left, digits and Latin stay left to right.
  assert.equal(drawnOrder(font, toVisual('רחוב הרצל 12, דירה 4')), '4 הריד ,12 לצרה בוחר');
  assert.equal(drawnOrder(font, toVisual('טל (Tal) 123')), '123 (Tal) לט');
  assert.equal(drawnOrder(font, toVisual('Dana 123')), 'Dana 123');
  // A font left to its own devices flips Hebrew back; guard against a
  // dependency update quietly undoing the fix.
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const plain = await doc.embedFont(await readFile(new URL('../assets/DejaVuSans.ttf', import.meta.url)));
  assert.equal(drawnOrder(plain, 'םולש'), 'שלום', 'fontkit still reorders on its own, so the override is needed');
});

test('inspectPdf accepts a PDF and rejects other files', async () => {
  assert.deepEqual(await inspectPdf(await makePdf({ pages: 3 })), { pageCount: 3 });
  await assert.rejects(inspectPdf(Buffer.from('hello, I am a text file')), /not a PDF/);
  await assert.rejects(inspectPdf(Buffer.from('%PDF-1.7 garbage')), /could not be read/);
});

test('field definitions are validated', () => {
  assert.equal(validateFieldDefinitions(fields, 2).length, 4);
  assert.throws(() => validateFieldDefinitions([{ ...fields[0], type: 'nope' }], 2), /unknown field type/);
  assert.throws(() => validateFieldDefinitions([{ ...fields[0], page: 5 }], 2), /page/);
  assert.throws(() => validateFieldDefinitions([{ ...fields[0], x: 0.9, w: 0.5 }], 2), /size/);
  assert.throws(() => validateFieldDefinitions([fields[0], fields[0]], 2), /id/);
});

test('submissions are validated against the field list', () => {
  const good = { sig: signatureDataUrl(), name: 'Dana Levi', agree: true, extra: 'ignored' };
  const { values, summary } = validateSubmission(fields, good);
  assert.deepEqual([...values.keys()], ['sig', 'name', 'agree']);
  assert.deepEqual(summary.map((s) => s.value), ['[signed]', 'Dana Levi', 'yes']);

  assert.throws(() => validateSubmission(fields, { ...good, name: '   ' }), /Full name.*required/);
  // An unticked checkbox is a valid "no", even on a required field.
  for (const agree of [false, undefined, null]) {
    const unticked = validateSubmission(fields, { ...good, agree });
    assert.equal(unticked.values.get('agree'), false);
    assert.deepEqual(unticked.summary.find((s) => s.label === 'I agree'), { label: 'I agree', type: 'checkbox', value: 'no' });
  }
  assert.throws(() => validateSubmission(fields, { ...good, agree: 'yes' }), /I agree.*invalid checkbox/);
  assert.throws(() => validateSubmission(fields, { ...good, sig: 'data:image/png;base64,AAAA' }), /signature/);
  assert.throws(() => validateSubmission(fields, { ...good, sig: 'javascript:alert(1)' }), /signature/);
  assert.throws(() => validateSubmission(fields, { ...good, date: '2026-02-31' }), /date/);
  assert.equal(validateSubmission(fields, { ...good, date: '2026-12-06' }).values.get('date'), '06/12/2026');
});

test('fillPdf stamps every value and keeps the page count', async () => {
  for (const rotation of [0, 90, 180, 270]) {
    const original = await makePdf({ pages: 2, rotation });
    const { values } = validateSubmission(fields, {
      sig: signatureDataUrl(),
      name: 'טל משעלי (Tal) 123',
      date: '2026-12-06',
      agree: true,
    });
    const out = await fillPdf(original, fields, values, { title: 'Agreement' });
    const pdf = await PDFDocument.load(out);
    assert.equal(pdf.getPageCount(), 2);
    assert.equal(pdf.getTitle(), 'Agreement');
    assert.ok(out.length > original.length + 1000, 'content was added');
  }
});

test('text handling: unsupported characters, direction, wrapping', async () => {
  const font = await loadFont();
  assert.equal(sanitize('a\u0000b\tc中', font), 'ab c?');
  assert.equal(isRtl('שלום world'), true);
  assert.equal(isRtl('hello שלום'), false);
  assert.equal(toVisual('abc', false), 'abc');
  assert.equal(toVisual('שלום', true), 'םולש');
  const single = layoutText('short', font, 200, 20);
  assert.equal(single.lines.length, 1);
  const wrapped = layoutText('one two three four five six seven eight nine ten', font, 80, 100);
  assert.ok(wrapped.lines.length > 1);
  for (const line of wrapped.lines) assert.ok(font.widthOfTextAtSize(line.text, wrapped.size) <= 80);
  const squeezed = layoutText('a very long value in a tiny box that cannot fit', font, 60, 12);
  assert.ok(squeezed.lines.length * squeezed.lineHeight <= 12.5);
});
