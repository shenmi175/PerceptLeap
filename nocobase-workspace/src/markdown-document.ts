import type { Block } from "@blocknote/core";
import type { Note } from "./api";

export function savedBlocks(value: Note["contentBlocks"], markdown?: string): Block[] | undefined {
  try {
    const blocks = typeof value === "string" ? JSON.parse(value) : value;
    if (!Array.isArray(blocks) || !blocks.length) return undefined;
    const placeholder = blocks[0];
    if (markdown?.trim() && blocks.length === 1 && placeholder?.type === "paragraph" && placeholder.content === "" &&
      Object.keys(placeholder).every(key => key === "type" || key === "content")) return undefined;
    return blocks as Block[];
  } catch { return undefined; }
}

export function downloadMarkdown(title: string, content: string) {
  const filename = title.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").trim().replace(/[. ]+$/, "") || "笔记";
  const url = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename + ".md";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
