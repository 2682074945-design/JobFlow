<p align="center">
  <img src="assets/github/hero-banner.png" alt="JobFlow — AI job search workbench: jobs, resumes, applications, and mock interviews" width="100%" />
</p>

# JobFlow

JobFlow is an open-source job search tool that helps you tailor your resume to each role, track applications, and practice interviews. Keep your experience library, resume versions, job notes, application progress, mock interviews, and interview reviews in one place on your own computer.

<p align="center">
  <a href="https://2682074945-design.github.io/JobFlow/"><strong>Try the demo</strong></a>
  &nbsp;·&nbsp;
  <a href="#get-started"><strong>Get started</strong></a>
  &nbsp;·&nbsp;
  <a href="#screenshots"><strong>Screenshots</strong></a>
  &nbsp;·&nbsp;
  <a href="#for-developers"><strong>For developers</strong></a>
</p>

> **Try the demo with sample data. No installation or API key required.** The GitHub Pages demo runs in your browser with fictional sample data and **simulated AI**; it makes no external network requests and cannot call a real model.

> **About this version.** The GitHub Pages demo defaults to English. A **Chinese** switch in the top bar opens the original Chinese demo. The local workbench keeps its existing Chinese interface and existing Chinese AI behavior; the English demo is the English-language tour of the same screens and flows. Any demo data, names, companies, schools, and numbers are fictional.

---

## Try the demo

Open **<https://2682074945-design.github.io/JobFlow/>** in a modern browser (Chrome, Edge, Safari, or Firefox). No install, account, or model key is needed.

- The demo uses **fictional sample data** and **simulated AI** that runs inside your browser. It makes no external network requests and cannot call a real model.
- Your changes are saved in this browser only. Use **Settings → Reset demo data** to restore the sample data, or clear site data in your browser.
- **Do not enter real personal information, real resumes, or real company data in the public demo.** Use the fictional sample data, or make up clearly fictional test text.
- If the live page still shows the older Chinese build, the English demo has not been redeployed yet. Follow the local steps below to open this candidate build.

### A no-code walkthrough

This short tour uses only the English demo. It takes about five minutes. All names, companies, and numbers are fictional.

#### 1. Open a sample job and read the match suggestions

1. On the **Dashboard**, click **Jobs** in the left sidebar.
2. The sample job **AI Product Manager** at **Chengguang Intelligent Technology Co., Ltd.** is selected. On the right, find **Match analysis** with a score of **86**, then **Matched strengths**, **Gaps to close**, and **Suggested actions**.
3. Click **AI Match Analysis**.
   **Expected:** a short **Match analysis complete** message appears and the analysis is refreshed with the built-in simulated AI.
4. Under **Greeting message**, click **Generate greeting**.
   **Expected:** a greeting appears, and the job is marked **Greeting sent** (this is a workbench label only; nothing is sent). The message is not sent anywhere; copy it and send it yourself if you use the local app.
5. To try a read-only preview instead, open **Greeting template**, keep the default template selected, and click **Preview greeting (read-only)**.
   **Expected:** a preview beginning “Hello! I am Lin Xiaoman…” appears and the job status does not change.

#### 2. Prepare a resume

1. Click **Resume** in the left sidebar. The left side shows **Resume preview** (an A4 page); the right side shows **Side-by-side editor**.
2. Click the **Basic info** tab in the right editor and change **Target role / Current title** to `AI Product Manager` (or edit any field).
   **Expected:** the status changes from **Draft · Saved** to **Draft · Unsaved**.
3. Click **Save experience library**.
   **Expected:** a toast says **Experience library saved**, and the status returns to **Draft · Saved**.
4. Click **Export PDF / print**.
   **Expected:** your browser’s print dialog opens with a one-page English A4 resume. Choose “Save as PDF” to save a copy. (The generated PDF was checked locally: one page, English text.)
5. Optional: click **AI Optimization**, then **Conservative** or **Strategic**.
   **Expected:** a before/after comparison appears with **Apply to current draft (unsaved)**, **Save as optimized version**, and **Discard result**. In the demo this uses offline local rules, not a real model. Click **Discard result** if you want to keep the sample unchanged.
