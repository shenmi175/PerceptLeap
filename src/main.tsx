import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { BlockNoteEditor, type Block, type PartialBlock } from "@blocknote/core";
import { zh } from "@blocknote/core/locales";
import { BlockNoteView } from "@blocknote/mantine";
import { MantineProvider } from "@mantine/core";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import { longDocument, probeBlocks } from "./fixtures";
import "./styles.css";

const search = new URLSearchParams(window.location.search);
const composeHost = search.get("host") === "compose";
if (composeHost) document.documentElement.dataset.editorHost = "compose";
const requestedNote = search.get("noteId") ?? "";
const noteId = /^[a-z0-9][a-z0-9-]{0,63}$/.test(requestedNote) ? requestedNote : "fixture";
const storagePrefix = composeHost ? `perceptleap.compose.notes.${noteId}` : "perceptleap.fixture";
const draftKey = `${storagePrefix}.pending`;
const savedKey = `${storagePrefix}.saved`;
const scrollKey = `${storagePrefix}.scroll`;

type DocumentState = { contentBlocks: Block[]; content: string };
type Status = "saved" | "dirty" | "saving" | "error";
type EditorCommand = "bold" | "undo" | "redo" | "insert-table" | "retry" | "offline" | "online";
type ComposeMessage = { type: "ready" } | { type: "status"; status: Status; draftRecovered: boolean };
type EditorEvent = {
  type: string;
  data: string | null;
  inputType?: string;
  composing?: boolean;
};

const statusLabels: Record<Status, string> = {
  saved: "已保存",
  dirty: "有本地草稿",
  saving: "保存中",
  error: "保存失败",
};

function getDocument(key: string): DocumentState | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const state = JSON.parse(raw) as DocumentState;
    return Array.isArray(state.contentBlocks) && state.contentBlocks.length > 0 ? state : null;
  } catch {
    return null;
  }
}

function dimensions() {
  const editor = document.querySelector<HTMLElement>("[data-probe-editor]");
  const toolbar = document.querySelector<HTMLElement>("[data-testid=keyboard-toolbar]");
  const table = document.querySelector<HTMLElement>(".tableWrapper");
  const scrolling = document.querySelector<HTMLElement>("[data-probe-scroll]");
  return {
    windowWidth: window.innerWidth,
    windowHeight: window.innerHeight,
    visualViewportHeight: window.visualViewport?.height ?? window.innerHeight,
    editorWidth: editor?.clientWidth,
    editorScrollWidth: editor?.scrollWidth,
    toolbarTop: toolbar?.getBoundingClientRect().top,
    toolbarBottom: toolbar?.getBoundingClientRect().bottom,
    tableWidth: table?.clientWidth,
    tableScrollWidth: table?.scrollWidth,
    scrollTop: scrolling?.scrollTop,
    scrollHeight: scrolling?.scrollHeight,
  };
}

type EditorProbe = {
  snapshot: () => {
    blocks: Block[];
    standaloneMarkdown: string;
    status: Status;
    events: EditorEvent[];
    dimensions: ReturnType<typeof dimensions>;
    draftRecovered: boolean;
  };
  setCursor: (blockId: string, placement?: "start" | "end") => void;
  useLongDocument: () => number;
  setNetworkAvailable: (available: boolean) => void;
  runCommand: (command: EditorCommand) => void;
};

declare global {
  interface Window {
    __editorProbe?: EditorProbe;
    PerceptLeapHost?: { postMessage: (message: string) => void };
  }
}

function reportToCompose(message: ComposeMessage) {
  if (composeHost && window.location.origin === "https://appassets.androidplatform.net") {
    window.PerceptLeapHost?.postMessage(JSON.stringify(message));
  }
}

