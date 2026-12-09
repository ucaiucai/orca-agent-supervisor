# Agent Supervisor for Orca

One panel that shows every coding agent in every Orca project, so you can see at a glance what
needs you, what is running and what has finished, without hopping between workspaces and
terminals.

On a wide panel, each project has three Board columns:

| Column          | Orca agent states   |
| --------------- | ------------------- |
| Needs attention | `blocked`, `waiting` |
| Working         | `working`           |
| Completed       | `done`              |

Agents are grouped by project, whichever workspace or worktree they run in.

> Status: 0.3.0, early but used daily. Feedback and issues are welcome.

| Board | Queue |
| --- | --- |
| ![Board view: projects with Needs attention, Working and Completed columns](docs/images/board.png) | ![Queue view: agents waiting on you, longest wait first](docs/images/queue.png) |
| **Graph** | **Feed** |
| ![Graph view: projects, worktrees, agents and their links](docs/images/graph.png) | ![Feed view: orchestration messages between agents](docs/images/feed.png) |

Screenshots use sample data.

## Features

- Global counters per state, and per-project counters.
- One collapsible Board section per project. Wide panels show three columns; narrow panels show one
  list grouped by state. **Completed** starts folded in narrow panels, with its count and any
  reported failures visible on the disclosure.
- Each agent shows its icon (Claude, Codex, Gemini, Cursor, Copilot, OpenCode, Amp, Droid; other
  agents get a name badge), its real session title from Orca's session history (its workspace name
  when the agent has no session), its branch or workspace, a state badge (`blocked`, `waiting`, `done`, or the turn's
  outcome such as `failed` when Orca reports one), and how long ago its state changed.
- **Last reply** of each agent, on one small truncated line (plain text, Markdown stripped).
- **Linked PRs and issues** of the agent's worktree as small links (`#3016`, `#3015`, pull requests first); they open
  in your browser after Orca asks.
- **Worktree lineage**: agents running in worktrees created from another worktree (Orca orchestration creating
  child worktrees) appear under their coordinator's Subagents as workers, share its link group and are joined to it in
  the graph.
- **Shared worktrees**: chat agents of the same worktree in the same column share one card, since
  opening any of them opens the same place. When they sit in different columns, each card shows a
  `+N` marker; pressing it outlines the others.
- **Hover a card**: the whole card is highlighted, and so are the cards related to it (chat agents of
  the same worktree in other columns, and sessions of the same link group). After about 400 ms a
  tooltip shows the full details: titles, the whole last reply, workspace and branch, state and since
  when, counts, linked PRs and issues.
- **Right-click a card** (or Shift+F10 on a focused card) for a menu: Open, Mark as reviewed (or
  Mark as not reviewed), Close terminal (when allowed), Copy branch, Copy session id, Copy workspace
  name, Highlight related.
- **Mark as reviewed**: the ✓ on a Completed card (or its menu) marks the finished turn as seen;
  **Mark all as reviewed** in the header does it for every Completed agent, and the ✓ in a
  project's Completed column for that project. Reviewed agents leave every Completed count (header,
  project line, status bar, queue). It is board-only: the chat, the agent, its terminal and its
  worktree stay exactly as they are.
  - Marks are stored by Orca's agent session id, so they survive a restart of Orca, and work the same
    for Orca's native chats, CLI agents in terminals and agents on SSH hosts.
  - When a reviewed agent works again and finishes a new turn, it comes back unreviewed on its own.
  - Settings → **Hide reviewed** (on by default) leaves reviewed agents off the board and graph;
    **Hide completed** leaves every Completed agent off. A project with nothing left to show is
    hidden.
- **Languages**: English and Simplified Chinese (简体中文). Settings → Language follows Orca's own
  language by default; the status bar follows the panel.
- **Views** (`Board | Queue | Graph | Feed` in the header, remembered): Queue shows the attention count.
- **Queue** ("needs me"): agents waiting across projects, longest wait first. An unanswered question
  leads when available; otherwise the row shows the reported state. Select a row to reveal its
  details, or choose **Open session** to navigate. ↑/↓/Home/End move between row summaries;
  right-click opens the card menu. With nobody waiting, the Queue shows the working/completed counts.
- **Feed**: orchestration messages across sessions, newest first, deduplicated and grouped by day.
  The subject comes first, followed by sender, recipient, type and time. Filter by project, type,
  all questions or unresolved questions; press a listed side to open that session. It shows the whole orchestration mailbox of the last 48 hours
  (at most 200 messages), including sessions that are no longer listed; only listed sides can be opened.
