import { describe, expect, it } from "vite-plus/test";

import { makeNodesWithThisDocument } from "./threadPopoutStore";

describe("another window's document", () => {
  it("makes nodes this page recognizes, from markup too", () => {
    // A frame has its own types, as a window does.
    const frame = document.createElement("iframe");
    document.body.append(frame);
    using _frame = { [Symbol.dispose]: () => frame.remove() };
    const child = frame.contentDocument!;
    makeNodesWithThisDocument(child);

    child.body.innerHTML = "<pre>const <b>a</b></pre>";
    const pre = child.body.firstElementChild!;
    expect(pre).toBeInstanceOf(HTMLPreElement);
    expect(pre).toBeInstanceOf(HTMLElement);
    expect(pre.firstChild).toBeInstanceOf(Text);
    expect(pre.querySelector("b")?.closest("pre")).toBe(pre);
    expect(child.createElement("div")).toBeInstanceOf(HTMLDivElement);
  });
});
