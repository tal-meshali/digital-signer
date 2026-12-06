# Digital Signer

Upload a document, mark where people should sign or type, share a link, and
get the filled document back as a PDF by email.

| Mark the fields | Fill on a phone | Sign |
|---|---|---|
| ![Editor](docs/screenshots/editor.png) | ![Filler page](docs/screenshots/filler.png) | ![Signature pad](docs/screenshots/signature.png) |

## How it works

1. **Admin** signs in, uploads a PDF (or a PNG/JPEG scan), and draws
   rectangles on the pages: signature, text, date or checkbox.
2. The admin copies the **signing link** or emails it from the app. The link
   can be used by any number of people; each one produces a separate signed
   copy.
3. The **filler** opens the link on any device, taps each field to type or
   draw, and presses *Sign and send*.
4. The backend stamps the answers into the PDF, stores it, and **emails** it
   from `admin@visa-kal.co.il` to the document owner, plus a copy to the
   filler if they asked for one.

The whole site, admin and filler side, is available in **Hebrew and English**
(right-to-left in Hebrew). It follows the browser language and has a switch in
the top bar. Emails follow suit: the invitation uses the language picked when
sending it, the filler's copy uses the language they signed in, and the
owner's notification uses `MAIL_LANG` (Hebrew by default).

## Layout

| Folder | What | Runs on |
|---|---|---|
| `web/` | Admin site (`index.html`) and filler page (`sign.html`) | GitHub Pages |
| `functions/` | The `api` function: validation, PDF, storage, email | Firebase Cloud Functions |
| `e2e/` | End-to-end test on the Firebase emulators | local |
| `docs/PLAN.md` | The plan, its critique and the revisions | |

Firestore and Cloud Storage are closed to browsers (`firestore.rules`,
`storage.rules`); only the function reads and writes them.

## Setup

You need a Firebase project on the **Blaze** (pay-as-you-go) plan, because
Cloud Functions require it. Expected usage fits in the free allowance.

### 1. Firebase project

In the [Firebase console](https://console.firebase.google.com):

1. Create a project and upgrade it to Blaze.
2. **Build → Firestore Database → Create database** (production mode, a
   European location).
3. **Build → Storage → Get started.**
4. **Build → Authentication → Sign-in method**: enable *Email/Password*
   and/or *Google*. If you use email/password, add the admin user under
   *Users*.
5. **Authentication → Settings → Authorized domains**: add
   `<your-github-username>.github.io`.
6. **Project settings → General → Your apps → Web app**: register an app and
   copy its config into `web/src/config.js`.

### 2. Backend

```bash
npm install
npm --prefix functions install
npx firebase login
npx firebase use <project-id>

cp functions/.env.example functions/.env      # then edit it
npx firebase functions:secrets:set SMTP_PASS  # mailbox password; type "unset" if you do not have it yet

npm run deploy:backend
```

`functions/.env` holds who may sign in (`ADMIN_EMAILS`) and the outgoing mail
server of the `admin@visa-kal.co.il` mailbox (`SMTP_HOST`, `SMTP_PORT`,
`SMTP_USER`). Until `SMTP_HOST` is set, signed documents are stored and
downloadable but not emailed; the dashboard says so, and any submission can be
emailed later with *Send again*.

### 3. Site

In the GitHub repository: **Settings → Pages → Source: GitHub Actions**.
Every push to `main` then runs the tests, builds `web/` and publishes it
(`.github/workflows/pages.yml`).

## Run it on your computer

No Firebase project is needed for this. You need Node.js 20 or newer and Java
(for the Firebase emulators).

```bash
npm run setup   # once: installs everything
npm run local   # starts the emulators and the site
```

Open http://localhost:5173 and sign in with `admin@visa-kal.co.il` /
`local-admin-1234`. Everything works except email; signed PDFs can be
downloaded from the page. Data is cleared when you stop it.

## Development

```bash
npm run emulators   # Firebase emulators only
npm run dev         # site on http://localhost:5173, talking to the emulators

npm test            # backend unit tests
npm run test:e2e    # full flow in a browser, on the emulators
npm run video       # records e2e/out/create-template.webm, a walkthrough of creating a template
```

The end-to-end test and the video need Playwright:
`npm i -D playwright && npx playwright install chromium`.

## Adding a field type

Field types live in two small registries with the same keys:

- `web/src/fieldTypes.js`: toolbar name and icon, default size, how a filler
  enters the value and how it is shown on the page.
- `functions/lib/fieldTypes.js`: how the value is validated and drawn into the
  PDF.

Add one entry to each and the editor, the filler page and the PDF pick it up.

## Limits and notes

- Uploads: PDF, PNG, JPEG, up to 20 MB and 100 pages. Save Word files as PDF
  first. Password-protected PDFs are rejected.
- Signatures are drawn images stamped into the PDF, with the time, IP address
  and browser recorded alongside. They are not certificate-based digital
  signatures.
- Text is drawn with DejaVu Sans (see `functions/assets/DejaVu-LICENSE.txt`),
  which covers Latin, Hebrew, Cyrillic and Greek.
