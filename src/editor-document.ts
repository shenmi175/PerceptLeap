import { BlockNoteEditor, defaultBlockSpecs, type PartialBlock } from "@blocknote/core";
import { zh } from "@blocknote/core/locales";

type JsonObject = Record<string, unknown>;
export type EditorInitial = {
  content: string;
  contentBlocksJson?: string;
  editable: boolean;
  dark: boolean;
  scrollOffset: number;
};

function record(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function unwrapBlocks(source: string | undefined): unknown[] | undefined {
  if (!source?.trim()) return undefined;
  try {
    let decoded: unknown = JSON.parse(source);
    if (typeof decoded === "string") decoded = JSON.parse(decoded);
    return Array.isArray(decoded) ? decoded : undefined;
  } catch {
    return undefined;
  }
}

function supportedBlock(value: unknown): boolean {
  return record(value) &&
    (value.type === undefined || (typeof value.type === "string" && Object.hasOwn(defaultBlockSpecs, value.type))) &&
    (value.children === undefined || (Array.isArray(value.children) && value.children.every(supportedBlock)));
}

function emptyLegacyParagraph(blocks: unknown[], markdown: string): boolean {
  const [block] = blocks;
  return !!markdown.trim() && blocks.length === 1 && record(block) &&
    block.type === "paragraph" && block.content === "" &&
    Object.keys(block).every((key) => key === "type" || key === "content");
}

// BlockNote normalizes legacy plaintext and table cells into structured JSON.
// Additional defaults are safe, but losing a stored field or value is not.
function retainsValue(original: unknown, normalized: unknown): boolean {
  if (Object.is(original, normalized)) return true;
  if (record(normalized) && normalized.type === "tableCell" && !record(original)) {
    return retainsValue(original, normalized.content);
  }
  if (typeof original === "string" && Array.isArray(normalized)) {
    return normalized.every((entry) => record(entry) && entry.type === "text" &&
      typeof entry.text === "string" && record(entry.styles) && !Object.keys(entry.styles).length) &&
      normalized.map((entry: { text: string }) => entry.text).join("") === original;
  }
  if (Array.isArray(original)) {
    return Array.isArray(normalized) && original.length === normalized.length &&
      original.every((entry, index) => retainsValue(entry, normalized[index]));
  }
  return record(original) && record(normalized) &&
    Object.entries(original).every(([key, value]) =>
      Object.hasOwn(normalized, key) && retainsValue(
        key === "columnWidths" && Array.isArray(value) ? value.map((width) => width ?? undefined) : value,
        normalized[key],
      ));
}

export function createDocumentEditor(initial: EditorInitial, resolveFileUrl: (url: string) => Promise<string>) {
  const source = unwrapBlocks(initial.contentBlocksJson);
  const legacy = !source?.length || emptyLegacyParagraph(source, initial.content);
  const rawBlocks = initial.contentBlocksJson?.trim();
  const sourceHasUnmappedData = !source && Boolean(rawBlocks && rawBlocks !== "null");
  let supported = !sourceHasUnmappedData && (legacy || source.every(supportedBlock));

  function create(initialContent?: PartialBlock[]) {
    return BlockNoteEditor.create({
      dictionary: zh,
      initialContent,
      tables: { headers: true, splitCells: true, cellBackgroundColor: true, cellTextColor: true },
      resolveFileUrl,
      domAttributes: { editor: { "aria-label": "笔记正文" } },
    });
  }

  let editor;
  if (supported && !legacy) {
    try {
      editor = create(source as PartialBlock[]);
      supported = retainsValue(source, editor.document);
      if (supported) return { editor, supported };
    } catch {
      supported = false;
    }
  }

  editor = create();
  if (initial.content.trim()) {
    try {
      const markdownBlocks = editor.tryParseMarkdownToBlocks(initial.content);
      if (markdownBlocks.length) editor.replaceBlocks(editor.document, markdownBlocks);
    } catch {
      supported = false;
      editor.replaceBlocks(editor.document, [{ type: "paragraph", content: initial.content }]);
    }
  }
  return { editor, supported };
}
