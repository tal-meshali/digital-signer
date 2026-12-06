# Implementation plan

Goal: a simple website where an admin uploads a document, marks rectangles
where the filler should sign or type, shares a link, and receives the filled
document as a PDF by email.

## 1. First draft

- **Stack**: Node.js + Express, no front-end build step (plain HTML/CSS/ES
  modules). `pdf.js` renders pages in the browser, `pdf-lib` stamps the answers
  into the PDF on the server, `nodemailer` sends the email.
- **Storage**: SQLite database for documents, fields and submissions.
- **Admin flow**: upload PDF → editor shows pages → drag to draw rectangles →
  pick a type per rectangle (signature / text) → save → copy signing link.
- **Filler flow**: open link → type into text boxes, draw signature on a canvas
  → submit → server builds the PDF with pdf-lib standard fonts and emails it
  from `admin@visa-kal.co.il`.
- **Field positions** stored in PDF points.
- **Each document** is signed once.

## 2. Critique of the first draft

| # | Problem | Why it matters |
|---|---------|----------------|
| 1 | pdf-lib's standard fonts only cover Latin-1. | A Hebrew name typed by a filler would crash PDF generation, and the mail domain is Israeli. Hebrew also needs right-to-left ordering, which pdf-lib does not do. |
| 2 | Positions in PDF points tie the editor to one zoom level and ignore rotated pages and crop boxes. | Fields would land in the wrong place on scanned or rotated documents and on phones. |
| 3 | "Upload a document" is not only PDF. | People will upload a phone photo of a form or a Word file. |
| 4 | SQLite adds a native dependency for a handful of records. | Harder to install and deploy, with no benefit at this scale. |
| 5 | No protection on the admin pages; signing links guessable if they use sequential ids. | Anyone could upload, read signed documents, or sign someone else's. |
| 6 | Field types hard-coded in several places. | The request explicitly says more types will follow. |
| 7 | One signature per document. | A form is usually sent to many people; re-uploading and re-marking each time is tedious. |
| 8 | Email needs credentials that are not available yet. | The app must be usable and testable before they arrive, and must not lose a submission if the mail server is down. |
| 9 | Fillers are mostly on phones. | Tiny text boxes and a mouse-only signature canvas would be unusable. |
| 10 | The server trusts whatever the browser submits. | Oversized images, values for fields that do not exist, or missing required fields. |

## 3. Hosting constraint added during planning

The site should live on **GitHub Pages**, with **Firebase** for the backend.
GitHub Pages serves static files only, so the first draft's single Express
server is split in two:

| Part | Where | What it does |
|------|-------|--------------|
| `web/` | GitHub Pages | Admin site and filler page, built with Vite. Holds no secrets. |
| `functions/` | Firebase Cloud Functions | One HTTP function, `api`. Validates, builds the PDF, stores it, sends the email. |
| Records | Firestore | Documents, field positions, submissions. |
| Files | Cloud Storage | Original and signed PDFs. |
| Admin sign-in | Firebase Authentication | Email/password or Google, limited to an allow-list. |

Critique of that split, and what was decided:

- *Could the browser build the PDF and talk to Firestore directly, with no
  function at all?* No: sending email needs the mailbox password, which cannot
  be in a public site, and a filler's browser must not be trusted to produce
  the signed document. So the function is required, which means the Firebase
  project must be on the pay-as-you-go (Blaze) plan. Usage at this scale stays
  inside the free allowance.
- *Security rules are easy to get subtly wrong.* Since a function is needed
  anyway, **all** reads and writes go through it and the Firestore and Storage
  rules deny everything. There is one place where access is decided.
- *Downloading from Cloud Storage in a browser needs CORS set up on the
  bucket.* Avoided: PDFs are served by the function.
- *Word files cannot be converted without LibreOffice*, which does not run on
  Cloud Functions. Dropped; the upload accepts PDF, PNG and JPEG and tells the
  user to save Word files as PDF.

## 4. Revised plan (what is implemented)

1. **Fonts and Hebrew**: embed DejaVu Sans (Latin, Hebrew, Cyrillic, Greek)
   through `@pdf-lib/fontkit`; reorder each line with `bidi-js` and
   right-align right-to-left paragraphs. Characters the font lacks are
   replaced, not fatal.
2. **Coordinates**: every field is stored as fractions (0-1) of the page as it
   is displayed, top-left origin. One server function maps that to PDF space
   for any rotation (0/90/180/270) and crop box. Covered by unit tests.
3. **Uploads**: PDF natively; PNG/JPEG wrapped into a one-page PDF in the
   admin's browser. Password-protected and damaged PDFs are rejected with a
   clear message.
4. **Storage**: Firestore for records, Cloud Storage for PDFs, both reachable
   only by the function. An in-memory store with the same interface backs the
   unit tests.
5. **Access control**: admin routes require a Firebase ID token whose verified
   email is in `ADMIN_EMAILS`. Signing links carry a 192-bit random id. The
   admin can switch a link off.
6. **Field type registry**: one module on the server (`validate`, `draw`) and
   one in the browser (editor look, filler input) keyed by type name.
   Shipped types: `signature`, `text`, `date`, `checkbox`. Adding a type means
   adding one entry on each side.
7. **Reusable links**: a document is a template; each submission is stored
   separately with its own PDF. The dashboard lists submissions per document.
8. **Email**: SMTP settings in the function's environment, password in Secret
   Manager, sender `admin@visa-kal.co.il`. Recipients: a per-document
   notification address (defaults to the sender) and, optionally, the filler
   if they ask for a copy. The PDF is saved before any email is attempted, the
   outcome is shown on the dashboard and can be re-sent. Without SMTP settings
   everything else still works.
9. **Mobile-first filler page**: pages scale to the screen; tapping a field
   opens a full-size input or signature pad (pointer events), a progress bar
   and a "Next field" button walk through the required fields. English and
   Hebrew, chosen from the browser language.
10. **Validation**: the server re-checks every value against the saved field
    list (required, length, real PNG, size caps), upload size and page count,
    and rate-limits submissions per address.
11. **Testing**: unit tests for geometry, text layout, validation and the API;
    one end-to-end run on the Firebase emulators that drives a desktop admin
    and a phone filler through the whole flow and reads the resulting email.

## 5. Out of scope for the first version

- Several signers on one document with a signing order.
- Cryptographic (certificate-based) PDF signatures. The PDF carries a drawn
  signature image plus an audit record (time, IP, browser) kept on the server
  and in the email.
- User accounts beyond the single admin password.