6. Optional import: click **Paste text instead**, paste a fictional plain-text resume into the box, and click **Parse and fill experience library**.
   **Expected:** a parsing summary and any “Local parsing notes” appear, and the parsed fields fill the draft. Click **Save experience library** to keep them.

#### 3. Record an application

All four sample jobs already have applications, so add one clearly fictional job first.

1. Click **Jobs** in the sidebar. Under **Add job**, paste this fictional description into **Job description (JD)**:

   ```text
   Job title: Data Product Manager
   Company: Example Cloud Labs
   Location: Shenzhen
   Salary: 25k-35k
   Responsibilities:
   1. Own the analytics dashboard roadmap and define product metrics.
   2. Work with engineers to ship data features.
   Requirements:
   1. 3+ years of product experience.
   2. Strong SQL and data analysis skills.
   ```

2. Click **AI Parse JD**.
   **Expected:** the title, company, location, salary, keywords, skills, responsibilities, and requirements fields fill in, and a message confirms **JD parsing complete. Check or edit, then save.**
3. Click **Save job**.
   **Expected:** a **Job saved** toast appears and the job list shows 5 jobs.
4. Click **Applications** in the sidebar, then **New application**.
5. Choose **Example Cloud Labs · Data Product Manager**, optionally add a short note such as `Applied via referral` (fictional), and click **Create application**.
   **Expected:** an **Application created** toast appears and a new card appears in the **To apply** column.
6. Optional: use the card’s stage dropdown to move the application forward. Choosing **Resume sent** asks you to link a resume and records a snapshot of that resume. Nothing is sent automatically.

#### 4. Practice a mock interview

1. Click **Mock interview** in the sidebar.
2. Click **Start mock interview** to begin a new session with the default settings, or click **Continue** on the in-progress sample session.
   **Expected:** the interview room shows a question, a **Your answer** box, and buttons **Skip this question**, **Submit answer**, and **Finish interview and generate report**.
3. Type a short fictional answer and click **Submit answer**.
   **Expected:** your answer, a score, and feedback appear in **Interview record**.
4. Click **Finish interview and generate report**. In the **Finish interview** dialog, click **Finish and generate report**.
   **Expected:** a report shows **Overall score**, **Completion**, the five dimensions (**Content relevance**, **Structure**, **Evidence**, **Depth**, **Clarity**), and per-question feedback.
5. You can also click **View report** on a completed row in **History**. Some pre-loaded sample reports were created with an older scoring layout and show a **Legacy scoring** note; this is expected for those sample rows.

#### 5. Reset the demo

1. Click **Settings** in the sidebar.
2. Under **Data management**, click **Reset demo data**.
3. In the dialog, click **Reset and reload**.
   **Expected:** the page reloads and restores the original sample data and dashboard counts.

The **Chinese** link in the top bar opens the Chinese demo at `/zh/`; its **English** link returns to the English demo.

---

## Get started

### What you need

