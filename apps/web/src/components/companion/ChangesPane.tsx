import type { RunId, VcsStatusResult } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useTheme } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import { DiffStatLabel } from "../chat/DiffStatLabel";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import { RelativeTime } from "../RelativeTime";
import { type ChangedFile, type TurnBreakdown, splitPath } from "./changes.logic";

/** Which diff the middle of the window shows. */
export type ChangeSource =
  | { readonly kind: "uncommitted" }
  | { readonly kind: "branch" }
  | { readonly kind: "turn"; readonly runId: RunId };

/**
 * What changed in a checkout: the files not committed yet, the branch as a whole, then the selected
 * agent's work turn by turn, each turn named by the prompt that started it.
 */
export function ChangesPane(props: {
  readonly status: VcsStatusResult | null;
  readonly error: string | null;
  readonly turns: ReadonlyArray<TurnBreakdown>;
  readonly source: ChangeSource;
  readonly selectedPath: string | null;
  readonly onSelect: (source: ChangeSource, path: string | null) => void;
}) {
  const gt = useGT();
  const { status, turns, source, selectedPath, onSelect } = props;
  // Turns the user opened or closed; the newest starts open.
  const [toggled, setToggled] = useState<ReadonlyMap<RunId, boolean>>(() => new Map());

  if (status === null && props.error !== null) {
    return (
      <p role="alert" className="px-3 py-2 text-destructive text-xs">
        {gt`Could not read the changes. ${{ error: props.error }}`}
      </p>
    );
  }
  if (status === null) {
    return (
      <p role="status" className="px-3 py-2 text-muted-foreground text-xs">
        <T>Loading changes…</T>
      </p>
    );
  }
  const { workingTree, branchChanges } = status;
  const uncommitted = workingTree.files.map((file) => ({
    path: file.path,
    additions: file.insertions,
    deletions: file.deletions,
  }));
  const uncommittedCount = workingTree.fileCount ?? uncommitted.length;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2">
      {status.isRepo ? (
        <>
          <SectionHeader
            title={gt`Uncommitted`}
            count={uncommittedCount}
            stat={
              uncommittedCount > 0 ? (
                <DiffStatLabel
                  layout="inline"
                  additions={workingTree.insertions}
                  deletions={workingTree.deletions}
                />
              ) : null
            }
          />
          {uncommittedCount === 0 ? (
            <p className="px-3 pb-1 text-muted-foreground text-xs">
              <T>Everything is committed.</T>
            </p>
          ) : (
            <FileRows
              files={uncommitted}
              selectedPath={source.kind === "uncommitted" ? selectedPath : null}
              onSelect={(path) => onSelect({ kind: "uncommitted" }, path)}
            />
          )}
          {uncommittedCount > uncommitted.length ? (
            <button
              type="button"
              onClick={() => onSelect({ kind: "uncommitted" }, null)}
              className="cursor-pointer px-3 py-1 text-left text-muted-foreground text-xs hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              {gt`${{ count: uncommittedCount - uncommitted.length }} more in the diff`}
            </button>
          ) : null}
          {branchChanges?.baseRef != null ? (
            <button
              type="button"
              aria-pressed={source.kind === "branch"}
              onClick={() => onSelect({ kind: "branch" }, null)}
              className={cn(
                "mx-1 mt-2 flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                source.kind === "branch" ? "bg-accent" : "hover:bg-accent/60",
              )}
            >
              <span className="min-w-0 flex-1 truncate font-medium">
                <T>
                  Everything since <Var>{branchChanges.baseRef}</Var>
                </T>
              </span>
              <DiffStatLabel
                layout="inline"
                additions={branchChanges.insertions}
                deletions={branchChanges.deletions}
              />
            </button>
          ) : null}
        </>
      ) : (
        <p className="px-3 py-2 text-muted-foreground text-xs">
          <T>This folder is not a git repository, so only turns are listed.</T>
        </p>
      )}

      <SectionHeader title={gt`By turn`} count={turns.length} stat={null} />
      {turns.length === 0 ? (
        <p className="px-3 text-muted-foreground text-xs">
          <T>This agent has not changed any files yet.</T>
        </p>
      ) : (
        <ol className="flex flex-col">
          {turns.map((turn, index) => {
            const open = toggled.get(turn.runId) ?? index === 0;
            const shown = source.kind === "turn" && source.runId === turn.runId;
            return (
              <li key={turn.runId} className="px-1">
                <div
                  className={cn(
                    "flex items-start rounded-md",
                    shown && selectedPath === null ? "bg-accent" : "hover:bg-accent/60",
                  )}
                >
                  <button
                    type="button"
                    aria-label={open ? gt`Hide files` : gt`Show files`}
                    aria-expanded={open}
                    onClick={() => setToggled((current) => new Map(current).set(turn.runId, !open))}
                    className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <ChevronRightIcon
                      className={cn("size-3.5 transition-transform", open && "rotate-90")}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelect({ kind: "turn", runId: turn.runId }, null)}
                    className="flex min-w-0 flex-1 cursor-pointer flex-col rounded-md py-1 pr-2 text-left text-xs focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <span className="w-full truncate font-medium">
                      {turn.prompt ?? gt`Turn ${{ count: turn.turn }}`}
                    </span>
                    <span className="flex w-full items-center gap-2 text-muted-foreground">
                      <span className="min-w-0 flex-1 truncate">
                        {turn.count === 1 ? gt`1 file` : gt`${{ count: turn.count }} files`}
                        {" · "}
                        <RelativeTime timestamp={turn.completedAt} />
                      </span>
                      <DiffStatLabel
                        layout="inline"
                        additions={turn.additions}
                        deletions={turn.deletions}
                      />
                    </span>
                  </button>
                </div>
                {open ? (
                  <FileRows
                    nested
                    files={turn.files}
                    selectedPath={shown ? selectedPath : null}
                    onSelect={(path) => onSelect({ kind: "turn", runId: turn.runId }, path)}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function SectionHeader(props: {
  readonly title: string;
  readonly count: number;
  readonly stat: ReactNode;
}) {
  return (
    <h3 className="flex items-center gap-2 px-3 pt-3 pb-1 font-medium text-muted-foreground text-xs">
      {props.title}
      <span className="rounded-full bg-muted px-1.5 tabular-nums">{props.count}</span>
      <span className="ml-auto">{props.stat}</span>
    </h3>
  );
}

function FileRows(props: {
  readonly files: ReadonlyArray<ChangedFile>;
  readonly selectedPath: string | null;
  readonly nested?: boolean;
  readonly onSelect: (path: string) => void;
}) {
  const { resolvedTheme } = useTheme();
  return (
    <ul className={cn("flex flex-col", props.nested ? "pl-5" : "px-1")}>
      {props.files.map((file) => {
        const { name, folder } = splitPath(file.path);
        const selected = file.path === props.selectedPath;
        return (
          <li key={file.path}>
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => props.onSelect(file.path)}
              className={cn(
                "flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                selected ? "bg-accent" : "hover:bg-accent/60",
              )}
            >
              <PierreEntryIcon
                pathValue={file.path}
                kind="file"
                theme={resolvedTheme}
                className="size-3.5"
              />
              <span className="max-w-3/4 shrink-0 truncate">{name}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{folder}</span>
              <DiffStatLabel
                layout="inline"
                additions={file.additions}
                deletions={file.deletions}
              />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
