import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { AppWindowIcon, ExternalLinkIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { isElectron } from "~/env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useProjects, useThreadShells } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  type AgentGraphScope,
  type AgentNode,
  type CompanionPanes,
  agentActivity,
  agentWorkspaceRoot,
  buildAgentGraph,
  lastVisitedThread,
  resolveCompanionProject,
  threadNodeKey,
  togglePane,
} from "./agentGraph.logic";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { AgentsPanel } from "./AgentsPanel";
import { BottomDock } from "./BottomDock";
import { CodeWorkspace, type WorkspaceMode } from "./CodeWorkspace";
import { filePresence, NO_ACTIVITY } from "./liveActivity.logic";
import { useLiveActivities } from "./liveActivityState";
import {
  companionWindowSupported,
  openCompanionWindow,
  readCompanionAutoOpen,
  writeCompanionAutoOpen,
} from "./companionWindowStore";

const NO_PRESENCE: ReturnType<typeof filePresence> = new Map();
const PANES = ["files", "code", "agents"] as const;
const HIDDEN_GROUPS_KEY = "t3code.companion.hiddenGroups";
const HiddenGroups = Schema.Array(Schema.String);
const NO_HIDDEN_GROUPS: ReadonlyArray<string> = [];
/** Bounds what storage keeps for groups that no longer exist. */
const MAX_HIDDEN_GROUPS = 200;

/**
 * The companion, laid out as an editor: a project's files on the left, the open file in the middle,
 * and every agent working in the project along the bottom. Selecting an agent shows the checkout it
 * works in. Drawn as a page in the main window, or in a desktop window of its own, where it follows
 * the project the main window shows.
 */