- **Graph view** (Graph): a force-directed graph of
  projects, worktrees, agents and linked PRs/issues. A worktree with a single agent has no node of
  its own (the agent hangs from the project); worktrees with several agents group them. Workers hang from their
  coordinator. The legend distinguishes solid hierarchy edges from dashed communication edges.
  Agent state is shown in text as well as color. Focus on a project to show its nodes and links.
  Hover a node to highlight its neighbours and dim the rest; drag nodes, zoom with the wheel, drag
  the background to pan, or use **Fit** to center the visible graph. Click an agent
  to open it (right-click for its menu), click a PR/issue to open it in the browser. The layout is
  settled before it is first shown, positions stay put across updates, and the simulation stops
  when idle.
- **Settings** in the header holds the remembered **Compact**, **Notify** and **Hide empty projects**
  switches. Turning Compact off adds spacing and allows two-line titles and replies.
- **Click a card** to open the agent: it focuses that agent's own terminal. For agents without an
  Orca terminal (Orca's agent chats) it opens their workspace (see Limitations).
- **Close** (Completed agents with a terminal only): focuses the terminal, asks Orca again whether
  the agent is still `done`, then closes that terminal. Nothing is ever closed automatically.
- **Subagents** (folded section in the card): workers the session started through Orca orchestration,
  with their status and a jump to their own card, plus Claude subagents (its Agent/Task tool) for
  Claude agents running in an Orca terminal.
- **Messages** (folded section in the card): the session's recent Orca orchestration mail (last 48 h,
  newest 8): direction, type (`dispatch`, `status`, `question`, `worker_done`, ...), the other
  session, subject, and a jump to it. Unanswered questions are counted in the section title.
- **Links**: sessions that message each other or work together share a numbered link button; pressing
  it outlines every card of that group, across projects.
- Header switches, all remembered: **Hide empty projects** (on by default), **Attention first**
  (projects with agents waiting on you go to the top; off by default) and **Notify** (a desktop
  notification when an agent starts needing attention; off by default; never twice for the same wait,
  and not for agents already waiting when the plugin starts).
- **Long waits stand out**: an agent waiting on you for 10 minutes or more shows its time in red.
- **Create a worktree** in any Git project: the `+` in a project header (that project preselected)
  or the `+` in the panel header (first Git project preselected) opens a modal over the panel (the
  list does not move) modeled on Orca's own Create worktree dialog: Project (any Git project Orca
  lists, with or without agents; another host is named next to it, and "Runs on" shows where),
  Name (blank: Orca picks one), Agent (Codex by default when installed, else the first
  installed agent; "No agent" is available) with an optional first Prompt, Advanced (skip the setup
  script, open when created) and Create more (keep the form open for another one). The worktree is
  created from the project's default base branch. Escape, the backdrop or Cancel close it;
  Ctrl/Cmd+Enter creates. Orca creates the branch and worktree, runs
  the project's setup as usual, and starts the agent there once setup has run. Folder projects and
  "No project" have no `+` and are not offered. Orca's issue/PR picker and the agent's model/effort
  choice are not available to plugins.