function Probe() {
  const [recovered] = useState(() => getDocument(draftKey));
  const [editor] = useState(() =>
    BlockNoteEditor.create({
      dictionary: zh,
      initialContent: recovered?.contentBlocks ?? getDocument(savedKey)?.contentBlocks
        ?? (composeHost && noteId === "long-notes" ? longDocument() : probeBlocks),
    }),
  );
  const [status, setStatus] = useState<Status>(recovered ? "dirty" : "saved");
  const [networkAvailable, setNetworkAvailable] = useState(true);
  const [dark, setDark] = useState(() => composeHost && search.get("theme") === "dark");
  const networkAvailableRef = useRef(true);
  const pending = useRef<DocumentState | null>(recovered);
  const compositionActive = useRef(false);
  const events = useRef<EditorEvent[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const documentScroll = useRef<HTMLElement>(null);

  function readDocument(): DocumentState {
    return {
      contentBlocks: editor.document,
      content: editor.blocksToMarkdownLossy(editor.document),
    };
  }

  function save() {
    const documentState = pending.current;
    if (!documentState || compositionActive.current) return;
    window.clearTimeout(timer.current);
    if (!networkAvailableRef.current) {
      setStatus("error");
      return;
    }

    setStatus("saving");
    timer.current = window.setTimeout(() => {
      try {
        localStorage.setItem(savedKey, JSON.stringify(documentState));
        if (pending.current === documentState) {
          localStorage.removeItem(draftKey);
          pending.current = null;
          setStatus("saved");
        }
      } catch {
        setStatus("error");
      }
    }, 180);
  }

  function queueSave() {
    if (compositionActive.current) return;
    window.clearTimeout(timer.current);
    const documentState = readDocument();
    pending.current = documentState;
    try {
      localStorage.setItem(draftKey, JSON.stringify(documentState));
      setStatus("dirty");
      timer.current = window.setTimeout(save, 750);
    } catch {
      setStatus("error");
    }
  }

  function changeNetworkAvailability(available: boolean) {
    if (available === networkAvailableRef.current) return;
    networkAvailableRef.current = available;
    setNetworkAvailable(available);
    window.clearTimeout(timer.current);
    if (!pending.current) return;
    if (available) {
      timer.current = window.setTimeout(save, 100);
    } else {
      setStatus("error");
    }
  }

  useEffect(() => {
    function measureViewport() {
      const height = window.visualViewport?.height ?? window.innerHeight;
      if (height > 0) document.documentElement.style.setProperty("--visible-height", height + "px");
    }

    measureViewport();
    window.addEventListener("resize", measureViewport);
    window.visualViewport?.addEventListener("resize", measureViewport);
    return () => {
      window.removeEventListener("resize", measureViewport);
      window.visualViewport?.removeEventListener("resize", measureViewport);
      window.clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);

  useEffect(() => {
    const viewport = documentScroll.current;
    if (!composeHost || !viewport) return;

    let savedOffset = 0;
    try {
      savedOffset = Number(localStorage.getItem(scrollKey));
    } catch {
      // The editor remains usable when local persistence is unavailable.
    }

    const persistScroll = () => {
      try {
        localStorage.setItem(scrollKey, String(viewport.scrollTop));
      } catch {
        // A failed scroll save does not change document save status.
      }
    };

    const frame = requestAnimationFrame(() => {
      if (Number.isFinite(savedOffset) && savedOffset > 0) viewport.scrollTop = savedOffset;
      viewport.addEventListener("scroll", persistScroll, { passive: true });
      window.addEventListener("pagehide", persistScroll);
    });
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("scroll", persistScroll);
      window.removeEventListener("pagehide", persistScroll);
    };
  }, []);

  useEffect(() => {
    window.__editorProbe = {
      snapshot: () => ({
        blocks: editor.document,
        standaloneMarkdown: editor.blocksToMarkdownLossy(editor.document),
        status,
        events: events.current.slice(),
        dimensions: dimensions(),
        draftRecovered: Boolean(recovered),
      }),
      setCursor: (blockId, placement = "end") => {
        const block = editor.getBlock(blockId);
        if (!block) throw new Error("Missing fixture block " + blockId);
        editor.setTextCursorPosition(block, placement);
        editor.focus();
      },
      useLongDocument: () => {
        editor.replaceBlocks(editor.document, longDocument());
        return editor.document.length;
      },
      setNetworkAvailable: changeNetworkAvailability,
      runCommand,
    };
  }, [editor, recovered, status]);

  useEffect(() => {
    reportToCompose({ type: "ready" });
  }, []);

  useEffect(() => {
    reportToCompose({ type: "status", status, draftRecovered: Boolean(recovered) });
  }, [status, recovered]);

  function track(event: CompositionEvent | InputEvent) {
    const inputEvent = event instanceof InputEvent ? event : null;
    events.current.push({
      type: event.type,
      data: event.data,
      inputType: inputEvent?.inputType,
      composing: inputEvent?.isComposing,
    });
    if (events.current.length > 80) events.current.shift();
  }

  function retainSelection(event: PointerEvent<HTMLButtonElement>) {
    event.preventDefault();
  }

  function insertTable() {
    const position = editor.getTextCursorPosition().block;
    const table: PartialBlock = {
      type: "table",
      content: {
        type: "tableContent",
        rows: [{ cells: ["第一列", "第二列"] }, { cells: ["", ""] }],
      },
    };
    editor.insertBlocks([table], position, "after");
    editor.focus();
  }

  function runCommand(command: EditorCommand) {
    switch (command) {
      case "bold":
        editor.toggleStyles({ bold: true });
        editor.focus();
        break;
      case "undo":
        editor.undo();
        editor.focus();
        break;
      case "redo":
        editor.redo();
        editor.focus();
        break;
      case "insert-table":
        insertTable();
        break;
      case "retry":
        save();
        break;
      case "offline":
        changeNetworkAvailability(false);
        break;
      case "online":
        if (networkAvailableRef.current && status === "dirty") save();
        else changeNetworkAvailability(true);
        break;
    }
  }

  return (
    <main className={composeHost ? "probe probe--compose" : "probe"} data-native-editor-probe>
      {!composeHost && (
        <>
          <header className="probe-header">
            <div>
              <div className="brand">PerceptLeap</div>
              <div className="screen-label">Android 编辑器验证</div>
            </div>
            <button type="button" className="theme-button" onClick={() => setDark((value) => !value)}>
              {dark ? "浅色" : "深色"}
            </button>
          </header>
          <div className="save-bar">
            <span role="status" data-testid="save-state" data-state={status} aria-live="polite">
              {statusLabels[status]}{recovered && status === "dirty" ? " · 草稿已恢复" : ""}
            </span>
            <button
              className="network-button"
              type="button"
              aria-pressed={!networkAvailable}
              onPointerDown={retainSelection}
              onClick={() => changeNetworkAvailability(!networkAvailable)}
            >
              {networkAvailable ? "模拟断网" : "模拟联网"}
            </button>
            {networkAvailable && (status === "error" || (recovered && status === "dirty")) && (
              <button type="button" onPointerDown={retainSelection} onClick={save}>重试</button>
            )}
          </div>
        </>
      )}
      <section ref={documentScroll} className="document-scroll" data-probe-scroll aria-label="测试文档">
        <div
          className="document"
          data-probe-editor
          onCompositionStart={(event) => {
            compositionActive.current = true;
            track(event.nativeEvent);
          }}
          onCompositionUpdate={(event) => track(event.nativeEvent)}
          onCompositionEnd={(event) => {
            compositionActive.current = false;
            track(event.nativeEvent);
            window.setTimeout(queueSave, 0);
          }}
          onInput={(event) => {
            if (event.nativeEvent instanceof InputEvent) track(event.nativeEvent);
          }}
        >
          <BlockNoteView
            editor={editor}
            theme={dark ? "dark" : "light"}
            formattingToolbar={false}
            sideMenu={false}
            onChange={queueSave}
          />
        </div>
      </section>
      {!composeHost && (
        <div className="toolbar" data-testid="keyboard-toolbar" role="toolbar" aria-label="编辑工具">
          <button type="button" data-testid="bold" onPointerDown={retainSelection} onClick={() => runCommand("bold")}>加粗</button>
          <button type="button" data-testid="undo" onPointerDown={retainSelection} onClick={() => runCommand("undo")}>撤销</button>
          <button type="button" data-testid="redo" onPointerDown={retainSelection} onClick={() => runCommand("redo")}>重做</button>
          <button type="button" data-testid="insert-table" onPointerDown={retainSelection} onClick={() => runCommand("insert-table")}>插入表格</button>
        </div>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <MantineProvider>
    <Probe />
  </MantineProvider>,
);