export function CompanionView(props: {
  readonly surface: "page" | "window";
  /** The project of the thread the main window shows, when it shows one. */
  readonly mainProjectId: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const shells = useThreadShells();
  const projects = useProjects().filter((project) => project.archivedAt == null);
  const [now] = useState(() => Date.now());
  const [pick, setPick] = useState<{ projectId: string; mainProjectId: string | null } | null>(
    null,
  );
  const [scope, setScope] = useState<AgentGraphScope>("recent");
  const [hiddenGroups, setHiddenGroups] = useLocalStorage(
    HIDDEN_GROUPS_KEY,
    NO_HIDDEN_GROUPS,
    HiddenGroups,
  );
  const [finishedShownIn, setFinishedShownIn] = useState<ReadonlySet<string>>(() => new Set());
  const [panes, setPanes] = useState<CompanionPanes>({ files: true, code: true, agents: true });
  const [mode, setMode] = useState<WorkspaceMode>({ side: "files", main: "edit" });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  // The open file of each checkout, so going back to an agent goes back to its file.
  const [openPaths, setOpenPaths] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [autoOpen, setAutoOpen] = useState(readCompanionAutoOpen);

  const projectId = resolveCompanionProject({
    pick,
    mainProjectId: props.mainProjectId,
    lastVisitedProjectId: lastVisitedThread(shells)?.projectId ?? null,
    availableProjectIds: projects.map((project) => project.id),
  });
  const project = projects.find((candidate) => candidate.id === projectId) ?? null;
  const graph = buildAgentGraph({
    shells,
    projectId,
    scope,
    hiddenGroups: new Set(hiddenGroups),
    finishedShownIn,
    now,
  });
  const nodes = graph.lanes.flatMap((lane) => lane.nodes);
  const selected = nodes.find((node) => node.key === selectedKey) ?? null;
  // Until an agent is picked, the code is that of the thread the user had open last. It never
  // follows whichever agent is busiest: that would change the files under someone reading them.
  // A picked agent keeps its files open after its thread is settled or its group is hidden.
  const shell =
    selected?.shell ??
    shells.find(
      (candidate) => candidate.projectId === projectId && threadNodeKey(candidate) === selectedKey,
    ) ??
    lastVisitedThread(shells.filter((candidate) => candidate.projectId === projectId));
  const shown =
    selected ??
    (shell === null ? null : (nodes.find((node) => node.key === threadNodeKey(shell)) ?? null));
  const environmentId = shell?.environmentId ?? project?.environmentId ?? null;
  const cwd = agentWorkspaceRoot(shell, project?.workspaceRoot ?? null);
  const checkoutKey = `${environmentId}:${cwd}`;
  const checkoutActivity = shells
    .filter(
      (candidate) =>
        candidate.environmentId === environmentId &&
        (candidate.worktreePath === cwd ||
          (candidate.worktreePath === null &&
            candidate.projectId === projectId &&
            project?.workspaceRoot === cwd)),
    )
    .map((candidate) => `${candidate.id}=${candidate.runtime?.status ?? ""}`)
    .join();

  // Every agent at work in the project, whichever threads the panel is set to show.
  const working = shells
    .filter(
      (candidate) =>
        candidate.projectId === projectId &&
        candidate.archivedAt === null &&
        agentActivity(candidate) === "working",
    )
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const activities = useLiveActivities(
    working.map((candidate) => ({
      environmentId: candidate.environmentId,
      threadId: candidate.id,
    })),
  );
  const presence =
    cwd === null
      ? NO_PRESENCE
      : filePresence(
          working
            .filter((candidate) => candidate.environmentId === environmentId)
            .map((candidate) => ({
              title: candidate.title.trim() || gt`Untitled thread`,
              root: agentWorkspaceRoot(candidate, project?.workspaceRoot ?? null),
              activity:
                activities.get(
                  scopedThreadKey({
                    environmentId: candidate.environmentId,
                    threadId: candidate.id,
                  }),
                ) ?? NO_ACTIVITY,
            })),
          cwd,
        );

  const shownPanes = PANES.filter((pane) => panes[pane] && (pane !== "files" || panes.code));

  const openThread = (node: AgentNode) => {
    if (node.shell === null) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({
        environmentId: node.shell.environmentId,
        threadId: node.shell.id,
      }),
    });
  };
  const openInBrowserWindow = () => {
    window.open(window.location.href, "t3-companion", "popup,width=1440,height=900");
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <WorkspaceBreadcrumb ariaLabel={gt`Companion breadcrumb`} className="flex-1">
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">
              <T>Companion</T>
            </h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        <div className="flex shrink-0 items-center gap-2">
          <Select
            value={projectId ?? ""}
            onValueChange={(value) => {
              if (value === null || value === "") return;
              setSelectedKey(null);
              setPick({ projectId: value, mainProjectId: props.mainProjectId });
            }}
          >
            <SelectTrigger aria-label={gt`Project`} className="min-w-44" size="sm">
              <SelectValue>{project?.title ?? gt`No project`}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {projects.map((candidate) => (
                <SelectItem key={`${candidate.environmentId}:${candidate.id}`} value={candidate.id}>
                  {candidate.title}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <ToggleGroup
            multiple
            aria-label={gt`Panels to show`}
            value={shownPanes}
            onValueChange={(next) => {
              const toggled = PANES.find(
                (pane) => next.includes(pane) !== shownPanes.includes(pane),
              );
              if (toggled !== undefined) setPanes(togglePane(panes, toggled));
            }}
          >
            <Toggle value="files" disabled={!panes.code}>{gt`Files`}</Toggle>
            <Toggle value="code">{gt`Code`}</Toggle>
            <Toggle value="agents">{gt`Agents`}</Toggle>
          </ToggleGroup>
          {props.surface === "page" && companionWindowSupported ? (
            <Button size="sm" variant="outline" onClick={() => void openCompanionWindow()}>
              <AppWindowIcon />
              <T>Open in window</T>
            </Button>
          ) : null}
          {props.surface === "page" && !companionWindowSupported ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Open the companion in its own window`}
              onClick={openInBrowserWindow}
            >
              <ExternalLinkIcon />
            </Button>
          ) : null}
          {props.surface === "window" ? (
            <Label className="shrink-0 whitespace-nowrap">
              <Switch
                size="sm"
                checked={autoOpen}
                onCheckedChange={(checked) => {
                  setAutoOpen(Boolean(checked));
                  writeCompanionAutoOpen(Boolean(checked));
                }}
              />
              <T>Open with T3</T>
            </Label>
          ) : null}
        </div>
      </WorkspacePageHeader>

      {project === null || environmentId === null || cwd === null ? (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyTitle>
              <T>No project open</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>Pick a project above to see its files and agents.</T>
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : panes.code ? (
        <CodeWorkspace
          key={checkoutKey}
          environmentId={environmentId}
          cwd={cwd}
          projectName={project.title}
          projectId={project.id}
          threadRef={shell === null ? null : { environmentId, threadId: shell.id }}
          worktreeOf={
            shell !== null && shell.worktreePath !== null && cwd !== project.workspaceRoot
              ? shell.title.trim() || gt`Untitled thread`
              : null
          }
          checkoutActivity={checkoutActivity}
          presence={presence}
          mode={mode}
          onModeChange={setMode}
          showTree={panes.files}
          openPath={openPaths.get(checkoutKey) ?? null}
          onOpenPath={(path) => setOpenPaths((current) => new Map(current).set(checkoutKey, path))}
        />
      ) : null}
      {panes.agents && project !== null ? (
        <BottomDock fill={!panes.code}>
          <AgentsPanel
            graph={graph}
            activities={activities}
            scope={scope}
            onScopeChange={setScope}
            onHideGroups={(keys, hidden) =>
              setHiddenGroups((current) => {
                const others = current.filter((key) => !keys.includes(key));
                return hidden ? [...others, ...keys].slice(-MAX_HIDDEN_GROUPS) : others;
              })
            }
            onShowFinished={(laneKey, show) =>
              setFinishedShownIn((current) => {
                const next = new Set(current);
                if (show) next.add(laneKey);
                else next.delete(laneKey);
                return next;
              })
            }
            selected={shown}
            onSelect={setSelectedKey}
            onOpenThread={openThread}
          />
        </BottomDock>
      ) : null}
    </div>
  );
}
