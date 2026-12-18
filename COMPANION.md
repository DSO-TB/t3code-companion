# T3 Code Companion

A personal fork of [T3 Code](https://github.com/pingdotgg/t3code) that adds a companion for watching
agents work and reading their code. Work happens on the `companion` branch, based on the release
tag matching the installed desktop app (currently `v0.1.16`).

## The Companion

One view, per project, in three parts:

- **Threads** (left): every top-level thread in the project, numbered, with the agents it started
  nested under it: subagents, forks, delegated tasks and workflow steps, each tagged with how it
  joined. Each thread shows a summary such as "4 agents · 1 working · 1 needs you".
- **Map** (top right): the same threads as lanes. Lane numbers match the list, so it is plain which
  agent belongs to which thread. Edges show how agents relate (subagent violet, fork blue,
  delegated amber and dashed, workflow green); an edge into a working agent animates.
- **Code** (bottom right): T3's own file browser and editor, opened on the selected agent's
  worktree (or the project root when it has none). Selecting a passage and commenting sends it
  to that agent's composer.

Status comes from the server's thread shells: needs you, working, waiting, failed, idle. Settled
and archived threads are dimmed. **Active / Today / All** picks which threads show;
**Split / Map / Code** picks the layout.

### Opening it

- Sidebar footer → **Companion**, or the command palette: "Open companion".
- **Open in window** (desktop) puts it in its own window. That window follows the project open in
  T3's main window; picking another project holds until the main window changes project.
- **Open with T3** (in the window) opens the companion window every time T3 starts.

Code: `apps/web/src/components/companion/`. Layout, lanes and project-following are pure and
tested in `agentGraph.logic.test.ts`. The window reuses T3's thread pop-out machinery
(`threadPopoutStore.ts`), so it shares the main window's connection rather than opening another.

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

1. Live file activity: highlight the files each agent is reading or editing, from its tool calls.
2. Changes view: each agent's diff against its base, beside the file browser.
3. Timeline: a strip per agent showing when it worked, waited, and finished.

## Staying current

When the desktop app updates, rebase `companion` onto the matching `v<version>` tag from
`upstream` (see "Keep your fork up to date" in `docs/user/custom-frontends.md`). On Windows,
`gt generate` reorders the translation catalogs; keep only the added and removed keys.
