import { commandDisplayText } from "@t3tools/client-runtime/work-log/command-label";
import { classifyToolActivity, collectToolFilePaths } from "@t3tools/shared/toolActivity";

import { resolveDiffPathForWorkspace } from "../../diffFileActions";

/** The parts of a tool call the live view reads. */
export interface ActivityItem {
  readonly item: {
    readonly type: string;
    readonly status: string;
    readonly runId?: string | null | undefined;
    readonly title?: string | null | undefined;
    readonly fileName?: string | undefined;
    readonly changes?: ReadonlyArray<{ readonly path: string }> | undefined;
    readonly input?: unknown;
    readonly pattern?: string | undefined;
    readonly patterns?: ReadonlyArray<string> | undefined;
    readonly toolName?: string | null | undefined;
    readonly viewedImagePath?: string | undefined;
  };
}

export type ActionKind = "edit" | "read" | "search" | "command" | "tool";

/** An agent's latest tool call. */
export interface AgentAction {
  readonly kind: ActionKind;
  /** The file, command, search or tool; null when the provider named none. */
  readonly target: string | null;
  /** Still running, rather than the last thing it did. */
  readonly running: boolean;
}

export interface FileTouch {
  /** As the provider named it: absolute, or from the agent's folder. */
  readonly path: string;
  readonly kind: "edit" | "read";
}

export interface LiveActivity {
  readonly action: AgentAction | null;
  /** The file it is on: the last one it read or edited. */
  readonly current: FileTouch | null;
  /** Every file it has edited since its current turn began. */
  readonly edited: ReadonlyArray<string>;
}

export const NO_ACTIVITY: LiveActivity = { action: null, current: null, edited: [] };

const RUNNING_STATUSES = new Set(["pending", "running", "waiting"]);

function firstLine(text: string): string | null {
  const line = text
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry !== "");
  return line ?? null;
}

function describe(item: ActivityItem["item"]): {
  readonly kind: ActionKind;
  readonly target: string | null;
  readonly paths: ReadonlyArray<string>;
} | null {
  switch (item.type) {
    case "file_change": {
      const changed = item.changes?.map((change) => change.path) ?? [];
      const paths = changed.length > 0 ? changed : item.fileName ? [item.fileName] : [];
      return { kind: "edit", target: paths[0] ?? null, paths };
    }
    case "command_execution": {
      const command = typeof item.input === "string" ? commandDisplayText(item.input) : "";
      return { kind: "command", target: firstLine(command), paths: [] };
    }
    case "file_search":
      return { kind: "search", target: item.pattern ?? null, paths: [] };
    case "web_search":
      return { kind: "search", target: item.patterns?.[0] ?? null, paths: [] };
    case "dynamic_tool": {
      const action = classifyToolActivity({
        itemType: "dynamic_tool_call",
        ...(item.title ? { title: item.title } : {}),
        data: item.toolName ? { toolName: item.toolName } : {},
      });
      const paths =
        item.viewedImagePath !== undefined
          ? [item.viewedImagePath]
          : collectToolFilePaths({ input: item.input });
      if (item.viewedImagePath !== undefined || action === "read") {
        return { kind: "read", target: paths[0] ?? null, paths };
      }
      if (action === "file_change") return { kind: "edit", target: paths[0] ?? null, paths };
      return {
        kind: action === "search" ? "search" : "tool",
        target: item.title ?? item.toolName ?? null,
        paths: [],
      };
    }
    default:
      return null;
  }
}

/** What an agent is doing, from the tool calls of its latest turn. */
export function liveActivity(history: ReadonlyArray<ActivityItem>): LiveActivity {
  let runId: string | null = null;
  let action: AgentAction | null = null;
  let current: FileTouch | null = null;
  const edited = new Set<string>();
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const { item } = history[index]!;
    if (item.runId != null) {
      runId ??= item.runId;
      if (item.runId !== runId) break;
    }
    const described = describe(item);
    if (described === null) continue;
    action ??= {
      kind: described.kind,
      target: described.target,
      running: RUNNING_STATUSES.has(item.status),
    };
    const touched = described.paths[0];
    if (touched !== undefined && (described.kind === "edit" || described.kind === "read")) {
      current ??= { path: touched, kind: described.kind };
    }
    // A failed or declined edit left the file as it was.
    if (described.kind === "edit" && item.status !== "failed" && item.status !== "cancelled") {
      for (const path of described.paths) edited.add(path);
    }
  }
  return { action, current, edited: [...edited] };
}

export interface WorkingAgent {
  readonly title: string;
  /** The folder it works in. */
  readonly root: string | null;
  readonly activity: LiveActivity;
}

export interface FilePresence {
  /** Agents whose latest file this is. */
  readonly here: ReadonlyArray<string>;
  /** Whether one of those is editing it, rather than reading. */
  readonly editing: boolean;
  /** Agents that edited it this turn, including any here. */
  readonly editedBy: ReadonlyArray<string>;
}

/** The files working agents are on in one checkout, by path from its root. */
export function filePresence(
  agents: ReadonlyArray<WorkingAgent>,
  root: string,
): ReadonlyMap<string, FilePresence> {
  const files = new Map<string, { here: string[]; editing: boolean; editedBy: string[] }>();
  const entry = (path: string) => {
    const relative = resolveDiffPathForWorkspace({
      filePath: path,
      workspaceRoot: root,
      repositoryRoot: undefined,
    });
    if (relative === null) return null;
    let file = files.get(relative);
    if (file === undefined) {
      file = { here: [], editing: false, editedBy: [] };
      files.set(relative, file);
    }
    return file;
  };
  for (const agent of agents) {
    if (agent.root !== root) continue;
    const { current, edited } = agent.activity;
    for (const path of edited) entry(path)?.editedBy.push(agent.title);
    if (current === null) continue;
    const file = entry(current.path);
    if (file === null) continue;
    file.here.push(agent.title);
    if (current.kind === "edit") file.editing = true;
  }
  return files;
}

/** The folders above files agents are on now, so a closed folder can say someone is inside. */
export function occupiedFolders(
  files: ReadonlyMap<string, FilePresence>,
): ReadonlyMap<string, ReadonlyArray<string>> {
  const folders = new Map<string, string[]>();
  for (const [path, presence] of files) {
    if (presence.here.length === 0) continue;
    for (let slash = path.lastIndexOf("/"); slash > 0; slash = path.lastIndexOf("/", slash - 1)) {
      const folder = path.slice(0, slash);
      const agents = folders.get(folder) ?? [];
      for (const agent of presence.here) if (!agents.includes(agent)) agents.push(agent);
      folders.set(folder, agents);
    }
  }
  return folders;
}
