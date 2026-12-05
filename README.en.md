<p align="center">
  <strong>ListDungeon · Windows Desktop</strong>
</p>

<h3 align="center">Todos are quests. Flashcards are skills.</h3>

<p align="center">
  A local-first todo and spaced-repetition desktop app · Tauri 2 / Vue 3 / TypeScript
  <br />
  English · <a href="README.md">简体中文</a>
</p>

## Screenshots

| Quests | Four quadrants | Task calendar |
| :---: | :---: | :---: |
| <img src="docs/screenshots/en/quest-home.png" width="420" alt="Quests" /> | <img src="docs/screenshots/en/quadrant.png" width="420" alt="Four quadrants" /> | <img src="docs/screenshots/en/calendar.png" width="420" alt="Task calendar" /> |
| **Skill book** | **Review** | **Growth** |
| <img src="docs/screenshots/en/skill-library.png" width="420" alt="Skill book" /> | <img src="docs/screenshots/en/review-answer.png" width="420" alt="Review" /> | <img src="docs/screenshots/en/growth.png" width="420" alt="Growth" /> |
| **Focus** | **Settings** | **Task detail** |
| <img src="docs/screenshots/en/focus.png" width="420" alt="Focus" /> | <img src="docs/screenshots/en/settings.png" width="420" alt="Settings" /> | <img src="docs/screenshots/en/task-editor.png" width="420" alt="Task detail" /> |

> Screenshots are from the desktop browser preview (1320×860), using adventure mode and English mock data. 中文界面见 [中文 README](README.md)。

## Features

**Tasks**

Every task is a quest. Three difficulty tiers worth 10 / 20 / 40 XP, separate start and due dates, reminders, repeat rules, subtasks, tags with their own colors, and notes. Complete or undo from the row, drag to reorder, and sort by date from the toolbar. Repeating tasks use the next start date as their anchor; future instances live in Upcoming.

**Four quadrants**

Sort tasks with the Eisenhower matrix: important and urgent, important but not urgent, urgent but not important, and low priority. Drag between cells, add tasks directly in a quadrant, or batch-move unclassified tasks. Quadrants are an organization layer only; they do not affect XP, stats, or review scheduling.

**Task calendar**

A month view by due date, with completed tasks filed by completion date. Repeating tasks are projected onto every matching day. Switch between list, calendar and quadrant views; selecting a task opens its detail beside the calendar.

**Skills and flashcards**

Skill decks, groups, chapters, favorites, and a study pool. The skill page has two-level navigation: a deck tree plus a card list or mind map. The card list embeds the study pool with multi-select cards/chapters, a review-countdown pie, in-order fill or random add. The built-in library includes 23 decks and 1,657 cards from 小林coding, addable by chapter, with copies and content updates.

**Review**

FSRS-6 scheduling with an MVP interval fallback. Press Space to reveal, `1 / 2 / 3` to rate, `S` to skip, and `Esc` to go back. Mark cards as known, remove them from study, or pick new cards. Daily new/review limits are calculated automatically; when many cards are due, new cards step aside.

**Growth**

Tasks, reviews, and focus sessions share one XP and level system. The growth page shows level and active stats, a 366-day activity calendar, study rhythm with a 7-day forecast, a personal forgetting curve, focus statistics (today / week / month / custom), XP sources, and mastery distribution. Plain mode hides levels and XP while still recording data.

**Focus**

25 / 35 / 45 minutes or a custom countdown, plus a stopwatch mode. Passing the planned time enters flow; breaks are sized from actual focus time. Ambient music, a desktop focus component, break, another round, and task completion are included. The focus component can pause, resume, and switch tasks, and sessions are recorded in per-task slices.

**Notes**

Optional and off by default; enable it in Settings. Minimal sticky notes keep only bold / italic / underline / strikethrough, image upload and paste, note colors, and groups. Notes are ordered by last edit. Besides the in-app Notes page, a separate desktop note window and a "Jot note" button on the focus page make it easy to capture thoughts during or after a focus session.

**Desktop integration**

Tray icon, close-to-tray, launch at startup, global shortcuts (`Ctrl+Alt+L/W/T/P`), a full-screen task switcher, a task widget, a separate desktop note window, Rust background reminders, and Tauri auto-update.

**Local-first**

