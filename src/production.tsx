import { useEffect, useRef, useState, type MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { BlockNoteView } from "@blocknote/mantine";
import { MantineProvider } from "@mantine/core";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import "./styles.css";
import { createDocumentEditor, type EditorInitial } from "./editor-document";
import { listen, nextId, send, type Message } from "./editor-wire";

const allowedBlockTypes = ["paragraph", "bulletListItem", "numberedListItem", "checkListItem", "quote"] as const;
const styleNames = ["bold", "italic", "underline", "strike", "code"] as const;
const codeLanguages = ["text", "javascript", "typescript", "kotlin", "python", "bash", "json", "sql", "markdown"];
const safeDataImage = /^data:image\/(?:png|jpeg|gif|webp);base64,/i;
const unresolvedAsset = "about:blank";

const assetRequests = new Map<string, (url: string) => void>();
const assetUrls = new Map<string, Promise<string>>();
const originalUrls = new Map<string, string>();

function resolveAsset(ref: string): Promise<string> {
  if (safeDataImage.test(ref) && ref.length < 2_000_000) return Promise.resolve(ref);
  const existing = assetUrls.get(ref);
  if (existing) return existing;
  const pending = new Promise<string>((resolve) => {
    if (ref.length > 2048) return resolve(unresolvedAsset);
    const id = nextId();
    const timeout = window.setTimeout(() => {
      assetRequests.delete(id);
      resolve(unresolvedAsset);
    }, 30_000);
    assetRequests.set(id, (url) => {
      window.clearTimeout(timeout);
      assetRequests.delete(id);
      if (url !== unresolvedAsset) originalUrls.set(new URL(url, location.origin).href, ref);
      resolve(url);
    });
    if (!send("asset", { ref }, id)) assetRequests.get(id)?.(unresolvedAsset);
  });
  assetUrls.set(ref, pending);
  void pending.then((url) => { if (url === unresolvedAsset) assetUrls.delete(ref); });
  return pending;
}

function readInitial(payload: Message["payload"]): EditorInitial | undefined {
  if (typeof payload.content !== "string" || typeof payload.editable !== "boolean" ||
      typeof payload.dark !== "boolean" ||
      (payload.contentBlocksJson != null && typeof payload.contentBlocksJson !== "string")) return undefined;
  return {
    content: payload.content,
    contentBlocksJson: payload.contentBlocksJson as string | undefined,
    editable: payload.editable,
    dark: payload.dark,
    scrollOffset: typeof payload.scrollOffset === "number" ? Math.max(0, payload.scrollOffset) : 0,
  };
}

function DocumentSurface({ initial, handler }: {
  initial: EditorInitial;
  handler: React.MutableRefObject<(message: Message) => void>;
}) {
  const [{ editor, supported }] = useState(() => createDocumentEditor(initial, resolveAsset));
  const [configuration, setConfiguration] = useState({ editable: initial.editable, dark: initial.dark });
  const scrolling = useRef<HTMLElement>(null);
  const saveTimer = useRef<number>();
  const selectionTimer = useRef<number>();
  const scrollTimer = useRef<number>();
  const composing = useRef(false);
  const compositionChanged = useRef(false);
  const sequence = useRef(0);
  const firstChangeAt = useRef(0);
  const acknowledged = useRef(0);
  const sent = useRef(new Map<string, number>());
  const deferredCheckpoints = useRef<string[]>([]);
  const editable = supported && configuration.editable;

  function sendCheckpoint(id = nextId()) {
    if (composing.current) {
      if (deferredCheckpoints.current.length < 4) deferredCheckpoints.current.push(id);
      return;
    }
    window.clearTimeout(saveTimer.current);
    if (acknowledged.current >= sequence.current) {
      send("checkpoint-empty", { sequence: sequence.current }, id);
      return;
    }
    if (!supported) return;
    const version = sequence.current;
    if (Array.from(sent.current.values()).includes(version)) {
      send("checkpoint-in-flight", { sequence: version }, id);
      return;
    }
    try {
      const blocks = editor.document;
      if (!send("checkpoint", {
        sequence: version,
        contentBlocksJson: JSON.stringify(blocks),
        content: editor.blocksToMarkdownLossy(blocks),
      }, id)) {
        send("error", { code: "snapshot-too-large" }, id);
        return;
      }
      sent.current.set(id, version);
      firstChangeAt.current = 0;
    } catch {
      send("error", { code: "snapshot-failed" }, id);
    }
  }

  function queueCheckpoint() {
    if (!editable) return;
    if (composing.current) {
      compositionChanged.current = true;
      return;
    }
    if (sequence.current === acknowledged.current) send("dirty");
    sequence.current += 1;
    firstChangeAt.current ||= performance.now();
    window.clearTimeout(saveTimer.current);
    const timeRemaining = Math.max(0, 2_000 - (performance.now() - firstChangeAt.current));
    saveTimer.current = window.setTimeout(() => sendCheckpoint(), Math.min(450, timeRemaining));
  }

  function sendSelectionSoon() {
    if (composing.current || selectionTimer.current !== undefined) return;
    selectionTimer.current = window.setTimeout(() => {
      selectionTimer.current = undefined;
      if (composing.current) return;
      try {
        const styles = editor.getActiveStyles();
        const blockType = editor.getTextCursorPosition().block.type;
        send("selection", {
          activeStyles: styleNames.filter((style) => styles[style]),
          blockType,
        });
      } catch {
        // Selection may be temporarily unavailable while the view mounts.
      }
    }, 100);
  }

  function adjustTable(command: string) {
    const current = editor.getTextCursorPosition().block;
    if (current.type !== "table") throw new Error("No active table");
    const table = current.content;
    const columns = Math.max(table.columnWidths?.length ?? 0, ...table.rows.map((row) => row.cells.reduce((sum, cell) =>
      sum + (typeof cell === "object" && "props" in cell ? (cell.props.colspan ?? 1) : 1), 0)));
    if (columns < 1) throw new Error("Missing table columns");
    const emptyCell = { type: "tableCell" as const, content: "" };
    if (command === "append-table-row") {
      editor.updateBlock(current, { content: { ...table, rows: [...table.rows, { cells: Array.from({ length: columns }, () => emptyCell) }] } });
    } else {
      const columnWidths = [...Array.from({ length: columns }, (_, index) => table.columnWidths?.[index]), undefined];
      editor.updateBlock(current, {
        content: {
          ...table,
          columnWidths,
          rows: table.rows.map((row) => ({
            ...row,
            cells: [...row.cells.map((cell) => Array.isArray(cell) ? { type: "tableCell" as const, content: cell } : cell), emptyCell],
          })),
        },
      });
    }
  }

  function runCommand(message: Message) {
    const { name, value, url, filename, image } = message.payload;
    if (!editable) return send("error", { code: "read-only" }, message.id);
    if (composing.current) return send("error", { code: "composing" }, message.id);
    try {
      if (typeof name !== "string") throw new Error("Unknown command");
      const style = styleNames.find((kind) => kind === name);
      const blockType = allowedBlockTypes.find((kind) => kind === name);
      if (style) editor.toggleStyles({ [style]: true });
      else if (blockType) editor.updateBlock(editor.getTextCursorPosition().block, { type: blockType });
      else if (name === "undo") editor.undo();
      else if (name === "redo") editor.redo();
      else if (name === "heading" && (value === 1 || value === 2 || value === 3)) {
        editor.updateBlock(editor.getTextCursorPosition().block, { type: "heading", props: { level: value } });
      } else if (name === "code-block") {
        const language = typeof value === "string" && codeLanguages.includes(value) ? value : "text";
        editor.updateBlock(editor.getTextCursorPosition().block, { type: "codeBlock", props: { language } });
      } else if (name === "link" && typeof value === "string" && /^https:\/\//i.test(value) && value.length <= 2048) {
        editor.createLink(value, editor.getSelectedText() || value);
      } else if (name === "insert-table") {
        editor.insertBlocks([{
          type: "table",
          content: { type: "tableContent", headerRows: 1, rows: [{ cells: ["", ""] }, { cells: ["", ""] }] },
        }], editor.getTextCursorPosition().block, "after");
      } else if (name === "append-table-row" || name === "append-table-column") {
        adjustTable(name);
      } else if (name === "attach" && typeof url === "string" && typeof filename === "string" && typeof image === "boolean") {
        editor.insertBlocks([{
          type: image ? "image" : "file",
          props: { url, name: filename },
        }], editor.getTextCursorPosition().block, "after");
      } else throw new Error("Unknown command");
      editor.focus();
      sendSelectionSoon();
      send("ack", {}, message.id);
    } catch {
      send("error", { code: "command-failed" }, message.id);
    }
  }

  handler.current = (message) => {
    if (message.type === "config") {
      const { editable, dark } = message.payload;
      if (typeof editable === "boolean" && typeof dark === "boolean") setConfiguration({ editable, dark });
    } else if (message.type === "checkpoint") {
      sendCheckpoint(message.id);
    } else if (message.type === "ack" || message.type === "error") {
      const version = sent.current.get(message.id);
      if (version !== undefined) {
        if (message.type === "ack") acknowledged.current = Math.max(acknowledged.current, version);
        sent.current.delete(message.id);
      }
    } else if (message.type === "command") {
      runCommand(message);
    }
  };

  useEffect(() => {
    document.documentElement.dataset.theme = configuration.dark ? "dark" : "light";
  }, [configuration.dark]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (scrolling.current && initial.scrollOffset > 0) scrolling.current.scrollTop = initial.scrollOffset;
      send("initialized", { supported });
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(saveTimer.current);
      window.clearTimeout(selectionTimer.current);
      window.clearTimeout(scrollTimer.current);
    };
  }, [initial.scrollOffset, supported]);

  function openLink(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest("a[href]");
    const href = link?.getAttribute("href");
    if (!href) return;
    event.preventDefault();
    event.stopPropagation();
    let ref = href;
    try { ref = originalUrls.get(new URL(href, location.origin).href) ?? href; } catch { return; }
    send("open-link", { ref });
  }

  return (
    <main className="editor-viewport" data-document-editor>
      <section ref={scrolling} className="document-scroll" aria-label="文档正文" onScroll={() => {
        if (scrollTimer.current !== undefined) return;
        scrollTimer.current = window.setTimeout(() => {
          scrollTimer.current = undefined;
          if (scrolling.current) send("scroll", { offset: scrolling.current.scrollTop });
        }, 200);
      }}>
        <div className="document" onClickCapture={openLink} onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => {
            window.setTimeout(() => {
              composing.current = false;
              if (compositionChanged.current) {
                compositionChanged.current = false;
                queueCheckpoint();
              }
              for (const id of deferredCheckpoints.current.splice(0)) sendCheckpoint(id);
              sendSelectionSoon();
            }, 0);
          }}>
          <BlockNoteView
            editor={editor}
            editable={editable}
            theme={configuration.dark ? "dark" : "light"}
            formattingToolbar={false}
            slashMenu={false}
            sideMenu={false}
            linkToolbar={false}
            filePanel={false}
            tableHandles={false}
            onChange={queueCheckpoint}
            onSelectionChange={sendSelectionSoon}
          />
        </div>
      </section>
    </main>
  );
}

function App() {
  const [initial, setInitial] = useState<EditorInitial>();
  const handler = useRef<(message: Message) => void>(() => undefined);

  useEffect(() => {
    let initialized = false;
    const unlisten = listen((message) => {
      if (message.type === "initialize" && !initialized) {
        const initial = readInitial(message.payload);
        if (!initial) return void send("error", { code: "invalid-document" }, message.id);
        initialized = true;
        setInitial(initial);
      } else if (message.type === "asset-result") {
        const url = message.payload.url;
        assetRequests.get(message.id)?.(
          typeof url === "string" && /^\/assets\/editor-media\/[a-z0-9-]+$/.test(url) ? url : unresolvedAsset,
        );
      } else {
        handler.current(message);
      }
    });
    const measure = () => {
      const height = window.visualViewport?.height ?? window.innerHeight;
      if (height > 0) document.documentElement.style.setProperty("--visible-height", height + "px");
    };
    measure();
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    send("ready");
    return () => {
      unlisten();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, []);

  return initial ? <DocumentSurface initial={initial} handler={handler} /> : null;
}

createRoot(document.getElementById("root")!).render(<MantineProvider><App /></MantineProvider>);