- **Add a project** from the same form: the Project list's last option, "Add project…", asks for the
  absolute folder of a Git repository on this machine and runs Orca's own `orca repo add --path <folder>
  --kind git` (the host API has no way to add projects). The panel re-reads and selects the new project,
  or the existing one when Orca already had that folder. A folder that is not a Git repository is
  refused by Orca and its reason is shown. Limits: local folders only (no folder picker, clone from
  URL, or remote hosts), and a project hidden in Orca must be shown again there first.
- Collapsible projects (the chevron in each project header); collapsed projects are remembered.
- **Shortcut** `Ctrl+Alt+A` (`Cmd+Alt+A` on macOS) toggles the right sidebar.
- Live updates from Orca's `agent.status.changed` events, plus a re-read every 30 seconds to catch
  what no event reports (an agent that went away, a new project).
- Loading, empty, partial-data and error states.
- A status bar item with the totals (`2 attention · 3 working · 1 done`), amber while something
  needs attention. Clicking it toggles the right sidebar.

## Install

Requirements: Orca desktop `1.4.259` or newer (developed and tested on `1.4.287`), with plugins
turned on in Settings → Plugins.

```sh
orca plugin install juanikitro/orca-agent-supervisor --json
```

Orca answers `approval_required` with the access listed under [Permissions](#permissions) and a
fingerprint. Read it, then approve exactly that fingerprint:

```sh
orca plugin install juanikitro/orca-agent-supervisor --approve <fingerprint> --json
orca plugin open juanikitro.agent-supervisor --panel agent-supervisor
```

The panel appears in the right sidebar. Drag the sidebar edge to give it half the window: the
three columns always use the full panel width. `orca plugin update` moves to the newest release;
`orca plugin uninstall juanikitro.agent-supervisor` removes it.

### From a built folder

```sh
npm ci && npm run build          # typecheck, tests, then dist/agent-supervisor
orca plugin install "$PWD/dist/agent-supervisor" --json   # then again with --approve <fingerprint>
```

A folder install is its own plugin (`local.agent-supervisor`), separate from a catalog or GitHub
install: uninstall the other one first so two supervisors do not run side by side. Re-run
`npm run build` and `orca plugin update local.agent-supervisor` to move to a newer build.
See [docs/INSTALL.zh-CN.md](docs/INSTALL.zh-CN.md) (中文) for the upgrade paths.

### From a local folder (development)

```sh
git clone https://github.com/juanikitro/orca-agent-supervisor
orca plugin dev load ./orca-agent-supervisor --json   # then again with --approve <fingerprint>
```

To remove it: `orca plugin dev unload ./orca-agent-supervisor`.

## Permissions

The plugin runs a small Node worker (`trusted-worker`) and asks for:

| Capability        | Why                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------- |
| `workspace:read`  | List projects, workspaces and branches; get workspace events.                       |
| `agent:read`      | List agents and get `agent.status.changed` events.                                  |
| `workspace:write` | Focus an agent's terminal and open a workspace. Orca's grant also covers renaming workspaces, hiding projects and running built-in commands; the plugin does none of those. |
| `terminal:send`   | Close a finished agent's terminal. Orca's grant also covers typing into terminals; the plugin never sends text. |
| `history:read`    | Read session titles (and agent kinds) from Orca's agent session history; never conversations. |
| `storage:own`     | Remember your panel switches (hide empty, hide reviewed, hide completed, language, attention first, notify, folded projects, density, view), which finished turns you marked reviewed (by session id), and which Orca pane belongs to which session (so last replies match exactly after a restart). |
| `notifications:show` | Desktop notifications, only while Notify is on. |
| `workspace:create` | Create a worktree (new branch) when you press Create in a project's `+` form; the project's setup script runs as its settings say. |
| `agent:launch`    | Start the agent you pick in that form (Orca requires it for `workspace.create` with an agent). Orca's grant also covers resuming agents; the plugin never resumes or starts one on its own. |
| hooks `agent.tool.before` / `agent.tool.after` | Notice Claude subagent calls. The handlers only observe and return at once: they never change or refuse a tool call. |

The worker also runs Orca's own CLI, read-only and without a shell, for orchestration data the host
API does not expose: `orca orchestration worker-list --json --full` and
`orca orchestration inbox --json --full`, plus `orca agent list --json` (last replies) and
`orca worktree list --json` (linked PRs and issues) and `orca agent installed --json` (agents the
create-worktree form offers). They run at most once a minute and **only while the panel is visible** (the
panel tells the worker; becoming visible, or Refresh, reads at once). Each source fails on its own
and shows a "Partial data" warning; output whose shape changed is reported as such. The CLI is
looked up in this order: `ORCA_CLI_PATH`, beside the executable the worker runs in and every folder
above it (on macOS the worker runs in `Orca Helper (Plugin).app` nested inside `Orca.app`, so the
CLI is `Orca.app/Contents/Resources/bin/orca`), Electron's resources folder, the usual install
folders, then `orca` on `PATH` when it resolves to Orca's bundled launcher.

No network access, no external services, no LLM calls, no storage outside Orca's own plugin
state. The plugin never deletes worktrees, branches or files.

## Limitations

- **Very narrow panels.** At 166px in the local Orca fixture, the Feed tab and Graph legend were
  clipped. Widen the right sidebar to use these controls. These cases were not fixed in 0.2.0.
- **Sidebar, not a tab.** Orca plugins cannot add entries to the left sidebar or open an editor tab
  from code, so the supervisor lives in the right sidebar.
- **Close switches your view.** Orca only lets a plugin close terminals of the focused workspace,
  so Close focuses the terminal first (as you would) and then closes it.
- **Agent chats cannot be focused one by one.** Orca exposes no public way (host API or CLI) to show a
  specific chat tab: `terminal.focus` and `orca terminal switch` refuse chat panes, and
  `agent.resume` would start a second copy of the conversation. Clicking a chat agent opens its
  workspace, where Orca shows whichever tab was last active; with two chats in one worktree, pick the
  tab yourself. Terminal agents are focused exactly. Chats cannot be closed from the plugin either.
- **Titles.** Orca often reports no title for an agent; the workspace name is shown instead.
- **`done` means the agent finished its turn**, not that the task succeeded. The outcome badge
  (`failed`, `cancelled`, `interrupted`, ...) appears only when Orca reports it through an event.
- **Refresh** answers as soon as Orca's own lists are read; the CLI data (last replies, linked
  PRs/issues, orchestration) follows in the next update.
- **After a reload or approval** Orca refuses calls for a moment; the plugin retries after 2, 4, 8,
  16 and 30 seconds and then waits for its regular 30-second read.
- **Worktree names** cannot start with `-` or contain `..`, `/` or `\`.
- **Freshness.** Agents that disappear without an event (a closed chat in another workspace) leave
  the panel at the next 30 s re-read, or at once with Refresh.
- **Width.** Designed for a panel about half the window wide: the three columns always split the full
  width in thirds. Below about 450 px the cards get cramped and titles truncate early.
- **Claude subagents** only appear for Claude agents running in an Orca terminal on this machine:
  Orca's tool hooks do not fire for its agent chats, Codex, SSH or WSL.
- **Last replies** are tied to agents exactly once Orca has sent a status event for that agent;
  before that, by worktree and agent kind, and only when no other agent of that kind shares the
  worktree (otherwise by matching title, or not at all). A wrong reply is never guessed.
- **Orchestration coordinator** is inferred: Orca does not name the session that coordinates a Run,
  so the plugin takes the session that last sent mail to that Run's workers. Workers whose
  coordinator cannot be inferred are not attached to any card.
- **Messages** come from the CLI's JSON output, which is not a versioned plugin API; a future Orca
  may change it, in which case the panel shows a "Partial data" warning instead of messages.
- **Hidden panel.** While no panel is visible, orchestration, last replies, linked PRs and installed
  agents are not refreshed; agent states and the status bar still are (they come from events).
  The panel reports its visibility when the page's visibility changes and every 60 seconds.
- **Notifications** need the worker, which runs while the plugin is enabled; Orca shows them as
  desktop notifications labeled with the plugin name.
- **Shortcut.** Orca's API cannot open a specific plugin panel, so `Ctrl+Alt+A` toggles the right
  sidebar, which shows the panel if it was the last one open there.
- The status bar item is desktop only.

Requests to Orca that would remove these workarounds are drafted in `docs/upstream-requests.md`.

## Development

No build step: Orca transpiles the TypeScript when it loads.

```sh
npm install            # TypeScript, for type checking only
npm run typecheck      # tsc -p .
npm run typecheck:ci   # tsc against the committed typings (what CI runs)
npm run typings:sync   # after updating Orca: copy .orca/types into typings/orca
orca plugin test . --json
orca plugin check . --json
orca plugin validate . --json
orca plugin dev watch . --check --shot ./.orca/shots --json
npm run build          # typecheck + tests + installable copy in dist/agent-supervisor
```

CI (`.github/workflows/typecheck.yml`) runs only the type check: `orca plugin test` needs an Orca
install. Run the tests and `plugin check` locally before pushing.

Layout:

- `src/protocol.ts`: the panel ↔ worker contract (plain JSON types), shared storage keys and limits.
- `src/review.ts`: pure Mark as reviewed rules; `src/worker/review-store.ts` persists the marks.
- `src/i18n.ts`, `src/i18n-zh.ts`: interface language (English text is the key; Simplified Chinese
  table). A test fails when a `t('…')` string has no translation.
- `src/domain.ts`: pure rules: state → column mapping, grouping, event merging, ordering, counters.
- `src/worker.ts`: the worker entry; `src/worker/`: the model and sync (`supervisor.ts`), open /
  close / launch (`actions.ts`), CLI reads (`cli-data.ts`), persisted pane map (`pane-store.ts`),
  notifications (`notifier.ts`). It is the only code that calls Orca's host API or CLI.
- `src/orchestration.ts`, `src/workspace-extras.ts`: pure parsing (and shape checks) of the CLI's
  JSON; `src/orca-cli.ts` runs the read-only CLI commands; `src/notify.ts`: the pure notification rule;
  `src/claude-subagents.ts`: Claude Agent/Task calls from the tool hooks.
- `src/html/`: the panel, an HTML panel (`src/html/panel.ts` is the entry) rendered with Preact and
  htm, styled only with Orca's `--orca-*` theme variables (plus two fixed warning/success hues,
  which Orca's theme does not provide). `src/view/`: its pure, tested presentation logic (layout,
  form defaults and validation, preferences, icons).
- `vendor/`: Preact 10.29.8 (MIT), htm 3.1.1 (Apache-2.0) and d3-force 3.0.1 with d3-quadtree,
  d3-dispatch and d3-timer (ISC), vendored as ESM files with their licenses, since plugin pages cannot load packages or use the network.
- `assets/agents/`: agent icons (PNG).
- `typings/orca/`: committed copy of Orca's typings for CI.
- Tests: `src/**/*.test.ts`. The Orca test kit cannot mount HTML panels, so the panel is checked live
  with `orca plugin shot`.

## License

MIT (vendored Preact: MIT; htm: Apache-2.0; d3: ISC). Agent icons: the Claude, OpenAI (Codex), Cursor, Copilot, OpenCode, Amp and Droid marks come
from Orca (MIT, github.com/stablyai/orca); Gemini from Simple Icons (CC0-1.0). The marks are
trademarks of their owners and are used only to identify each agent.