Native SQLite with WAL on Windows. Writes use event sourcing, deletes use tombstones, and undo uses compensating events. JSON backup export and merge import are built in, and devices can sync over WebDAV (e.g. Jianguoyun). Development uses a separate mock database, so preview data never touches production data.

**Bilingual and themed**

Switch between Chinese and English instantly without touching task or card content. Two themes (Pixel / Modern) and two copy modes (Plain / Adventure). New installs default to plain mode with the system language; adventure mode restores quest / skill deck / flashcard / flow wording and shows XP and levels.

## Quick start

Requires Node.js 24+, Rust stable (`x86_64-pc-windows-msvc`), and the Visual Studio Build Tools “Desktop development with C++” workload.

```bash
npm install

# Browser preview (sql.js + IndexedDB)
npm run dev

# Native Tauri window (real SQLite)
npm run tauri:dev

# Quality gate
npm run check

# Build the NSIS installer
npm run tauri:build -- --bundles nsis
```

`npm run check` runs the core boundary check, font token check, Prettier, `vue-tsc`, ESLint, and the full test suite.

## Data location

| Environment | Path |
| --- | --- |
| Production | `%APPDATA%\com.listdungeon.desktop\listdungeon.db` |
| Development | `%APPDATA%\com.listdungeon.desktop\listdungeon-mock.db` |

Do not copy `.db` files between devices. Use Settings → Data → Export / Import instead.

### Cloud sync (WebDAV)

Settings → Data → Cloud sync accepts a WebDAV URL (Jianguoyun: `https://dav.jianguoyun.com/dav`), account and app password. Press **Sync now** to merge both devices.

- Remote layout: `listdungeon-devices.json` plus one `listdungeon-<device id>.manifest.json` / `.snapshot.json` / `.changes-<seq>.json` per device
- Incremental: only the local outbox is uploaded; every 50 changes or 2 MB is compacted into a snapshot, and peers pull only changes after their cursor
- Compatibility: the first sync imports the legacy `ListDungeon/listdungeon-sync.json`
- Encryption: with a passphrase, the remote files use PBKDF2 + AES-GCM; the passphrase is never stored
- Scope: tasks, skills, reviews and focus records; theme and widget preferences stay per device
- Merge: entities use `updated_at + updated_by`, reviews and events are unioned, so repeated syncs never grant XP twice

## Tech stack

| Layer | Choice |
| --- | --- |
| UI | Vue 3 + Vite + vue-router + Pinia |
| Desktop shell | Tauri 2 |
| Database | Native SQLite (Rust `rusqlite`, per-window connections + WAL) |
| Charts | ECharts 6 (mind map) + custom SVG / Canvas charts |
| Browser preview | sql.js + IndexedDB |
| Copy | `src/i18n` (Chinese / English) + `domain/uiText` (Plain / Adventure) |

## Directory

```text
src/
├─ domain/      # Pure functions: XP, levels, repeat, scheduling, stats, time, ULID
├─ data/        # Schema / migrations / commands / queries / import-export / built-in decks
├─ i18n/        # Chinese and English messages, locale switching, plain / adventure mode
├─ platform/    # Platform adapters: SQLite / storage / files / notifications / images
├─ stores/      # Pinia: quest / skill / review / focus / growth / settings
├─ components/  # Pixel controls and page components
├─ pages/       # quests / skills / review / growth / settings / focus
├─ widget/      # Desktop task widget
├─ switcher/    # Full-screen task switcher
├─ mock/        # Chinese and English development seed data
├─ styles/      # Theme tokens, shared styles, desktop shell
├─ ui/          # Display formatting and picker options
└─ utils/       # Card formatting, Markdown, filters, errors
src-tauri/      # Rust: SQLite commands, tray, shortcuts, reminders, updater
docs/           # Screenshots, implementation notes and UI audit
scripts/        # Build checks and documentation screenshot script
tests/          # Domain and data tests (Node 24 node:sqlite)
```

## Documentation

- [Documentation index](docs/README.md)
- [Implementation notes](docs/IMPLEMENTATION.md)
- [UI audit](docs/UI-AUDIT.md)
- [Migration notes](ListDungeon-Windows-迁移复用开发文档.md)
- [Screenshots](docs/screenshots/)

## License

[MIT](LICENSE)