- A computer running Windows 10/11 or macOS.
- [Node.js](https://nodejs.org/) **18 or newer** (includes npm). This candidate was run with Node.js 24.24.0 on macOS.
- A modern browser.
- Internet access for the first dependency download (`npm install`). After that, the local app and mock mode work offline. A real model provider is optional and needs internet access.
- No database, Python, WeChat account, or browser extension is required for the core workbench.


### Download and unzip

1. Open the repository: **<https://github.com/2682074945-design/JobFlow>**.
2. Click the green **Code** button, then **Download ZIP**.
   - If you prefer Git: `git clone https://github.com/2682074945-design/JobFlow.git`
3. Unzip the downloaded file. On Windows, right-click the ZIP and choose **Extract All…**; on macOS, double-click the ZIP.
4. Open the unzipped folder. You should see `package.json`, `README.md`, `start-jobflow.bat`, and `start-jobflow.command` at the top level. Do not run the app from inside the ZIP preview.

### Start on Windows

1. Install Node.js 18 or newer from <https://nodejs.org/> (choose the LTS installer). Close and reopen any terminal after installing.
2. Open the JobFlow folder and double-click **`start-jobflow.bat`**.
   - A terminal window opens, installs dependencies on first run, and starts the local server.
   - Keep the terminal window open while you use JobFlow. Press `Ctrl+C` in it to stop.
3. Your browser should open **<http://127.0.0.1:4173/>**. If it does not, type that address into your browser.

Manual alternative (PowerShell or Command Prompt in the JobFlow folder):

```bat
npm install
npm start
```

### Start on macOS

1. Install Node.js 18 or newer from <https://nodejs.org/>.
2. Open the JobFlow folder and double-click **`start-jobflow.command`**.
   - If macOS says the file cannot be opened because it is from an unidentified developer, right-click (or Control-click) the file, choose **Open**, and confirm. You can also run `bash start-jobflow.command` in Terminal from the folder.
   - Keep the Terminal window open while you use JobFlow. Press `Ctrl+C` to stop.
3. Your browser should open **<http://127.0.0.1:4173/>**. If it does not, open that address manually.

Manual alternative (Terminal in the JobFlow folder):

```bash
npm install
npm start
```

If you downloaded the ZIP, macOS may remove the executable bit from `.command` files. Running `bash start-jobflow.command` avoids that problem.

### What you should see

The terminal prints a local address such as **`http://127.0.0.1:4173`** and a ready message, then opens your browser. The server listens on `127.0.0.1` only (this computer). A browser tab opens the untouched local workbench, which keeps its existing Chinese interface; the local app does not load the English demo translator. The same screens and data model are shown in English in the GitHub Pages demo above.

The macOS launcher was run locally during preparation. The Windows batch launcher uses the same `npm start` command but was not executed on a Windows machine in that environment; if it does not start, use the manual `npm start` commands above and the Troubleshooting section.

Your data is written to the `data/` folder inside the JobFlow folder. The service and browser talk only to `127.0.0.1`; nothing is exposed to your local network.

### Troubleshooting

- **`node` or `npm` is not recognized (Windows) / `command not found` (macOS).** Node.js is not installed or the terminal was opened before installation. Install Node.js 18+ and reopen the terminal. Check with `node -v` and `npm -v`.
- **The first start takes a while or says dependencies are being installed.** The launcher runs `npm install` the first time. Wait for it to finish. If it fails, check your internet connection or proxy, then run `npm install` manually in the folder.
- **Port 4173 is already in use.** Start on another local port, for example:

  ```bash
  PORT=4174 npm start
  ```

  On Windows PowerShell:

  ```powershell
  $env:PORT=4174; npm start
  ```

  Then open `http://127.0.0.1:4174/`.
- **The browser does not open automatically.** Open the address printed in the terminal yourself.
- **The page is blank or behaves oddly.** Refresh once; if needed stop the server (`Ctrl+C`), start it again, and hard-refresh the browser. Make sure you opened `http://127.0.0.1:<port>/`, not a file path.
- **`start-jobflow.command` will not open on macOS.** Right-click → **Open**, or run `bash start-jobflow.command` in Terminal.
- **`start-jobflow.bat` closes immediately on Windows.** Open Command Prompt in the JobFlow folder and run `npm start` to see the error message; the batch file pauses on error, so check that you extracted the whole folder.
- **A resume upload fails.** Local deployment supports PDF, Word `.docx`, TXT, and Markdown. Image resumes (JPG/PNG/WebP) require a configured vision model in live mode. Scanned PDFs without selectable text also need a vision model or pasted text. In the static demo, use **Paste text instead** with `.txt`/`.md` or pasted text.
- **The model test fails.** Check the provider key, base URL, and model names. Without a key the app stays in mock mode, which is expected.

### Back up, export, and move your data

- In the app, open **Settings → Data management → Export backup** to download a JSON backup. Use **Import backup** to restore it; the app keeps a safety backup of current data before importing, and invalid files do not overwrite existing data.
- You can also stop the app and copy the whole `data/` folder to another drive or computer. Keep backups private: they contain your job search data.
- The local `data/` folder, `.env` files, and local settings files are ignored by Git and must not be committed or shared.

### Optional AI models, sent data, and costs

JobFlow works without any model provider: when no key is configured, AI actions use deterministic local mock results. This is the only mode verified for the English demo and this candidate build. A real model requires your own provider key.

- **Option A — Qwen (DashScope) key.** In the local app, open **Settings**, enter your Alibaba Cloud Bailian / DashScope key, and click **Save settings**, then **Test connection**. You can also copy `.env.example` to `.env` and set `QWEN_API_KEY` (and optionally `QWEN_BASE_URL`, `QWEN_TEXT_MODEL`, `QWEN_VISION_MODEL`) before starting.
- **Option B — another OpenAI-compatible endpoint.** Under **Advanced: API base URL and model names**, enter the provider’s base URL and model name. The endpoint must support `POST {baseUrl}/chat/completions` with a bearer key.
- **Where the key is stored.** The key is saved on your computer (`data/settings.json` with restricted permissions) or read from environment variables. The browser API returns only a masked value, and exported backups do not include the key.
- **What may be sent to the provider.** No external request is made until you trigger an AI feature in live mode. When you do, the app sends what that action needs: your experience library or current resume content; the current job description or job details; the interview question and your answer; a review transcript; and the prompt for that action. It does not send unrelated data. Treat anything you paste into those fields as data that may be sent to your chosen provider. Images/screenshots are sent only when you use image recognition with a vision model.
- **Costs.** JobFlow is free and open source under the MIT License. Model providers bill you directly under their own pricing and terms; this project has no billing system and does not control provider charges. Prices vary by provider, model, image/vision use, and volume. Check the provider’s current pricing before enabling a paid key. Live model behavior, image recognition, and costs were not tested in this preparation because external model calls were not allowed.
- **Nothing is sent to recruiters automatically.** JobFlow never auto-sends messages, resumes, or applications. Greeting generation only creates text and marks a local status; you copy it and send it manually on the recruitment site. The optional browser extension only reads the visible page when you click its button and never auto-submits or sends messages.

### Using JobFlow alongside manual applications

JobFlow is a planning and record-keeping tool, not an auto-apply bot. Use it to prepare your resume, review job requirements, draft a greeting, track each application stage, practice interviews, and review real interviews. Then apply, send messages, and upload resumes yourself on the recruitment site. The board’s “Resume sent” stage stores a snapshot for your records only.

---

## Screenshots

All screenshots below are the accepted Chinese v2 demo images with fictional sample data. No real personal data is shown. The English GitHub Pages demo shows the same screens and flows with English labels; the original Chinese demo remains available at `/zh/`.

![JobFlow workflow: capture jobs, tailor resume and greeting, track applications, practice interviews, and review](assets/github/workflow-diagram.png)

*Workflow overview: from job capture to resume and greeting preparation, application tracking, mock interviews, and review.*

### Job analysis

![JobFlow Jobs page showing AI Product Manager sample job, match score 86, matched strengths, gaps, and suggested actions](assets/github/feature-job-analysis.png)

*Open a saved job to see the match analysis, matched strengths, gaps to close, and suggested actions.*

### Resume editor

![JobFlow Resume page with an A4 resume preview on the left and the side-by-side editor on the right](assets/github/feature-resume-editor.png)

*The Resume page pairs an A4 preview with the side-by-side editor. Save the experience library, or export/print a one-page resume.*

### Greeting message

![JobFlow greeting message and template panel with a generated greeting and controls for preview, direct generation, and templates](assets/github/feature-greeting-pitch.png)

*Generate or preview a greeting from a template and your profile. Nothing is sent automatically; the workbench only records a label you can undo.*

### Application board

![JobFlow Applications board showing applications grouped by stage with resume snapshots and interview rounds](assets/github/feature-application-board.png)

*Track each application by stage. Marking Resume sent can lock the exact resume snapshot used for that application.*

### Mock interview

![JobFlow mock interview report showing overall score, completion, five dimensions, and per-question feedback](assets/github/feature-mock-interview.png)

*Practice with role and resume questions, get per-question feedback, and review an overall report with five dimensions.*

### Job search analytics

![JobFlow Analytics page showing the application funnel, weekly report, suggested actions, application tracks, and resume version results](assets/github/feature-job-analytics.png)

*Review the application funnel, weekly summary, suggested actions, application tracks, and resume version results.*

Image files for GitHub are in [`assets/github/`](assets/github/). The **social preview** image (`assets/github/social-preview.png`, 1280×640) is for GitHub repository settings, not the README body.

---

## For developers

Requirements: Node.js 18+ (verified locally with Node.js 24.24.0), npm, and Chrome/Edge if you run the browser end-to-end tests with `playwright-core`.

```bash
npm install            # install runtime and test dependencies
npm start              # start local server and open http://127.0.0.1:4173
npm run dev            # start local server without opening a browser
npm test               # unit + API tests (temporary data, mock AI, no paid model calls)
npm run build:demo     # build the English demo in docs/ and the Chinese demo in docs/zh/
npm run check          # secret, local-path, phone-number, and demo-link checks
npm run test:clean-install  # copy the release files to a temp dir, npm install, start, smoke test
npm run test:e2e       # browser E2E (local workbench + Chinese demo); needs Chrome/Edge
E2E_ONLY=en-demo npm run test:e2e  # English Pages demo, including /JobFlow/ sub-path checks
```

Useful layout:

- `web/` — local workbench front end (original Chinese UI). `web/lib/mock-backend.js` also powers the static demo.
- `server/` and `packages/` — local Node server, parsers, AI/mock layers, domain logic.
- `examples/demo-data.json` — original Chinese demo data; `examples/demo-data.en.json` — English demo data.
- `scripts/en/` — English demo resources: `ui-map.json`, `translator.js`, `lang-switch.js`, and `demo-en.css`.
- `docs/` — generated GitHub Pages output. **Do not edit files in `docs/` by hand.** Edit `web/` or `examples/`, then run `npm run build:demo`.
- `docs/zh/` — the preserved Chinese demo generated by `build:demo`.
- `apps/extension/` — optional Chrome Manifest V3 extension. It is independent of the web app and loads from `apps/extension/`.
- `docs/DEVELOPMENT.md` — maintenance notes, demo/translation workflow, and release checklist.
- `docs/RELEASE-NOTES.md` — release notes for this candidate.
- `docs/GITHUB-ABOUT.md` — repository description, topics, social preview steps, and image alt text.
- `docs/RELEASE-NOTES.md` — what changed in this English release candidate and what was verified.

Maintenance in short:

1. Change product code under `web/`, `server/`, `packages/`, `apps/extension/`, and tests under `tests/`.
2. Keep the local Chinese workbench working; any English-only demo helper is gated behind the demo flag or lives in `scripts/en/`.
3. If you change demo text or UI text, update `scripts/en/ui-map.json` (or the special rules in `scripts/en/translator.js`), rebuild with `npm run build:demo`, and re-run the English demo audit/E2E checks.
4. Run `npm test`, `npm run check`, `npm run test:clean-install`, and the relevant E2E suites before publishing.
5. Verify the built site under a `/JobFlow/` sub-path, not only at `/`, before publishing to GitHub Pages.

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for details.

---

## Privacy and data

- **Local by default.** The local server binds to `127.0.0.1`; data lives in `data/` (or `JOBFLOW_DATA_DIR`). Nothing is sent anywhere unless you configure a model and trigger an AI action.
- **Demo is browser-local.** The GitHub Pages demo stores its changes in browser `localStorage` and sends no API requests. Clearing site data or using **Settings → Reset demo data** removes them.
- **Fictional sample data.** All names, companies, schools, email addresses, phone numbers, and metrics in the demo, tests, and docs are fictional.
- **No secrets in this repository.** Do not commit `.env`, `data/`, local settings, API keys, or real resumes. `npm run check` guards against common mistakes.
- **License.** MIT. See [LICENSE](LICENSE).
