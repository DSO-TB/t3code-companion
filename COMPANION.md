# T3 Code Companion

A personal fork of [T3 Code](https://github.com/pingdotgg/t3code) that adds a companion view for
watching agents work. Work happens on the `companion` branch, based on the release tag matching the
installed desktop app (currently `v0.1.16`).

## Agent map (`/companion`)

A live graph of every thread in a project:

- **Nodes** are threads. Workflow runs and threads on linked machines appear as dashed nodes.
- **Edges** show how agents relate: subagent (violet), fork (blue), delegated from another machine
  (amber, dashed), workflow step (green). An edge into a working agent animates.
- **Status** comes from the server's thread shells: needs you, working, waiting, failed, idle.
  Settled and archived threads are dimmed.
- **Scope**: Active (busy trees only), Today, or All. Pick one project or all of them.
- Click a node for details; double-click to open its thread; **Pop out** opens it in its own window
  (desktop), with T3's file browser and editor in its right panel.

Open it from the sidebar footer (network icon), or the command palette: "Open agent map".

Code: `apps/web/src/components/companion/` (layout logic is pure and tested in
`agentGraph.logic.test.ts`), route `apps/web/src/routes/_chat.companion.tsx`.

## Run it in the desktop app

```sh
vp i
cd apps/web
vp build --watch
```

Then in T3 Code: **View → Use Custom Frontend…**, browse to `apps/web/dist`, **Trust and Use**.
**View → Restore Bundled Frontend** switches back. See `docs/user/custom-frontends.md`.

## Roadmap

1. Embedded code pane: T3's file browser beside the map, following the selected agent's worktree.
2. Live file activity: highlight the files each agent is reading or editing, from its tool calls.
3. Companion window: open the map in its own desktop window automatically when a project opens.
4. Timeline: a strip per agent showing when it worked, waited, and finished.

## Staying current

When the desktop app updates, rebase `companion` onto the matching `v<version>` tag from
`upstream` (see "Keep your fork up to date" in `docs/user/custom-frontends.md`).
