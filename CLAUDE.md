# CLAUDE.md

Music Ability: a web app that turns Spotify / Apple Music listening data into an explainable "music ability" score (genre spread, depth, discovery, new releases, how well-regarded the albums are). The score describes listening habits, not skill. Also ships as desktop (Electron), Android and iOS apps that run the same code on the device. Not a public service yet.

- Node.js built-ins only (no dependencies, no build; only exception: Electron inside `apps/desktop`), `node:sqlite`, vanilla HTML/CSS/JS. Node 24+ (Node 22 works with a SQLite warning).
- Talk to the user in Korean. User-facing UI text is Korean (해요체).
- This file is loaded on every turn: keep it short. Details live in the files below; read only the part you need.

## Doc map

| File | What | When to read |
| --- | --- | --- |
| `docs/RULES.md` | Full workflow, definition of done, security/privacy, data-source, scoring-fairness, UI rules, environment notes | Before work in that area (Grep the section) |
| `HISTORY.md` | Current state, open tasks, decisions, dated work log | Start of a task; append when done |
| `docs/DEPLOY.md` | Docker image, health check, backups, deploy steps | Deploy or server lifecycle work |
| `docs/APPS.md` | How the desktop, Android and iOS apps work, build, signing | Before touching `apps/`, or adding a `node:` import, store function or outside host in `server/` |
| `README.md` (+ `.en` `.ja` `.zh`) | User-facing docs in four languages | When behavior, config or APIs change (update all four) |

## Commands

`npm start` (demo: `/dashboard.html?demo=1`) · `npm run check` · `npm test` · `npm run probe -- "<artist>" "<album>"` (live APIs) · `npm run collect` (reference albums, minutes) · `npm run learn-weights` · `npm run backup` · `npm run build:mobile` (web files for the phone apps)

## Code map

Server (`server/`): `app.js` start and stop · `config.js` all environment settings · `router.js` route table · `routes/` one handler per address · `http/` messages, security headers, rate limits, static files · `sessions.js`, `identity.js` cookies, secrets, user ID hash · `providers/` Spotify, Apple Music · `analysis-service.js` dataset to saved result · `media.js` news · `store.js` SQLite.

Scoring (`server/scoring/`, pure): `analysis.js` (`SCORE_WEIGHTS`), `metrics.js`, `acclaim-metrics.js`, `trend.js`, `genres.js`, `learning.js`.

Album data (`server/acclaim/`): `index.js` cache and queue · `sources.js` collection, one API per file in `sources/` · `match.js` titles · `outlets.js` review outlets · `score.js` evidence model · `artists.js` genre and popularity fill.

Other: `public/js/home.js` landing · `public/js/dashboard.js` with one file per section in `dashboard/`, `html.js` escaping · `apps/` desktop, android, ios, mobile (server code running in a web view) · `tests/` (flow.test.js runs the real server against fake Spotify/Apple).

## Must always hold (full text in docs/RULES.md)

- Escape every API value in HTML; never store tokens, emails, names or raw listening lists; save only after consent, keyed by HMAC user ID.
- Official APIs and open data only. No scraping of RYM, Metacritic, AOTY, Pitchfork, communities, webzines.
- Popularity alone never makes a quality score; own ratings never count for oneself; thin evidence weighs less; score weights change only by a reviewed edit.
- Before pushing: `npm run check`, `npm test`, and for UI/server changes run the app (desktop and 390px).

## Git

Commit and push directly to `main` (no PRs or feature branches unless asked). Message: one-line summary, then a short bullet list of what changed. Record meaningful work in `HISTORY.md`.

## Who does what

The main conversation runs on Opus (pinned in `.claude/settings.json`). It talks to the user, designs, judges screens, writes records, and does the final commit and push.

| Agent | Model | Job |
| --- | --- | --- |
| `expert` | opus | Hard multi-module work, bugs with unknown cause (no commit) |
| `node-dev` | sonnet | Implement a clear brief |
| `auditor` | sonnet | Read-only fairness/security/privacy check, diff review before a big commit |
| `translator` | sonnet | Sync README en/ja/zh |
| `searcher` | haiku | Read-only code search across many files |

| Size | Example | Split |
| --- | --- | --- |
| Small | Text, numbers, docs, a one or two line bug | Main alone |
| Medium | One feature, several files | Main; if needed `node-dev` 1 + `auditor` 1 |
| Large | Storage change, several new systems | Main fixes the interfaces first, then at most 2 builders on separate files, then `auditor` on the full diff |

- `model: "fable"` only for a bug the main model failed to find twice or a from-scratch redesign, one at a time, asking for "conclusion and changed lines only".
- Brief: goal (quote the user), files allowed / not allowed, interface names, the 2 to 5 rules that apply, checks to run, exact files, lines and functions. End with "보고는 25줄 이내, 한국어로".
- Continue a stopped agent with SendMessage instead of starting a new one. Check its diff and tests before accepting. Afterwards show the user a "누가 / 한 일" table.

## Saving usage limits

- Cheapest path first. If a few direct edits do it, no subagent: each one reloads all context. At most 2 at a time.
- Do not Read large files whole (`public/css/styles.css`, `tests/flow.test.js`, `README*.md`): Grep for the spot, then Read with offset/limit.
- Show only result lines of checks and logs (`tail`, `grep`, `git diff --stat`); never dump whole logs or diffs.
- Batch independent commands in one call. Do not reopen files or images already seen. Crop screenshots to the part that matters.
- Web: WebSearch first; the `web-fetch` agent only when really needed (three pages once cost 130k tokens).
- Record (HISTORY, README) once at the end of a task, then one commit and push. Keep reports to the user short and to the point.
- Auto-compact runs at 50% (`.claude/settings.json`). Quote heredocs (`<<'EOF'`) when writing files from the shell.

## Handoff and /clear

- A new session starts from HISTORY "현재 상태" and "남은 과제". Update both before ending a task.
- Write user decisions, new rules and blockers to a file as soon as they come up, not at the end.
- The user runs `/clear` after each task. If the conversation gets long, save records and say it is time to clear.
- Last line of every report: "기록 저장 끝. 이제 `/clear` 해도 돼요." or "아직 `/clear` 하지 마세요. (이유)". Before the first one, check that nothing exists only in the conversation.
- In reports, separate "checked by tests or in the container" from "checked with a real Spotify/Apple login".

## Writing style (README, HISTORY, docs, commit messages, UI text)

Write like a person, not like an AI assistant.
- No em dashes or en dashes as punctuation (—, –), no arrows (→, ⇒), no emoji or decorative symbols (✅, ❌, ✨, ★).
- No bold labels at the start of every bullet ("**Why:**"), no bold scattered through sentences. Headings and tables carry structure.
- Plain sentences, concrete facts and numbers. No hype words, filler intros or summary-of-the-summary endings.
