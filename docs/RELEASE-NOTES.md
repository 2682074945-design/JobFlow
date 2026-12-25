# JobFlow — English release candidate notes

This candidate is prepared from the latest local JobFlow work, not from the older public baseline `2a66d32` (2026-12-23). It is a local candidate: nothing has been committed, pushed, published, or changed on GitHub.

## What is in this candidate

### English release presentation

- Fully rewritten English `README.md` with the first screen positioning, **Try the demo**, **Get started**, a no-code walkthrough, local Windows/macOS startup, troubleshooting, backups, optional model/cost and data-sharing notes, English screenshots, and a developer section.
- English **release notes** (this page), **GitHub About** text and topics, and **image captions and alt text** in `docs/GITHUB-ABOUT.md`.
- Release images in `assets/github/`: the accepted Chinese v2 demo images (hero banner, social preview, workflow diagram, and six feature screenshots) are used directly, per the owner’s latest instruction; README captions and alt text are English. The English demo itself renders English labels.
- English-named launchers `start-jobflow.command` (macOS) and `start-jobflow.bat` (Windows); the original launchers remain untouched.

### GitHub Pages demo: English default, Chinese preserved

- `npm run build:demo` now produces `docs/` as the **English default demo** and preserves the original Chinese demo at `docs/zh/`.
- The English demo has its own English sample dataset (`examples/demo-data.en.json`, generated from the original Chinese dataset with a traceable mapping), English UI text, English simulated AI outputs, English date formatting, and an English default greeting template.
- A **Chinese** link in the top bar switches to `/zh/`; the Chinese demo has an **English** link back. `docs/zh/` uses the original Chinese interface, original Chinese demo data, and original Chinese model/business logic.
- English demo resources live in `scripts/en/` (`ui-map.json`, `translator.js`, `lang-switch.js`, `demo-en.css`); the local Chinese workbench does not load them.
- English demo layout fixes: wider application board cards on desktop (three columns, two rows) and normal Latin word spacing in the resume preview/summary; these are gated to the English demo only.

### Product changes carried over from the accepted local work

The candidate syncs the accepted Web, extension, package, server, and test changes by whitelist. It includes:

- Resume center: import (PDF/DOCX/TXT/Markdown and pasted text), layout and A4 preview, photo handling, resume versions grouped by role, default resume selection, direct/side-by-side editing, AI optimization preview/apply, portfolio links, and continuous draft editing with undo/redo, protections, and revision conflict handling.
- Resume professional actions and local deterministic rules; portfolio links are stored as real PDF hyperlinks in print/export.
- Jobs center: job capture, parsing, match analysis, tailored resume generation, and greeting generation with templates, read-only preview, confirmed generation, and undo.
- Mock interview flow: role/resume-based questions, structured memory and follow-up limits, completion vs performance scoring, five dimension scores, evidence quotes, retry/practice separation, and reverse-question records.
- Interview review, application board, analytics, and settings improvements included in the accepted local work.
- Accepted extension, server, package, and test updates (including acceptance, API, unit, E2E, and extension tests).
- Excluded by design: the two dirty demo JSON files and four screenshots in the main working tree were not copied; generated `docs/` was not copied; no real data, `.env`, `settings.json`, credentials, or personal resumes were read or included.

## Verification summary

Verified locally during preparation (Node.js 24.24.0, macOS, local mock mode only):

- `npm test` — **393 passed, 0 failed, 0 skipped**.
- `npm run check` — passed; scanned **349 text files**, 0 issues.
- `npm run test:clean-install` — **7/7** smoke checks passed (clean copy, `npm install`, start on a random loopback port with temp data, health/state/home/job/analytics requests).
- English GitHub Pages demo E2E (`E2E_ONLY=en-demo`) — **13/13** steps passed, including `/JobFlow/` sub-path serving, first screen, eight routes with no remaining Chinese text, job analysis/greeting, English JD parse and add job, application creation, resume edit/save, one-page English PDF export, mock interview answer/report, review detail, reset demo data, language switch to the Chinese demo and back, mobile widths 320/375/768/1280 with no horizontal overflow, and request audit (170 same-origin requests, 0 external, 0 `/api/`, 0 missing files).
- Preserved Chinese demo E2E (`E2E_ONLY=demo`, serving `docs/zh/`) — **18/18** steps passed, including upload, add job, greeting, application stage change, persistence, deep links, and request audit (171 same-origin requests, 0 external, 0 `/api/`).
- Job/resume E2E regression (`E2E_ONLY=job-resumes`) — **20/20** steps passed (10 local-server + 10 browser-mock).
- Acceptance self-check (`tests/acceptance/run-selfcheck.mjs`) — **65/65** passed (fixtures, legacy API, resume API, skill API, greeting API, draft engine, skill rules, links/pagination, greeting template, and 22 E2E checks; 0 pending, 0 blocked).
- Extension test (`tests/extension/run.mjs`) — **12/12** passed on isolated loopback ports with temporary data and local stub model.
- English demo audit — main routes, core flows, modals, deep resume/AI/link panels, legacy and new interview reports, greeting template parsing/preview, and a 123-control click sweep were checked; the last sweep found one untranslated `aria-label` on a newly added editable line, which was fixed and rechecked. No page/console errors remained in the audited paths.
- `/JobFlow/` sub-path simulation — 177 same-origin requests, 0 external, 0 failures, 0 console/page errors; hash routes, language switch, and widths 320/375/768/1280/1440 show no horizontal overflow.
- English resume PDF export — one page, English text, no Chinese characters.
- macOS launcher — `start-jobflow.command` started a local server on an independent test port with a temporary data directory and answered `/api/health` and `/` (HTTP 200).

Not verified in this preparation:

- Live model providers, vision/image recognition, latency, quality, and billing (external model calls were prohibited).
- Real Windows startup on a Windows machine (launchers and steps are included; only macOS was executed here).
- Loading the unpacked Chrome extension in a real browser profile against a real recruitment site.
- Actual GitHub Pages deployment from the repository (only a local `/JobFlow/` sub-path simulation was run).
- Native print dialog and OS font substitution for the resume print flow (PDF generation and text extraction were checked locally).

## Known limitations

- The local workbench UI and the browser extension UI remain Chinese; only the GitHub Pages demo defaults to English, with the original Chinese demo preserved.
- Some pre-loaded sample mock interview reports use an older scoring layout and display a **Legacy scoring** note; new mock interviews use the current scoring/report flow.
- Legacy Chinese maintainer docs (`docs/USAGE.md`, `docs/DEPLOY.md`, `docs/ARCHITECTURE.md`, `docs/TEST-REPORT.md`) and the extension README/UI remain in Chinese. If the public repository must be entirely English, they need a separate translation pass.
- Publishing requires owner action: commit, push, GitHub Pages redeploy, and social preview upload. The public repository and demo are still at the older baseline until then.

## Compatibility and privacy

- `schemaVersion` remains `2`; the Chinese workbench and its model/business logic are not replaced.
- All sample data is fictional. The demo stores changes only in browser `localStorage`; the local app stores data in `data/` on this computer and binds to `127.0.0.1`.
- No automatic sending, applying, or messaging exists. Greeting generation and application stages are local records only.
- License: MIT.
