// Builds a small two-page agreement used by the end-to-end test.
import { createRequire } from 'node:module';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

export async function samplePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.1, 0.15);
  const text = (page, s, x, y, size = 11, f = font) => page.drawText(s, { x, y, size, font: f, color: ink });
  const line = (page, x1, x2, y) => page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 0.8, color: ink });

  const p1 = doc.addPage([595.28, 841.89]);
  text(p1, 'Service Agreement', 60, 770, 22, bold);
  text(p1, 'This agreement is made between Visa-Kal Ltd. and the customer named below.', 60, 735);
  text(p1, 'Full name:', 60, 680);
  line(p1, 130, 380, 677);
  text(p1, 'ID number:', 60, 645);
  line(p1, 130, 380, 642);
  text(p1, 'Address:', 60, 610);
  p1.drawRectangle({ x: 130, y: 540, width: 400, height: 62, borderColor: ink, borderWidth: 0.8 });
  const body = [
    '1. The customer asks Visa-Kal to handle the visa application on their behalf.',
    '2. The customer confirms that all the details provided are true and complete.',
    '3. Fees are payable in advance and are not refundable once the application is filed.',
  ];
  body.forEach((s, i) => text(p1, s, 60, 490 - i * 22));
  p1.drawRectangle({ x: 60, y: 392, width: 12, height: 12, borderColor: ink, borderWidth: 0.8 });
  text(p1, 'I have read and accept the terms above.', 80, 394);

  const p2 = doc.addPage([595.28, 841.89]);
  text(p2, 'Signature page', 60, 770, 16, bold);
  text(p2, 'Date:', 60, 700);
  line(p2, 100, 230, 697);
  text(p2, 'Signature:', 60, 640);
  line(p2, 130, 380, 610);
  return Buffer.from(await doc.save());
}
