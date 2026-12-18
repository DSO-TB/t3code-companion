import { describe, expect, it } from "vite-plus/test";

import {
  type ActivityItem,
  NO_ACTIVITY,
  filePresence,
  liveActivity,
  occupiedFolders,
} from "./liveActivity.logic";

const call = (item: Partial<ActivityItem["item"]> & { type: string }): ActivityItem => ({
  item: { status: "completed", runId: "run-2", ...item },
});
const edit = (fileName: string, extra = {}) => call({ type: "file_change", fileName, ...extra });
const read = (path: string, extra = {}) =>
  call({ type: "dynamic_tool", toolName: "Read", input: { file_path: path }, ...extra });

describe("what an agent is doing", () => {
  it("reports the latest call and keeps the last file through a command", () => {
    const activity = liveActivity([
      read("/repo/src/a.ts"),
      edit("/repo/src/b.ts"),
      call({ type: "command_execution", input: "npm test\nmore", status: "running" }),
      call({ type: "assistant_message" }),
    ]);
    expect(activity.action).toEqual({ kind: "command", target: "npm test", running: true });
    expect(activity.current).toEqual({ path: "/repo/src/b.ts", kind: "edit" });
    expect(activity.edited).toEqual(["/repo/src/b.ts"]);
  });

  it("reads the file a read tool was given", () => {
    const activity = liveActivity([read("/repo/src/a.ts", { status: "running" })]);
    expect(activity.action).toEqual({ kind: "read", target: "/repo/src/a.ts", running: true });
    expect(activity.current?.kind).toBe("read");
  });

  it("forgets files from earlier turns and edits that failed", () => {
    const activity = liveActivity([
      edit("/repo/old.ts", { runId: "run-1" }),
      edit("/repo/failed.ts", { status: "failed" }),
      edit("/repo/new.ts"),
    ]);
    expect(activity.edited).toEqual(["/repo/new.ts"]);
  });

  it("counts every file of an edit that changes several", () => {
    const changes = [{ path: "a.ts" }, { path: "b.ts" }];
    expect(liveActivity([edit("2 files", { changes })]).edited).toEqual(["a.ts", "b.ts"]);
  });

  it("is empty for a thread with no tool calls", () => {
    expect(liveActivity([])).toEqual(NO_ACTIVITY);
  });
});

describe("agents in the file tree", () => {
  const agent = (title: string, root: string, items: ReadonlyArray<ActivityItem>) => ({
    title,
    root,
    activity: liveActivity(items),
  });

  it("places absolute and relative paths in the checkout they belong to", () => {
    const files = filePresence(
      [
        agent("one", "/repo", [edit("/repo/src/a.ts"), read("src/b.ts")]),
        agent("two", "/repo", [edit("src/a.ts")]),
        agent("elsewhere", "/wt", [edit("/wt/src/a.ts")]),
      ],
      "/repo",
    );
    expect(files.get("src/a.ts")).toEqual({
      here: ["two"],
      editing: true,
      editedBy: ["one", "two"],
    });
    expect(files.get("src/b.ts")).toEqual({ here: ["one"], editing: false, editedBy: [] });
    expect(files.size).toBe(2);
  });

  it("matches Windows paths whatever their separators", () => {
    const files = filePresence(
      [agent("one", "C:\\repo", [edit("C:\\repo\\src\\a.ts")])],
      "C:\\repo",
    );
    expect([...files.keys()]).toEqual(["src/a.ts"]);
  });

  it("marks every folder above a file someone is on, but not one only edited earlier", () => {
    const files = filePresence(
      [agent("one", "/repo", [edit("/repo/lib/done.ts"), edit("/repo/src/cart/total.ts")])],
      "/repo",
    );
    expect([...occupiedFolders(files)]).toEqual([
      ["src/cart", ["one"]],
      ["src", ["one"]],
    ]);
  });
});
