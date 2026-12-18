# T3 Code Companion

A personal fork of [T3 Code](https://github.com/pingdotgg/t3code) that adds a companion for watching
agents work and reading their code. Work happens on the `companion` branch, based on the release
tag matching the installed desktop app (currently `v0.1.16`).

## The Companion

One view, per project, laid out as an editor:

- **Files / Changes** (left), for the selected agent's worktree, or the project's own checkout when
  it has none:
  - _Files_ is T3's file tree.
  - _Changes_ lists uncommitted files with their added and removed lines, the branch as a whole,
    and the selected agent's work turn by turn, each turn named by the prompt that started it. A
    turn covers everything that changed in the checkout while it ran, so agents sharing one can
    show in each other's turns.
- **Code** (middle), the open file, switched between:
  - _Edit_: T3's editor. Edits save as you type. Selecting a passage and commenting sends it to that
    agent's composer. The file is read again as the agent edits it, and each checkout keeps its own
    open file.
  - _Diff_: T3's diff viewer, with its own menu of scopes. Clicking a file's name edits it. The
    scope is shared with the thread's Changes panel in T3.
- **Agents** (bottom): every agent in the project. Each top-level thread is a block holding the
  agents it started, joined by lines and tagged with how they joined: subagent (violet), fork
  (blue), delegated (amber, dashed) or workflow step (green). A line into a working agent moves.
  The arrow on a thread's card folds its agents away.

While agents work, their tool calls show live:

- A working agent's card says what it is doing: editing or reading a file, running a command,
  searching.
- The file tree marks the file each agent in that checkout is on, and the folders it is in. Files
  it edited earlier in the same turn say "edited". The marks clear when the agent stops.
- The bar above an open file names any agent editing it.

Following an agent streams its thread, so at most 12 are followed, the most recently active first.
An agent that reads files through shell commands shows the command, not the file.

Clicking an agent shows the checkout it works in; double-clicking opens its thread. Until one is
picked, the code is that of the thread opened last.

Settling or archiving a thread clears it and its subagents from the panel, unless one of them is
still working or needs you; then it stays, dimmed, until that is over. An open thread's finished
subagents are put away too: the line under its card says how many, and opens them. A subagent that
failed stays until it is settled. With T3's thread groups on
(Settings → Labs) and in use, **Groups** shows and hides agents by group. Subagents go with their
thread. The choice is remembered, and a new group starts out shown.

Status comes from the server's thread shells: needs you, working, waiting, failed, idle. **Active / Today / All** picks which threads show. **Files**,
**Code** and **Agents** in the header show and hide each panel: turn Code off to see only agents.
Files and Agents can be resized by dragging their edge;
double-clicking the agents panel's edge sizes it to fit again.

### Opening it

- Sidebar footer → **Companion**, or the command palette: "Open companion".
- **Open in window** (desktop) puts it in its own window. That window follows the project open in
  T3's main window; picking another project holds until the main window changes project.
- **Open with T3** (in the window) opens the companion window every time T3 starts.

Code: `apps/web/src/components/companion/`. Layout and project-following are pure and
tested in `agentGraph.logic.test.ts`. The window reuses T3's thread pop-out machinery
(`threadPopoutStore.ts`), so it shares the main window's connection rather than opening another.

Typing in that window needs the fork's change to `patches/@pierre__diffs@1.7.0-beta.4.patch`: the editor
otherwise listens for clicks and selections only in the main window. Keep it when merging upstream.

## Run it in the desktop app

```sh
vp i
cd apps/web
vp build --watch
```

Then in T3 Code: **View → Use Custom Frontend…**, paste or browse to `apps/web/dist`,
**Trust and Use**. **View → Restore Bundled Frontend** switches back. See
`docs/user/custom-frontends.md`.

## Roadmap

1. Follow mode: the open file moves with the selected agent as it edits.
2. Timeline: a strip per agent showing when it worked, waited, and finished.

## Staying current

When the desktop app updates, rebase `companion` onto the matching `v<version>` tag from
`upstream` (see "Keep your fork up to date" in `docs/user/custom-frontends.md`). On Windows,
`gt generate` reorders the translation catalogs; keep only the added and removed keys.
