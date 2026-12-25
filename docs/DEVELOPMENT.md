# Development and maintenance

This page covers local development, rebuilding the demo, keeping the English demo in sync, tests, and the release checklist. For end-user instructions, read the [README](../README.md).

## Requirements

- Node.js 18 or newer (verified locally with Node.js 24.24.0).
- npm (included with Node.js).
- Google Chrome or Microsoft Edge for the browser E2E suites (`playwright-core` uses an installed browser; it does not download a browser by default).

## Install and run

```bash
npm install
npm run dev          # local server only, no browser auto-open
npm start            # local server + open http://127.0.0.1:4173
```

The local server binds to `127.0.0.1`. Set `PORT` to use another local port and `JOBFLOW_DATA_DIR` to keep data outside the repository:

```bash
PORT=4174 JOBFLOW_DATA_DIR="$PWD/.local/data" npm run dev
```

Do not commit `data/`, `.env`, `.env.*` (except `.env.example`), local settings, or real resumes.

## Project layout

| Path | Purpose |
| --- | --- |
| `web/` | Local workbench front end (original Chinese UI). Shared by local mode and the static demo. |
| `server/` | Local HTTP server, API routes, parsers, store. |
| `packages/` | Domain logic, mock/live AI client, resume/job/interview modules. |
| `apps/extension/` | Optional Chrome Manifest V3 extension. Independent of the web app. |
| `examples/demo-data.json` | Original Chinese demo dataset (fictional). |
| `examples/demo-data.en.json` | English demo dataset generated from the Chinese dataset with `scripts/en/demo-data-map.json` (fictional). |
| `scripts/en/` | English demo resources: `ui-map.json`, `translator.js`, `lang-switch.js`, and `demo-en.css`. |
| `scripts/build-demo.mjs` | Builds `docs/` (English default) and `docs/zh/` (preserved Chinese demo). |
| `docs/` | Generated GitHub Pages output. Never edit by hand. |
| `tests/` | Unit/API tests, E2E scripts, acceptance fixtures and extension tests. |

## How the bilingual demo works

- `web/` remains the single Chinese workbench source. The local app does not load the English translator.
- `npm run build:demo` copies `web/**` to both `docs/` and `docs/zh/`.
- `docs/index.html` loads `i18n-en.js` (generated from `scripts/en/ui-map.json` + `scripts/en/translator.js`) and `lang-switch.js`. The translator rewrites rendered DOM text, form values, placeholders, titles, and aria labels using a pattern map; special rules in `translator.js` handle dynamic mock output and dates.
- `docs/demo-data.json` is copied from `examples/demo-data.en.json`; `docs/zh/demo-data.json` is copied from `examples/demo-data.json`.
- `docs/zh/` keeps the original Chinese interface and data with an **English** link back to `/`.
- The demo stays static: no `/api/` calls and no external requests. Local mock mode and the demo never call a paid model.
- English-only demo helpers in product code are gated by `globalThis.__JOBFLOW_EN__ === true`, which is set only by the English demo translator; Node tests and the Chinese workbench leave it unset.

### Updating English demo text

1. Change the Chinese text in `web/` or the demo data as needed.
2. Run `npm run build:demo`.
3. Open the English demo (or run `E2E_ONLY=en-demo npm run test:e2e`) and check for untranslated Chinese. The translator logs `[i18n] untranslated: …` in the console and exposes missing entries in `window.__JF_MISSING__`.
4. Add the missing pattern to `scripts/en/ui-map.json` (pattern keys use `{1}`, `{2}` placeholders for Latin/digit tokens as produced by the tokenizer in `translator.js`), or add a special rule in `scripts/en/translator.js` for dynamic prose.
5. Rebuild with `npm run build:demo` and rerun the English demo audit/E2E.

### Updating English demo data

Edit `scripts/en/demo-data-map.json` (Chinese source string → English string), then regenerate `examples/demo-data.en.json` from `examples/demo-data.json`:

```bash
node -e "
const fs=require('fs');
const orig=JSON.parse(fs.readFileSync('examples/demo-data.json','utf8'));
const map=JSON.parse(fs.readFileSync('scripts/en/demo-data-map.json','utf8'));
const tr=(x)=>Array.isArray(x)?x.map(tr):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).map(([k,v])=>[k,tr(v)])):(typeof x==='string'?(map[x]??x):x);
const en=tr(orig);
const titles={summary:'Summary',experience:'Experience',project:'Projects',education:'Education',skills:'Skills'};
en.profile.sectionTitles=titles;
for (const r of en.resumes||[]) if (r.content) r.content.sectionTitles=titles;
fs.writeFileSync('examples/demo-data.en.json', JSON.stringify(en,null,2));
"
```

Keep all sample names, companies, emails, phone numbers, and metrics fictional. Do not copy real resumes or personal data into the repository.

## Release images

`assets/github/` contains the accepted Chinese v2 demo images (9 PNGs: hero banner, social preview, workflow diagram, and six feature screenshots). The README uses them with English captions and alt text. Do not overlay English text on Chinese screenshots to pretend they are English UI; the English demo shows the same screens in English. `social-preview.png` (1280×640) is uploaded separately in GitHub repository settings, not embedded in the README.

## Tests and checks

```bash
npm test
npm run check
npm run test:clean-install
npm run test:e2e
E2E_ONLY=en-demo npm run test:e2e
```

- `npm test` runs unit and API tests using temporary data directories and mock AI.
- `npm run check` scans tracked/untracked text files for secret patterns, local absolute paths, non-fictional phone numbers, required files, and external asset links in `docs/index.html`.
- `npm run test:clean-install` copies the release files to a temp directory, runs `npm install`, starts the server on a random loopback port with a temp data dir, and runs API smoke checks.
- `npm run test:e2e` runs browser scenarios: local workbench, resume import, split editor, dynamic sections, redesign, job/resume flows, the preserved Chinese demo (`docs/zh/`), repair flow, and the English demo when selected with `E2E_ONLY=en-demo` or run in full.
- The English demo E2E serves `docs/` under a `/JobFlow/` prefix to simulate GitHub Pages sub-path deployment, checks all routes for untranslated Chinese, verifies no external or `/api/` requests, exercises core flows and the language switch, and checks mobile overflow and English PDF output.

## Release checklist

- [ ] `npm test`, `npm run check`, `npm run test:clean-install` pass.
- [ ] `npm run test:e2e` (or the relevant `E2E_ONLY` groups including `en-demo`) passes.
- [ ] `npm run build:demo` succeeds; inspect `docs/index.html`, `docs/zh/index.html`, `docs/demo-data.json`, `docs/zh/demo-data.json`, `docs/i18n-en.js`, `docs/lang-switch.js`, `docs/demo-en.css`, `docs/.nojekyll`.
- [ ] Serve `docs/` under a `/JobFlow/` sub-path and check first screen, links, assets, language switch, mobile widths, and key flows.
- [ ] No real data, `data/`, `.env`, `settings.json`, API keys, local absolute paths, or personal information in the candidate.
- [ ] README, About text, release notes, image captions and alt text are English and match the English demo screens.
- [ ] Confirm whether the legacy Chinese maintainer docs (`docs/USAGE.md`, `docs/DEPLOY.md`, `docs/ARCHITECTURE.md`, `docs/TEST-REPORT.md`) and the extension UI/README need translation for the chosen public-release scope.
- [ ] Owner actions only: commit, push, PR, GitHub Pages settings, social preview upload. Do not commit or publish from an automated preparation step.

## Known limitations of this candidate

- Local workbench UI and the browser extension keep their original Chinese interface; the English GitHub Pages demo is the English-language interface.
- Live model mode, vision recognition, and provider billing are not verified in this preparation; external model calls were prohibited.
- Windows startup is documented from the included launcher scripts but was not executed on a real Windows machine in this environment; macOS startup and clean install were executed locally.
- Real Chrome extension loading against a live recruitment site was not repeated.
- The public repository and GitHub Pages site are not updated by this preparation; publishing requires owner action.
