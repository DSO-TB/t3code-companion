import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { AppWindowIcon, ExternalLinkIcon, MaximizeIcon, PictureInPicture2Icon } from "lucide-react";
import { useRef, useState } from "react";

import { isElectron } from "~/env";
import { useProjects, useThreadShells } from "../../state/entities";
import { popOutThread } from "../../threadPopoutActions";
import { threadPopoutsSupported } from "../../threadPopoutStore";
import { buildThreadRouteParams } from "../../threadRoutes";
import { RelativeTime } from "../RelativeTime";
import { Button } from "../ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import {
  ActivityDot,
  AgentGraphCanvas,
  type CanvasView,
  INITIAL_VIEW,
  fitView,
  useActivityLabel,
  useNodeLabels,
} from "./AgentGraphCanvas";
import {
  type AgentActivity,
  type AgentGraphScope,
  type AgentNode,
  NODE_HEIGHT,
  NODE_WIDTH,
  agentWorkspaceRoot,
  buildAgentGraph,
  lastVisitedProjectId,
  resolveCompanionProject,
} from "./agentGraph.logic";
import { CodePane } from "./CodePane";
import {
  companionWindowSupported,
  openCompanionWindow,
  readCompanionAutoOpen,
  writeCompanionAutoOpen,
} from "./companionWindowStore";
import { ThreadOutline } from "./ThreadOutline";

type CompanionLayout = "split" | "map" | "code";

const SUMMARY_ORDER: ReadonlyArray<AgentActivity> = ["needs-you", "working", "waiting", "failed"];

function shellRef(shell: EnvironmentThreadShell): ScopedThreadRef {
  return { environmentId: shell.environmentId, threadId: shell.id };
}

/**
 * The companion: a project's threads broken down by top-level thread, the map of how its agents
 * relate, and the code of whichever agent is selected. Drawn as a page in the main window, or in
 * a desktop window of its own, where it follows the project the main window shows.
 */
