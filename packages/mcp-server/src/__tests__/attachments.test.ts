// Attachments live in `<note>-md-images/files/` and may have a markdown
// extension (an attached .md or .txt). The read tools must never list, read
// or search them, and the write tools must not touch them.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  connect,
  callTool,
  firstText,
  ALL_ENABLED,
  type Harness,
} from "./harness.js";
import { makeWorkspace, cleanup, writeFile } from "./fixtures.js";

interface TreeNode {
  name: string;
  path: string;
  type: "file" | "folder";
  children?: TreeNode[];
}

function flatten(nodes: TreeNode[]): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    out.push(n.path);
    if (n.children) out.push(...flatten(n.children));
  }
  return out;
}

describe("attachment folders are invisible to the tools", () => {
  let root: string;
  let h: Harness;

  beforeEach(async () => {
    root = makeWorkspace();
    writeFile(root, "a.md", "# A\n\nnote body NOTEWORD\n");
    writeFile(
      root,
      "a-md-images/files/meeting.md",
      "# M\n\nATTACHWORD in an attached md\n",
    );
    writeFile(
      root,
      "a-md-images/files/todo.txt",
      "ATTACHWORD in an attached txt\n",
    );
    writeFile(root, "a-md-images/files/report.pdf", "%PDF ATTACHWORD");
    writeFile(root, "a-md-images/image-1.png", "png");
    h = await connect(root, { config: ALL_ENABLED });
  });

  afterEach(async () => {
    await h.close();
    cleanup(root);
  });

  it("list_files (recursive) shows the note and no attachment", async () => {
    const res = await callTool(h, "list_files", { recursive: true });
    const all = flatten(
      (JSON.parse(firstText(res)) as { entries: TreeNode[] }).entries,
    );
    expect(all).toContain("a.md");
    expect(all.some((p) => p.includes("files"))).toBe(false);
    expect(all.some((p) => p.includes("meeting.md"))).toBe(false);
    expect(all.some((p) => p.includes("todo.txt"))).toBe(false);
  });

  it("list_files on the attachments folder itself returns nothing", async () => {
    const res = await callTool(h, "list_files", { path: "a-md-images/files" });
    const data = JSON.parse(firstText(res)) as { entries: TreeNode[] };
    expect(data.entries).toEqual([]);
  });

  it("list_files on the sidecar folder does not show files/", async () => {
    const res = await callTool(h, "list_files", { path: "a-md-images" });
    const data = JSON.parse(firstText(res)) as { entries: TreeNode[] };
    expect(data.entries.map((e) => e.name)).not.toContain("files");
  });

  it("read_file refuses an attachment", async () => {
    for (const p of [
      "a-md-images/files/meeting.md",
      "a-md-images/files/todo.txt",
      "a-md-images/files/report.pdf",
    ]) {
      const res = await callTool(h, "read_file", { path: p });
      expect(res.isError).toBe(true);
      expect(firstText(res)).not.toContain("ATTACHWORD");
    }
  });

  it("search finds the note and never an attachment", async () => {
    const hit = await callTool(h, "search", { query: "NOTEWORD" });
    expect(firstText(hit)).toContain("a.md");
    const miss = await callTool(h, "search", { query: "ATTACHWORD" });
    expect(firstText(miss)).not.toContain("meeting.md");
    expect(firstText(miss)).not.toContain("todo.txt");
    expect(firstText(miss)).not.toContain("ATTACHWORD in");
  });

  it("write_file refuses to write into the attachments folder", async () => {
    const res = await callTool(h, "write_file", {
      path: "a-md-images/files/planted.md",
      content: "x",
    });
    expect(res.isError).toBe(true);
  });
});
