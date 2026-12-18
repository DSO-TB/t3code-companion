import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import appCss from "~/index.css?inline";
import { render } from "../../../test/render";
import { AgentsPanel } from "./AgentsPanel";
import { buildAgentGraph } from "./agentGraph.logic";

function shell(id: string, title: string, parent: string | null = null, status = "completed") {
  return {
    environmentId: "env-1",
    id,
    projectId: "project-1",
    title,
    modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
    branch: null,
    worktreePath: null,
    lineage: {
      parentThreadId: parent,
      relationshipToParent: parent === null ? null : "subagent",
      rootThreadId: parent ?? id,
    },
    forkedFrom: null,
    delegatedFrom: null,
    workflowRun: null,
    runtime: { status },
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    updatedAt: "2026-12-17T11:00:00.000Z",
  } as unknown as EnvironmentThreadShell;
}

const graph = buildAgentGraph({
  shells: [
    shell("checkout", "Rework the checkout flow"),
    shell("cart", "Build the cart page", "checkout", "running"),
    shell("docs", "Update the docs"),
  ],
  projectId: "project-1",
  scope: "all",
  now: 0,
});

const activities = new Map([
  [
    "env-1:cart",
    {
      action: { kind: "edit", target: "/repo/src/cart/total.ts", running: true },
      current: null,
      edited: [],
    } as const,
  ],
]);

function panel(onSelect: (key: string) => void = () => {}) {
  return (
    <AgentsPanel
      graph={graph}
      activities={activities}
      scope="all"
      onScopeChange={() => {}}
      onHideGroups={() => {}}
      onShowFinished={() => {}}
      selected={null}
      onSelect={onSelect}
      onOpenThread={() => {}}
    />
  );
}

describe("the agents panel", () => {
  it("keeps the agents a thread started inside that thread's own block", async () => {
    await using screen = await render(panel());
    const blocks = screen.getByRole("listitem");
    expect(blocks.elements()).toHaveLength(2);
    const block = blocks.nth(0);
    await expect.element(block.getByText("Rework the checkout flow")).toBeVisible();
    await expect.element(block.getByText("Build the cart page")).toBeVisible();
    await expect.element(block.getByText("2 agents · 1 working")).toBeVisible();
    expect(block.getByText("Update the docs").query()).toBeNull();
  });

  it("says what a working agent is doing", async () => {
    await using screen = await render(panel());
    await expect.element(screen.getByText("Editing total.ts")).toBeVisible();
  });

  it("selects the agent that was clicked", async () => {
    const onSelect = vi.fn();
    await using screen = await render(panel(onSelect));
    await screen.getByRole("button", { name: /Build the cart page/ }).click();
    expect(onSelect).toHaveBeenCalledWith("t:env-1:cart");
  });

  it("folds a thread's agents into its card", async () => {
    // Cards are placed by the stylesheet; without it they stack and cover each other's buttons.
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    using _style = { [Symbol.dispose]: () => style.remove() };
    await using screen = await render(panel());
    await screen.getByRole("button", { name: "Hide the agents it started" }).click();
    expect(screen.getByText("Build the cart page").query()).toBeNull();
    await expect.element(screen.getByText("2 agents · 1 working")).toBeVisible();
  });

  it("opens and puts away a thread's finished subagents", async () => {
    function Panel() {
      const [shownIn, setShownIn] = useState<ReadonlySet<string>>(new Set());
      return (
        <AgentsPanel
          graph={buildAgentGraph({
            shells: [
              shell("checkout", "Rework the checkout flow"),
              shell("cart", "Build the cart page", "checkout"),
              shell("pay", "Add card payments", "checkout"),
            ],
            projectId: "project-1",
            scope: "all",
            finishedShownIn: shownIn,
            now: 0,
          })}
          activities={new Map()}
          scope="all"
          onScopeChange={() => {}}
          onHideGroups={() => {}}
          onShowFinished={(key, shown) => setShownIn(new Set(shown ? [key] : []))}
          selected={null}
          onSelect={() => {}}
          onOpenThread={() => {}}
        />
      );
    }
    await using screen = await render(<Panel />);
    const finished = screen.getByRole("button", { name: "2 finished subagents" });
    await expect.element(finished).toBeVisible();
    expect(screen.getByText("Build the cart page").query()).toBeNull();
    await finished.click();
    await expect.element(screen.getByText("Build the cart page")).toBeInTheDocument();
    await expect.element(screen.getByText("Add card payments")).toBeInTheDocument();
    await finished.click();
    await expect.element(screen.getByText("Build the cart page")).not.toBeInTheDocument();
  });

  it("hides and shows agents by group", async () => {
    const grouped = (id: string, title: string, name: string) =>
      ({ ...shell(id, title), group: { id: `g-${name}`, name } }) as EnvironmentThreadShell;
    function Panel() {
      const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
      return (
        <AgentsPanel
          graph={buildAgentGraph({
            shells: [
              grouped("cart", "Build the cart", "Cart"),
              grouped("auth", "Fix login", "Auth"),
            ],
            projectId: "project-1",
            scope: "all",
            hiddenGroups: hidden,
            now: 0,
          })}
          activities={new Map()}
          scope="all"
          onScopeChange={() => {}}
          onHideGroups={(keys, hide) =>
            setHidden((current) =>
              hide
                ? new Set([...current, ...keys])
                : new Set([...current].filter((key) => !keys.includes(key))),
            )
          }
          onShowFinished={() => {}}
          selected={null}
          onSelect={() => {}}
          onOpenThread={() => {}}
        />
      );
    }
    await using screen = await render(<Panel />);
    await screen.getByRole("button", { name: "Groups" }).click();
    await screen.getByRole("menuitem", { name: "Hide all" }).click();
    await expect.element(screen.getByText("Build the cart")).not.toBeInTheDocument();
    await screen.getByRole("menuitemcheckbox", { name: /Auth/ }).click();
    await expect.element(screen.getByText("Fix login")).toBeInTheDocument();
    expect(screen.getByText("Build the cart").query()).toBeNull();
    await expect.element(screen.getByText("Groups: 1 hidden")).toBeInTheDocument();
  });
});