export function CompanionView(props: {
  readonly surface: "page" | "window";
  /** The project of the thread the main window shows, when it shows one. */
  readonly mainProjectId: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const activityLabel = useActivityLabel();
  const labels = useNodeLabels();
  const shells = useThreadShells();
  const projects = useProjects().filter((project) => project.archivedAt == null);
  const [now] = useState(() => Date.now());
  const [pick, setPick] = useState<{ projectId: string; mainProjectId: string | null } | null>(
    null,
  );
  const [scope, setScope] = useState<AgentGraphScope>("recent");
  const [layout, setLayout] = useState<CompanionLayout>("split");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [view, setView] = useState<CanvasView>(INITIAL_VIEW);
  const [autoOpen, setAutoOpen] = useState(readCompanionAutoOpen);
  const mapHostRef = useRef<HTMLDivElement>(null);

  const projectId = resolveCompanionProject({
    pick,
    mainProjectId: props.mainProjectId,
    lastVisitedProjectId: lastVisitedProjectId(shells),
    availableProjectIds: projects.map((project) => project.id),
  });
  const project = projects.find((candidate) => candidate.id === projectId) ?? null;
  const graph = buildAgentGraph({ shells, projectId, scope, now });
  const selected = graph.nodes.find((node) => node.key === selectedKey) ?? null;
  // The code follows the selected agent; with nothing selected, the busiest thread.
  const focused =
    (selected?.shell != null ? selected : null) ??
    (selected !== null
      ? (graph.lanes.find((lane) => lane.key === selected.laneKey)?.root ?? null)
      : null) ??
    graph.lanes[0]?.root ??
    null;
  const focusedShell = focused?.shell ?? null;
  const codeRoot =
    project === null ? null : agentWorkspaceRoot(focusedShell, project.workspaceRoot);

  const openThread = (node: AgentNode) => {
    if (node.shell === null) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(shellRef(node.shell)),
    });
  };
  const fit = () => {
    const host = mapHostRef.current;
    if (host === null) return;
    setView(fitView(graph, host.clientWidth, host.clientHeight));
  };
  /** Selects a node and, when the map is showing, brings it into view. */
  const selectAndReveal = (key: string) => {
    setSelectedKey(key);
    const node = graph.nodes.find((candidate) => candidate.key === key);
    const host = mapHostRef.current;
    if (node === undefined || host === null) return;
    setView((current) => ({
      ...current,
      x: host.clientWidth / 2 - (node.x + NODE_WIDTH / 2) * current.k,
      y: host.clientHeight / 2 - (node.y + NODE_HEIGHT / 2) * current.k,
    }));
  };
  const openInBrowserWindow = () => {
    window.open(window.location.href, "t3-companion", "popup,width=1440,height=900");
  };

  const showMap = layout !== "code";
  const showCode = layout !== "map";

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
            aria-label={gt`Which threads to show`}
            value={[scope]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "active" || value === "recent" || value === "all") setScope(value);
            }}
          >
            <Toggle value="active">{gt`Active`}</Toggle>
            <Toggle value="recent">{gt`Today`}</Toggle>
            <Toggle value="all">{gt`All`}</Toggle>
          </ToggleGroup>
          <ToggleGroup
            aria-label={gt`Layout`}
            value={[layout]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "split" || value === "map" || value === "code") setLayout(value);
            }}
          >
            <Toggle value="split">{gt`Split`}</Toggle>
            <Toggle value="map">{gt`Map`}</Toggle>
            <Toggle value="code">{gt`Code`}</Toggle>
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
            <Label>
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

      <div className="flex items-center gap-3 border-b px-4 py-1.5 text-muted-foreground text-xs">
        {SUMMARY_ORDER.map((activity) => (
          <span key={activity} className="inline-flex items-center gap-1.5 tabular-nums">
            <ActivityDot activity={activity} />
            {activityLabel(activity)}
            <span className="text-foreground">{graph.counts[activity]}</span>
          </span>
        ))}
        <span className="ml-auto truncate">
          {props.surface === "window" ? (
            <T>Follows the project open in T3.</T>
          ) : (
            <T>Click an agent to see its code. Double-click to open its thread.</T>
          )}
        </span>
      </div>

      {graph.lanes.length === 0 ? (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyTitle>
              <T>No agents to show</T>
            </EmptyTitle>
            <EmptyDescription>
              {scope === "all" ? (
                <T>This project has no threads yet.</T>
              ) : (
                <T>Nothing is running here. Show more with Today or All.</T>
              )}
            </EmptyDescription>
          </EmptyHeader>
          {scope !== "all" ? (
            <EmptyContent>
              <Button variant="outline" size="sm" onClick={() => setScope("all")}>
                <T>Show all threads</T>
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-80 shrink-0 flex-col border-r">
            <ThreadOutline
              graph={graph}
              selectedKey={focused?.key ?? null}
              onSelect={selectAndReveal}
              onOpen={(key) => {
                const node = graph.nodes.find((candidate) => candidate.key === key);
                if (node !== undefined) openThread(node);
              }}
            />
          </aside>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {focused !== null ? (
              <div className="flex shrink-0 items-center gap-3 border-b px-3 py-2">
                <ActivityDot activity={focused.activity} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium text-sm">{labels.title(focused)}</span>
                  <span className="truncate text-muted-foreground text-xs">
                    {activityLabel(focused.activity)}
                    {focusedShell?.modelSelection?.model
                      ? ` · ${focusedShell.modelSelection.model}`
                      : null}
                    {focusedShell?.branch ? ` · ${focusedShell.branch}` : null}
                    {focusedShell ? (
                      <>
                        {" · "}
                        <RelativeTime timestamp={focusedShell.updatedAt} />
                      </>
                    ) : null}
                  </span>
                </div>
                {showMap ? (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt`Fit map to view`}
                    onClick={fit}
                  >
                    <MaximizeIcon />
                  </Button>
                ) : null}
                {focusedShell !== null ? (
                  <>
                    <Button size="sm" variant="outline" onClick={() => openThread(focused)}>
                      <T>Open thread</T>
                    </Button>
                    {threadPopoutsSupported ? (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={gt`Pop out this thread`}
                        onClick={() => popOutThread(shellRef(focusedShell))}
                      >
                        <PictureInPicture2Icon />
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}
            {showMap ? (
              <div
                ref={mapHostRef}
                className={showCode ? "flex min-h-0 basis-2/5 border-b" : "flex min-h-0 flex-1"}
              >
                <AgentGraphCanvas
                  graph={graph}
                  selectedKey={focused?.key ?? null}
                  onSelect={(key) => setSelectedKey(key)}
                  onOpen={openThread}
                  view={view}
                  onViewChange={setView}
                />
              </div>
            ) : null}
            {showCode ? (
              project !== null && codeRoot !== null && focusedShell !== null ? (
                <CodePane
                  key={`${focusedShell.environmentId}:${codeRoot}`}
                  environmentId={focusedShell.environmentId}
                  threadRef={shellRef(focusedShell)}
                  cwd={codeRoot}
                  projectName={project.title}
                  projectId={project.id}
                  agentTitle={labels.title(focused!)}
                  onWorktree={focusedShell.worktreePath !== null}
                />
              ) : (
                <Empty className="flex-1">
                  <EmptyHeader>
                    <EmptyDescription>
                      <T>Select an agent to see its code.</T>
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
