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
| **Focus** | **Notes board** | **Note canvas** |
| <img src="docs/screenshots/en/focus.png" width="420" alt="Focus" /> | <img src="docs/screenshots/en/notes-board.png" width="420" alt="Notes board" /> | <img src="docs/screenshots/en/notes-canvas.png" width="420" alt="Note canvas" /> |

> Screenshots are from the desktop browser preview (1320×860), using adventure mode and English mock data. 中文界面见 [中文 README](README.md)。

## Demos

| Tasks: add, complete and switch views | Review: reveal, rate and continue | Desktop widget: tasks and focus |
| :---: | :---: | :---: |
| <img src="docs/screenshots/en/quests.gif" width="400" alt="Task demo" /> | <img src="docs/screenshots/en/review.gif" width="400" alt="Review demo" /> | <img src="docs/screenshots/en/widget.gif" width="250" alt="Desktop widget demo" /> |

> Regenerate the GIFs with `npm run docs:gifs` (start `npm run dev -- --port 1421 --strictPort` first).

## Download

Windows 10 / 11 x64: [latest installer](https://github.com/zhansan379/ListDungeon-desktop/releases/latest) (`ListDungeon_<version>_x64-setup.exe`). After installing, check for updates in Settings → System → Software update; the GitHub release feed is used by default.

## Features

**Tasks**

Every task is a quest. Three difficulty tiers worth 10 / 20 / 40 XP, separate start and due dates, reminders, repeat rules, subtasks, notes, and color-coded tags. Complete or undo from the row, drag to reorder, or open a right-click menu; sort by date ascending / descending from the toolbar. Add tasks from the bottom input and edit title, note, difficulty, tags, and subtasks inline in the detail pane, whose width can be dragged. Repeating tasks use the next start date as their anchor; instances that have not started yet stay in Upcoming.

**Four quadrants**

Sort tasks with the Eisenhower matrix: important and urgent, important but not urgent, urgent but not important, and low priority. Drag between cells, add tasks directly in a quadrant, move tasks from the context menu, or batch-move unclassified tasks; rows are tinted with their quadrant color. Quadrants are an organization layer only; they do not affect XP, stats, or review scheduling. They also work as filters in the task widget and switcher.

**Task calendar and archive**

A month view by due date, with completed tasks filed by completion date. Repeating tasks are projected onto every matching day, and a single task spanning several days is drawn as one continuous bar. Task colors are assigned when the task is created and used as calendar backgrounds (independent of quadrants); repeating tasks carry a repeat marker. Switch between list, calendar, and quadrant views; selecting a task opens its detail beside the calendar. The completed archive offers both list and calendar views by month.

**Tags**

Tags are first-class definitions (name + color), not just strings on tasks. Settings → Tags lets you create empty tags, rename (renaming to an existing tag merges them), recolor, and delete (removing the tag from every task). Colored dots appear in rows, details, filters, the task widget, and the switcher. Legacy tags are registered automatically on first read.

**Skills and flashcards**

Skill decks, groups, chapters, favorites, and a study pool. The skill page has two-level navigation: a collapsible deck tree plus a card list or mind map. The card list embeds the study pool with multi-select cards/chapters, a review-countdown pie, in-order fill or random add, and batch move in/out. The built-in library includes 23 decks and 1,657 cards from 小林coding, addable by chapter, with copies and content updates. Favorites and built-in decks keep their own routes.

**Review**

FSRS-6 scheduling with an MVP interval fallback, plus a choice between button rating and swipe gestures. Press Space or Enter to reveal, `1 / 2 / 3` to rate, `S` to skip, and `Esc` to go back. Mark cards as known, remove them from study, or pick new cards. Daily new/review limits are calculated automatically; when many cards are due, new cards step aside.

**Focus**

25 / 35 / 45 minutes or a custom countdown, plus a stopwatch mode. Passing the planned time enters flow; breaks are sized from actual focus time. Ambient music, a desktop focus component, break, another round, and task completion are included. Switching tasks records per-task slices, and pausing never loses elapsed time.

**Notes**

Optional and off by default; enable it in Settings. Beyond the grouped board, clicking a group title opens a free canvas: notes keep their size, can be dragged, brought to front / sent to back from the context menu, edited by double-click, and zoomed with the wheel or buttons. Rich text covers bold / italic / underline / strikethrough, three font sizes, insert-time, image upload and paste, and canvas drawing (pen, line, rectangle, ellipse, arrow, text, marquee select, eraser). Switch back to lane mode to reorganize groups. A separate desktop note window and a "Jot note" button on the focus page make it easy to capture thoughts during or after a focus session.

**Growth**

Tasks, reviews, and focus sessions share one XP and level system. The growth page shows level and active stats, a 366-day activity calendar, study rhythm with a 7-day forecast, a personal forgetting curve, focus statistics (today / week / month / custom, total focus / overtime / breaks, task donut, 24-hour peak), XP sources, and mastery distribution. Plain mode hides levels and XP while still recording data.

## Desktop components

Four small windows live outside the main window. They share the same SQLite database, and changes in the main window are broadcast to the widget and switcher immediately.

### Task widget · `Ctrl+Alt+W`

- A 360×560 transparent, frameless, always-on-top window; its position is remembered locally.
- The left rail is a filter: a task appears under every matching tag, All de-duplicates, and untagged tasks get their own "No tag" entry.
- With quadrant filtering enabled, Q1–Q4 and Unclassified appear in the rail; new tasks created under a category are assigned to it automatically.
- Add tasks inline with Enter and complete them from the circle; right-click to complete, open the page, delete, or change the row background color (stored per device).
- Settings include background opacity, auto-hide rail, show subtasks, quadrant filter, ring countdown, auto-hide focus controls, and default focus minutes.
- Pin / unpin from the header; the alarm button switches to the focus component; completions and new tasks sync back to the main window.

### Focus component

- Open it from the alarm button in the task widget, or from "Desktop component" on the focus page.
- By default it shows only the task name and countdown, revealing buttons on hover; you can keep them visible in widget settings.
- Space pauses / resumes, `T` switches tasks, `C` completes the task, `B` starts / ends a break, `F` ends the round, and `Esc` returns to the task list.
- Global `Ctrl+Alt+P` pauses / resumes, and `Ctrl+Alt+Shift+P` ends the current focus.
- Height adapts to content (about 230 / 420); the ring countdown can be turned off, and the end of a break prompts you to resume.

### Task switcher · `Ctrl+Alt+T`

A full-screen search, category rail, and subtask view for keyboard-driven task switching.

- `↑` / `↓` select a task, `←` / `→` or `1–9` switch categories, and `Enter` switches to the task.
- With quadrants enabled, `Alt+1–4` jumps to a quadrant, `Alt+5` to Unclassified, and `Alt+0` to All.
- `F2` renames, `Ctrl+Enter` completes the task, `Ctrl+Shift+Enter` completes the next subtask, `Ctrl+N` creates a task, and `Ctrl+Shift+N` creates a subtask.
- `Ctrl+Tab` switches between tasks and notes; in note mode `Ctrl+N` creates a note, `Enter` opens the desktop note, and `Shift+Enter` opens it in the main window.
- `Esc` closes the switcher. Starting focus from the switcher automatically opens the desktop focus component.

### Desktop notes

A separate always-on-top note window opened from the note switcher; "Jot note" on the focus page writes into the same notes. Notes and groups share the same data as the main window.

## Shortcuts

### Global

| Shortcut | Action |
| --- | --- |
| `Ctrl+Alt+L` | Show / hide the main window |
| `Ctrl+Alt+W` | Show / hide the task widget |
| `Ctrl+Alt+T` | Open the full-screen task switcher |
| `Ctrl+Alt+N` | Open the full-screen note switcher |
| `Ctrl+Alt+P` | Pause / resume the current focus |
| `Ctrl+Alt+Shift+P` | End the current focus |

> Settings → System shows which shortcuts registered; failed rows are highlighted — click a key to rebind it, or use "Restore defaults".

### In the app

| Context | Shortcut | Action |
| --- | --- | --- |
| Review | `Space` / `Enter` | Reveal the answer |
| Review | `1` / `2` / `3` | Again / Hard / Good |
| Review | `S` | Skip the current card |
| Review | `Esc` | Back to tasks |
| Focus page | `Space` | Pause / resume |
| Focus page | `Esc` | Go back (the timer keeps running) |
| Focus component | `Space` | Pause / resume |
| Focus component | `T` / `C` | Switch task / complete task |
| Focus component | `B` / `F` | Start or end a break / end the round |
| Focus component | `Esc` | Back to the task list |
| Note editor | `Ctrl+B` / `Ctrl+I` / `Ctrl+U` | Bold / italic / underline |
| Note editor | `Ctrl+Shift+X` | Strikethrough |
| Note editor | `Ctrl+Shift+1` / `2` / `3` | Small / medium / large font |
| Note editor | `Ctrl+Alt+D` | Insert the current time |
| Switcher | `↑` / `↓` | Select a task or note |
| Switcher | `←` / `→` or `1–9` | Switch categories |
| Switcher | `Alt+1–4` / `Alt+5` / `Alt+0` | Quadrant / unclassified / all |
| Switcher | `Enter` / `F2` | Switch to the task / rename |
| Switcher | `Ctrl+Enter` / `Ctrl+Shift+Enter` | Complete / complete the next subtask |
| Switcher | `Ctrl+N` / `Ctrl+Shift+N` | Create a task / subtask |
| Switcher | `Ctrl+Tab` | Tasks ↔ notes |
| Switcher | `Esc` | Close |

## Appearance and personalization

Switch between Chinese and English instantly without touching task or card content. Two themes (Pixel / Modern) and two copy modes (Plain / Adventure) are included. New installs default to plain mode with the system language; adventure mode restores quest / skill deck / flashcard / flow wording and shows XP and levels.

Settings → Appearance lets you choose a background image, adjust its opacity, and set separate work and break music (with preview and reset to default). The sidebar can collapse to an icon rail, and the detail pane on the task and skill pages can be resized by dragging its divider; preferences are stored per device.

## Local-first and data

Native SQLite with WAL on Windows. Writes use event sourcing, deletes use tombstones, and undo uses compensating events. JSON backup export and merge import are built in, and devices can sync over WebDAV (e.g. Jianguoyun). Development uses a separate mock database, so preview data never touches production data.

### Cloud sync (WebDAV)

Settings → Data → Cloud sync accepts a WebDAV URL (Jianguoyun: `https://dav.jianguoyun.com/dav`), account and app password. Press **Sync now** to merge both devices.

- Remote layout: `listdungeon-devices.json` plus one `listdungeon-<device id>.manifest.json` / `.snapshot.json` / `.changes-<seq>.json` per device
- Incremental: only the local outbox is uploaded; every 50 changes or 2 MB is compacted into a snapshot, and peers pull only changes after their cursor
- Compatibility: the first sync imports the legacy `ListDungeon/listdungeon-sync.json`
- Encryption: with a passphrase, the remote files use PBKDF2 + AES-GCM; the passphrase is never stored
- Scope: tasks, tags, skills, reviews, notes, and focus records; theme and widget preferences stay per device
- Merge: entities use `updated_at + updated_by`, reviews and events are unioned, so repeated syncs never grant XP twice

See [Cloud sync notes](docs/SYNC.md) (Chinese).

## AI data API

Off by default. When enabled, a Rust `tiny_http` server listens on `127.0.0.1` only; requests are forwarded to the main window as events and reuse the same data commands as the UI, so completions grant XP, repeating tasks derive normally, and the UI plus widget refresh immediately.

- Settings → AI API: toggle, port (default `46321`), reset / copy token, and a one-click copyable prompt.
- Auth: every request needs `Authorization: Bearer <Token>`; the token lives in the local `meta` table and is excluded from export and cloud sync.
- Scope: tasks, tags, notes, skill cards, and growth stats; `GET /api/v1/openapi` returns the full endpoint list.
- Intended for agents that can run commands on the same machine; a pure web chat cannot reach `127.0.0.1`.
- Bundled skill: `.opencode/skills/listdungeon-data-api`, with the CLI at `scripts/ld-api.mjs`.

See [Local AI data API](docs/AI-API.md) (Chinese).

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

# Regenerate README screenshots / GIFs (start the preview on port 1421 first)
npm run docs:shots
npm run docs:gifs
```

`npm run check` runs the core boundary check, font token check, spacing token check, Prettier, `vue-tsc`, ESLint, and the full test suite.

## Data location

| Environment | Path |
| --- | --- |
| Production | `%APPDATA%\com.listdungeon.desktop\listdungeon.db` |
| Development | `%APPDATA%\com.listdungeon.desktop\listdungeon-mock.db` |

Do not copy `.db` files between devices. Use Settings → Data → Export / Import instead.

## Tech stack

| Layer | Choice |
| --- | --- |
| UI | Vue 3 + Vite + vue-router + Pinia |
| Desktop shell | Tauri 2 |
| Database | Native SQLite (Rust `rusqlite`, per-window connections + WAL) |
| Charts | ECharts 6 (mind map) + custom SVG / Canvas charts |
| Browser preview | sql.js + IndexedDB |
| Local API | Rust `tiny_http` (127.0.0.1 only + Bearer token) |
| Copy | `src/i18n` (Chinese / English) + `domain/uiText` (Plain / Adventure) |

## Directory

```text
src/
├─ domain/      # Pure functions: XP, levels, repeat, scheduling, stats, time, ULID
├─ data/        # Schema / migrations / commands / queries / import-export / built-in decks
├─ i18n/        # Chinese and English messages, locale switching, plain / adventure mode
├─ platform/    # Platform adapters: SQLite / storage / files / notifications / images / widget sync
├─ stores/      # Pinia: quest / skill / review / focus / growth / settings
├─ components/  # Pixel controls, page components, note canvas, task and skill panes
├─ pages/       # quests / skills / review / growth / settings / focus / notes
├─ widget/      # Desktop task widget + focus component
├─ note-widget/ # Standalone desktop note window
├─ switcher/    # Full-screen task / note switcher
├─ mock/        # Chinese and English development seed data
├─ styles/      # Theme tokens, shared styles, desktop shell
├─ ui/          # Display formatting and picker options
└─ utils/       # Card formatting, Markdown, filters, errors
src-tauri/      # Rust: SQLite commands, tray, shortcuts, reminders, AI API, updater
docs/           # Screenshots / GIFs, implementation notes and UI audit
scripts/        # Build checks, screenshot and GIF capture scripts
tests/          # Domain and data tests (Node 24 node:sqlite)
```

## Documentation

- [Documentation index](docs/README.md)
- [Implementation notes](docs/IMPLEMENTATION.md)
- [UI audit](docs/UI-AUDIT.md)
- [Local AI data API](docs/AI-API.md) (Chinese)
- [Incremental cloud sync](docs/SYNC.md) (Chinese)
- [Release & online updates](docs/RELEASE.md) (Chinese)
- [Screenshots](docs/screenshots/)

## License

[MIT](LICENSE)
