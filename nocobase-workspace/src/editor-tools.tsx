import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, plainContentToString } from "@blocknote/core";
import { SyntaxHighlightingExtension } from "@blocknote/core/extensions";
import { Menu } from "@mantine/core";
import { addColumnAfter, addRowAfter, CellSelection, deleteColumn, deleteRow } from "prosemirror-tables";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { bindAdaptiveTable } from "./adaptive-table";
import { MoreIcon } from "./icons";
import { WorkspaceTooltip } from "./workspace-ui";
import "./editor-tools.css";

const languages = {
  text: "纯文本",
  bash: "Shell",
  c: "C",
  cpp: "C++",
  css: "CSS",
  docker: "Dockerfile",
  go: "Go",
  html: "HTML",
  java: "Java",
  javascript: "JavaScript",
  json: "JSON",
  markdown: "Markdown",
  python: "Python",
  rust: "Rust",
  sql: "SQL",
  toml: "TOML",
  typescript: "TypeScript",
  yaml: "YAML",
} as const;

const aliases: Record<string, keyof typeof languages> = {
  cplusplus: "cpp", dockerfile: "docker", js: "javascript", md: "markdown",
  none: "text", plaintext: "text", py: "python", rs: "rust", sh: "bash",
  shell: "bash", shellscript: "bash", ts: "typescript", txt: "text",
  yml: "yaml", zsh: "bash",
};

const grammarImports = {
  bash: () => import("@shikijs/langs/shellscript"),
  c: () => import("@shikijs/langs/c"),
  cpp: () => import("@shikijs/langs/cpp"),
  css: () => import("@shikijs/langs/css"),
  docker: () => import("@shikijs/langs/docker"),
  go: () => import("@shikijs/langs/go"),
  html: () => import("@shikijs/langs/html"),
  java: () => import("@shikijs/langs/java"),
  javascript: () => import("@shikijs/langs/javascript"),
  json: () => import("@shikijs/langs/json"),
  markdown: () => import("@shikijs/langs/markdown"),
  python: () => import("@shikijs/langs/python"),
  rust: () => import("@shikijs/langs/rust"),
  sql: () => import("@shikijs/langs/sql"),
  toml: () => import("@shikijs/langs/toml"),
  typescript: () => import("@shikijs/langs/typescript"),
  yaml: () => import("@shikijs/langs/yaml"),
};

function highlightLanguage(language: string) {
  const name = language.toLowerCase();
  const supported = Object.hasOwn(aliases, name) ? aliases[name] : name;
  if (supported === "bash") return "shellscript";
  return Object.hasOwn(grammarImports, supported) ? supported : undefined;
}

type CodeDisplay = { lineNumbers: boolean; folded: boolean };
type DisplaySettings = { code?: Record<string, CodeDisplay>; tables?: Record<string, boolean> };

function settingsKey(scope: string) {
  return `notes.workspace.document-display.${scope}`;
}

function readSettings(scope: string): DisplaySettings {
  try {
    const stored = JSON.parse(localStorage.getItem(settingsKey(scope)) || "{}");
    return stored && typeof stored === "object" ? stored : {};
  } catch {
    return {};
  }
}

function writeSettings(scope: string, update: (settings: DisplaySettings) => DisplaySettings) {
  try {
    localStorage.setItem(settingsKey(scope), JSON.stringify(update(readSettings(scope))));
  } catch {
    // Editing and the live display remain available when storage is disabled.
  }
}

function copyText(value: string) {
  return navigator.clipboard?.writeText(value) ?? Promise.reject(new Error("Clipboard is unavailable"));
}

const codeSpec = defaultBlockSpecs.codeBlock;

export function technicalEditorOptions(storageScope: string) {
  const implementation: typeof codeSpec.implementation = {
    ...codeSpec.implementation,
    meta: { ...codeSpec.implementation.meta, highlight: (block) => highlightLanguage(block.props.language) },
    render(block, editor) {
      const nativeView = codeSpec.implementation.render.call(this, block, editor);
      const code = nativeView.contentDOM;
      const pre = code?.parentElement;
      if (!("renderType" in this) || this.renderType !== "nodeView" || !code || !pre) return nativeView;

      const defaults = readSettings(storageScope).code?.[block.id];
      let display = { lineNumbers: defaults?.lineNumbers === true, folded: defaults?.folded === true };

      const frame = document.createElement("div");
      frame.className = "technical-code";
      const tools = document.createElement("div");
      tools.className = "technical-code-toolbar";
      tools.contentEditable = "false";
      const source = document.createElement("div");
      source.className = "technical-code-source";

      const language = document.createElement("select");
      language.setAttribute("aria-label", "代码语言");
      for (const [id, label] of Object.entries(languages)) language.add(new Option(label, id));
      if (!Object.hasOwn(languages, block.props.language)) {
        language.add(new Option(block.props.language || "未指定语言", block.props.language, true, true));
      }
      language.value = block.props.language;
      language.onchange = () => {
        if (editor.isEditable) editor.updateBlock(block.id, { props: { language: language.value } });
      };

      const makeButton = (label: string, activate: () => void) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.onclick = activate;
        return button;
      };
      const feedback = document.createElement("span");
      feedback.className = "technical-code-feedback";
      feedback.setAttribute("role", "status");
      let feedbackTimer: number | undefined;
      const copy = makeButton("复制代码", () => {
        const current = editor.getBlock(block.id);
        if (current?.type !== "codeBlock") return;
        void copyText(plainContentToString(current.content)).then(
          () => { feedback.textContent = "已复制"; },
          () => { feedback.textContent = "复制失败"; },
        ).finally(() => {
          clearTimeout(feedbackTimer);
          feedbackTimer = window.setTimeout(() => { feedback.textContent = ""; }, 1800);
        });
      });
      const numbers = makeButton("显示行号", () => updateDisplay({ ...display, lineNumbers: !display.lineNumbers }));
      const fold = makeButton("折叠代码", () => updateDisplay({ ...display, folded: !display.folded }));
      const gutter = document.createElement("span");
      gutter.className = "technical-code-lines";
      gutter.contentEditable = "false";
      gutter.setAttribute("aria-hidden", "true");

      function updateNumbers() {
        if (!display.lineNumbers) return;
        const count = (code?.textContent || "").split("\n").length;
        gutter.textContent = Array.from({ length: count }, (_, index) => String(index + 1)).join("\n");
      }

      function applyDisplay() {
        numbers.setAttribute("aria-pressed", String(display.lineNumbers));
        fold.setAttribute("aria-expanded", String(!display.folded));
        fold.textContent = display.folded ? "展开代码" : "折叠代码";
        source.hidden = display.folded;
        gutter.hidden = !display.lineNumbers;
        updateNumbers();
      }

      function updateDisplay(next: CodeDisplay) {
        display = next;
        writeSettings(storageScope, (settings) => ({ ...settings, code: { ...settings.code, [block.id]: next } }));
        applyDisplay();
      }

      tools.append(language, feedback, copy, numbers, fold);
      pre.replaceWith(frame);
      source.append(gutter, pre);
      frame.append(tools, source);
      applyDisplay();

      const updateAccess = () => { language.disabled = !editor.isEditable; };
      const accessObserver = new MutationObserver(updateAccess);
      const contentObserver = new MutationObserver(updateNumbers);
      let destroyed = false;
      function watchEditable() {
        if (destroyed) return;
        updateAccess();
        if (editor.domElement) accessObserver.observe(editor.domElement, { attributes: true, attributeFilter: ["contenteditable"] });
      }
      updateAccess();
      queueMicrotask(watchEditable);
      const stopWatchingMount = editor.onMount(watchEditable);
      contentObserver.observe(code, { childList: true, subtree: true, characterData: true });

      return {
        ...nativeView,
        stopEvent: (event: Event) => event.target instanceof Node && tools.contains(event.target),
        destroy() {
          destroyed = true;
          stopWatchingMount();
          accessObserver.disconnect();
          contentObserver.disconnect();
          clearTimeout(feedbackTimer);
          nativeView.destroy?.();
        },
      };
    },
  };
  const schema = BlockNoteSchema.create({
    blockSpecs: { ...defaultBlockSpecs, codeBlock: { ...codeSpec, implementation } },
  });
  return {
    schema,
    extensions: [SyntaxHighlightingExtension({ createHighlighter })],
    tables: { headers: true },
  };
}

async function createHighlighter() {
  const [{ createBundledHighlighter }, { createOnigurumaEngine }] = await Promise.all([
    import("shiki/core"),
    import("shiki/engine/oniguruma"),
  ]);
  const create = createBundledHighlighter({
    engine: () => createOnigurumaEngine(import("shiki/wasm")),
    langs: { ...grammarImports, shellscript: grammarImports.bash },
    themes: {
      "github-light": () => import("@shikijs/themes/github-light"),
      "github-dark": () => import("@shikijs/themes/github-dark"),
    },
  });
  return create({ langs: [], themes: ["github-light", "github-dark"] });
}

type TableSurface = { id: string; table: HTMLElement; wrapper: HTMLElement; host: HTMLElement };
const cellAlignments = { left: "左对齐", center: "居中", right: "右对齐" } as const;
type CellAlignment = keyof typeof cellAlignments;

function captureAlignmentSelection(editor: BlockNoteEditor, wrapper: HTMLElement, activeCell: HTMLTableCellElement | null, viewportCell: boolean) {
  const { doc, selection } = editor.prosemirrorState;
  const view = editor.prosemirrorView;
  const cells: { position: number; alignment: string }[] = [];
  if (!viewportCell && selection instanceof CellSelection && wrapper.contains(view.nodeDOM(selection.$anchorCell.pos))) {
    selection.forEachCell((node, position) => {
      cells.push({ position, alignment: node.attrs.textAlignment ?? "left" });
    });
  } else {
    const cell = tableCell(wrapper, activeCell);
    if (cell) {
      const position = view.posAtDOM(cell, 0) - 1;
      const node = doc.nodeAt(position);
      if (node?.type.name === "tableCell" || node?.type.name === "tableHeader") {
        cells.push({ position, alignment: node.attrs.textAlignment ?? "left" });
      }
    }
  }
  return { doc, cells };
}

export function TechnicalTableControls({ editor, storageScope }: { editor: BlockNoteEditor; storageScope: string }) {
  const [surfaces, setSurfaces] = useState<TableSurface[]>([]);
  useEffect(() => {
    const entries = new Map<HTMLElement, TableSurface>();

    function scan() {
      const tableNodes = [...editor.domElement?.querySelectorAll<HTMLElement>('[data-content-type="table"]') || []];
      let changed = false;
      for (const [node, entry] of entries) {
        if (!tableNodes.includes(node)) {
          entry.host.remove();
          entries.delete(node);
          changed = true;
        }
      }
      for (const table of tableNodes) {
        if (entries.has(table)) continue;
        const id = table.closest<HTMLElement>("[data-id]")?.dataset.id;
        const wrapper = table.querySelector<HTMLElement>(":scope > .tableWrapper");
        if (!id || !wrapper) continue;
        const host = document.createElement("div");
        host.className = "technical-table-toolbar";
        host.contentEditable = "false";
        host.setAttribute("role", "group");
        host.setAttribute("aria-label", "表格工具");
        wrapper.after(host);
        entries.set(table, { id, table, wrapper, host });
        changed = true;
      }
      if (changed) setSurfaces([...entries.values()]);
    }

    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(scan);
    };
    const unsubscribeMount = editor.onMount(schedule);
    const unsubscribeChange = editor.onChange(schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      unsubscribeMount?.();
      unsubscribeChange?.();
      for (const entry of entries.values()) entry.host.remove();
    };
  }, [editor]);

  return surfaces.map((surface) => createPortal(<TableTools editor={editor} surface={surface} storageScope={storageScope} />, surface.host, surface.id));
}

function TableTools({ editor, surface, storageScope }: { editor: BlockNoteEditor; surface: TableSurface; storageScope: string }) {
  const { id, table, wrapper, host } = surface;
  const [wrap, setWrap] = useState(() => readSettings(storageScope).tables?.[id] !== false);
  const [preview, setPreview] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [cellAnnouncement, setCellAnnouncement] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [editable, setEditable] = useState(() => editor.isEditable);
  const [alignmentSelection, setAlignmentSelection] = useState<ReturnType<typeof captureAlignmentSelection>>();
  const activeCell = useRef<HTMLTableCellElement | null>(null);
  const viewportCell = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const wrapButton = useRef<HTMLButtonElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);

  const changeMenu = useCallback((open: boolean) => {
    if (open && editor.isEditable) {
      setAlignmentSelection(captureAlignmentSelection(editor, wrapper, activeCell.current, viewportCell.current));
    }
    setMenuOpen(open);
  }, [editor, wrapper]);

  useEffect(() => bindAdaptiveTable(wrapper), [wrapper]);

  useEffect(() => {
    table.dataset.cellWrap = String(wrap);
    return () => { delete table.dataset.cellWrap; };
  }, [table, wrap]);

  useEffect(() => {
    table.toggleAttribute("data-table-tools-open", menuOpen || previewOpen);
    return () => { table.removeAttribute("data-table-tools-open"); };
  }, [table, menuOpen, previewOpen]);

  useEffect(() => {
    const editorElement = editor.domElement;
    const grid = wrapper.querySelector("table");
    if (!editorElement || !grid) return;
    wrapper.tabIndex = 0;
    wrapper.setAttribute("aria-label", "表格内容，方向键选择单元格，Shift+F10 打开表格操作");
    wrapper.setAttribute("role", "region");
    const selectionOutline = document.createElement("span");
    selectionOutline.className = "technical-table-selection";
    selectionOutline.contentEditable = "false";
    selectionOutline.setAttribute("aria-hidden", "true");
    wrapper.append(selectionOutline);
    let viewportFocusTransferred = false;

    function alignToolbar() {
      if (!grid) return;
      const style = getComputedStyle(wrapper);
      const available = wrapper.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
      const visibleWidth = Math.max(0, Math.min(available, grid.getBoundingClientRect().width));
      const value = `${visibleWidth}px`;
      if (visibleWidth && host.style.getPropertyValue("--technical-table-visible-width") !== value) {
        host.style.setProperty("--technical-table-visible-width", value);
      }
      placeOutline();
    }

    function placeOutline() {
      const cell = tableCell(wrapper, activeCell.current);
      if (!cell) return;
      const bounds = cell.getBoundingClientRect();
      const frame = wrapper.getBoundingClientRect();
      selectionOutline.style.left = `${bounds.left - frame.left + wrapper.scrollLeft}px`;
      selectionOutline.style.top = `${bounds.top - frame.top + wrapper.scrollTop}px`;
      selectionOutline.style.width = `${bounds.width}px`;
      selectionOutline.style.height = `${bounds.height}px`;
    }

    function chooseCell(cell: HTMLTableCellElement) {
      if (activeCell.current === cell) return;
      activeCell.current = cell;
      placeOutline();
    }

    function onPointer(event: PointerEvent) {
      if (!(event.target instanceof HTMLElement)) return;
      const cell = event.target.closest<HTMLTableCellElement>("td, th");
      if (!cell || !wrapper.contains(cell)) return;
      chooseCell(cell);
      if (event.pointerType === "touch" && !editor.isEditable) wrapper.focus({ preventScroll: true });
    }

    function onViewportFocus() {
      viewportCell.current = true;
      placeOutline();
    }

    function moveSelectedCell(event: KeyboardEvent) {
      const current = tableCell(wrapper, activeCell.current);
      if (!current) return;
      const row = current.parentElement as HTMLTableRowElement;
      let next: HTMLTableCellElement | null = null;
      if (event.key === "ArrowRight") next = row.cells.item(current.cellIndex + 1);
      if (event.key === "ArrowLeft") next = row.cells.item(current.cellIndex - 1);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const adjacent = event.key === "ArrowDown" ? row.nextElementSibling : row.previousElementSibling;
        if (adjacent instanceof HTMLTableRowElement) next = adjacent.cells.item(current.cellIndex);
      }
      if (next) {
        event.preventDefault();
        event.stopPropagation();
        chooseCell(next);
        const nextRow = next.parentElement as HTMLTableRowElement;
        setCellAnnouncement(`第 ${nextRow.rowIndex + 1} 行，第 ${next.cellIndex + 1} 列`);
        next.scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    }

    function domSelectionInTable() {
      const anchor = wrapper.ownerDocument.getSelection()?.anchorNode;
      const element = anchor instanceof Element ? anchor : anchor?.parentElement;
      if (!element || !wrapper.contains(element)) return undefined;
      return { cell: element.closest<HTMLTableCellElement>("td, th") };
    }

    function cellAtSelection() {
      const selection = editor.prosemirrorState.selection;
      const position = selection instanceof CellSelection ? selection.$anchorCell.pos + 1 : selection.from;
      const { node } = editor.prosemirrorView.domAtPos(position);
      const anchor = node instanceof HTMLElement ? node : node.parentElement;
      const cell = anchor?.closest<HTMLTableCellElement>("td, th");
      return cell && wrapper.contains(cell) ? cell : domSelectionInTable()?.cell;
    }

    function handleTableKeyboard(event: KeyboardEvent) {
      // The browser can return focus to the editing host while the DOM selection remains on the table viewport.
      const domSelection = event.target === editorElement ? domSelectionInTable() : undefined;
      const viewportFocused = event.target === wrapper || (event.target === editorElement && (viewportFocusTransferred || (domSelection && !domSelection.cell)));
      if (viewportFocused) viewportCell.current = true;
      if (event.key === "Tab" && event.target instanceof Node) {
        // ProseMirror binds Tab to cell navigation. Preserve that binding in cells.
        if (viewportFocused && !event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();
          table.setAttribute("data-table-selected", "");
          wrapButton.current?.focus({ preventScroll: true });
        } else if (viewportFocused || host.contains(event.target)) {
          event.stopPropagation();
        }
        return;
      }
      if (viewportFocused && event.key.startsWith("Arrow")) {
        moveSelectedCell(event);
        return;
      }
      if (event.defaultPrevented || !(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
        if (event.key.length === 1 || ["Enter", "Backspace", "Delete", "Escape"].includes(event.key)) clearViewportFocus();
        return;
      }
      const cell = viewportFocused ? tableCell(wrapper, activeCell.current) : event.target === editorElement ? cellAtSelection() : null;
      if (!cell) return;
      event.preventDefault();
      event.stopPropagation();
      chooseCell(cell);
      table.setAttribute("data-table-tools-open", "");
      changeMenu(true);
      menuButton.current?.focus({ preventScroll: true });
    }

    function rememberCaret() {
      const cell = editor.prosemirrorView.hasFocus() ? cellAtSelection() : null;
      const editorFocused = wrapper.ownerDocument.activeElement === editorElement;
      const viewportSelected = editorFocused && (viewportFocusTransferred || !!domSelectionInTable());
      table.toggleAttribute("data-table-selected", !!cell || viewportSelected);
      table.toggleAttribute("data-table-viewport-focused", editorFocused && viewportFocusTransferred);
      if (cell && !viewportFocusTransferred) chooseCell(cell);
    }

    let frame = 0;
    function afterFocus(event: FocusEvent) {
      if (event.type === "focusin") {
        viewportFocusTransferred = event.target === editorElement && event.relatedTarget === wrapper;
      } else if (event.target === editorElement) {
        viewportFocusTransferred = false;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(rememberCaret);
    }

    function clearViewportFocus() {
      viewportCell.current = false;
      if (!viewportFocusTransferred) return;
      viewportFocusTransferred = false;
      rememberCaret();
    }
    function onEditorPointer(event: PointerEvent) {
      if (!(event.target instanceof Node) || !host.contains(event.target)) clearViewportFocus();
    }
    const unsubscribeSelection = editor.onSelectionChange(rememberCaret);
    const resize = new ResizeObserver(alignToolbar);
    const accessObserver = new MutationObserver(() => setEditable(editor.isEditable));
    resize.observe(wrapper);
    resize.observe(grid);
    accessObserver.observe(editorElement, { attributes: true, attributeFilter: ["contenteditable"] });
    wrapper.addEventListener("pointerdown", onPointer);
    wrapper.addEventListener("focus", onViewportFocus);
    editorElement.addEventListener("pointerdown", onEditorPointer, true);
    editorElement.addEventListener("keydown", handleTableKeyboard, true);
    editorElement.addEventListener("focusin", afterFocus);
    editorElement.addEventListener("focusout", afterFocus);
    alignToolbar();
    rememberCaret();
    return () => {
      unsubscribeSelection?.();
      resize.disconnect();
      accessObserver.disconnect();
      cancelAnimationFrame(frame);
      wrapper.removeEventListener("pointerdown", onPointer);
      wrapper.removeEventListener("focus", onViewportFocus);
      editorElement.removeEventListener("pointerdown", onEditorPointer, true);
      editorElement.removeEventListener("keydown", handleTableKeyboard, true);
      editorElement.removeEventListener("focusin", afterFocus);
      editorElement.removeEventListener("focusout", afterFocus);
      table.removeAttribute("data-table-selected");
      table.removeAttribute("data-table-viewport-focused");
      selectionOutline.remove();
      wrapper.removeAttribute("tabindex");
      wrapper.removeAttribute("aria-label");
      wrapper.removeAttribute("role");
    };
  }, [changeMenu, editor, host, table, wrapper]);

  function showPreview() {
    const cell = tableCell(wrapper, activeCell.current);
    if (!cell) return;
    const row = cell.parentElement as HTMLTableRowElement;
    const block = editor.getBlock(id);
    const cellValue = block?.type === "table" ? block.content.rows[row.rowIndex]?.cells[cell.cellIndex] : undefined;
    const inlineContent = Array.isArray(cellValue) ? cellValue : cellValue?.content;
    const value = inlineContent?.map((item) => item.type === "text" ? item.text : item.content.map(({ text }) => text).join("")).join("");
    activeCell.current = cell;
    setPreview(value ?? cell.innerText);
    setCopyStatus("");
    setPreviewOpen(true);
    dialog.current?.showModal();
  }

  function editTable(command: typeof addRowAfter) {
    const cell = tableCell(wrapper, activeCell.current);
    if (!editor.isEditable || !cell) return;
    const position = editor.prosemirrorView.posAtDOM(cell, 0) - 1;
    editor.exec((state, dispatch) => {
      const selection = CellSelection.create(state.doc, position);
      const selected = state.apply(state.tr.setSelection(selection));
      return command(selected, dispatch);
    });
  }

  function alignCells(alignment: CellAlignment) {
    if (!editor.isEditable) return;
    const target = alignmentSelection?.doc === editor.prosemirrorState.doc
      ? alignmentSelection
      : captureAlignmentSelection(editor, wrapper, activeCell.current, viewportCell.current);
    if (target.cells.every((cell) => cell.alignment === alignment)) return;

    // One undoable transaction keeps the cell content, span and native colwidth intact.
    editor.transact((transaction) => {
      for (const cell of target.cells) {
        if (cell.alignment === alignment) continue;
        const node = transaction.doc.nodeAt(cell.position);
        if (node) transaction.setNodeMarkup(cell.position, null, { ...node.attrs, textAlignment: alignment });
      }
    });
  }

  const menuBlock = menuOpen && editable ? editor.getBlock(id) : undefined;
  const dimensions = menuBlock?.type === "table" ? menuBlock.content : undefined;

  return <>
    <WorkspaceTooltip label="自动换行" position="top">
      <button ref={wrapButton} type="button" className="icon-button" aria-label="自动换行" aria-pressed={wrap} onClick={() => {
        setWrap(!wrap);
        writeSettings(storageScope, (settings) => ({ ...settings, tables: { ...settings.tables, [id]: !wrap } }));
      }}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h12a3 3 0 0 1 0 6h-5m0 0 2-2m-2 2 2 2M4 18h3" /></svg></button>
    </WorkspaceTooltip>
    <Menu opened={menuOpen} onChange={changeMenu} position="bottom-end" offset={5} returnFocus
      middlewares={{ size: { padding: 8 } }}
      transitionProps={{ duration: 0 }} classNames={{ dropdown: "technical-table-menu" }}>
      <WorkspaceTooltip label="表格操作" position="top">
        <Menu.Target><button ref={menuButton} type="button" className="icon-button" aria-label="表格操作"><MoreIcon /></button></Menu.Target>
      </WorkspaceTooltip>
      <Menu.Dropdown aria-label="表格操作">
        <Menu.Item onClick={showPreview}>查看单元格</Menu.Item>
        {dimensions && <>
          <Menu.Divider />
          {!!alignmentSelection?.cells.length && <>
            <Menu.Label>单元格对齐</Menu.Label>
            {(Object.keys(cellAlignments) as CellAlignment[]).map((alignment) => {
              const checked = alignmentSelection.cells.every((cell) => cell.alignment === alignment);
              return <Menu.Item key={alignment} aria-checked={checked} onClick={() => alignCells(alignment)}
                renderRoot={(props) => <button {...props} role="menuitemradio" />}>
                {cellAlignments[alignment]}
              </Menu.Item>;
            })}
            <Menu.Divider />
          </>}
          <Menu.Item onClick={() => editTable(addRowAfter)}>下方插入行</Menu.Item>
          <Menu.Item onClick={() => editTable(addColumnAfter)}>右侧插入列</Menu.Item>
          <Menu.Item disabled={dimensions.rows.length < 2} onClick={() => editTable(deleteRow)}>删除当前行</Menu.Item>
          <Menu.Item disabled={dimensions.columnWidths.length < 2} onClick={() => editTable(deleteColumn)}>删除当前列</Menu.Item>
        </>}
      </Menu.Dropdown>
    </Menu>
    {createPortal(<><span className="technical-cell-announcement" role="status">{cellAnnouncement}</span><dialog ref={dialog} className="technical-cell-dialog" aria-label="单元格内容" onClick={(event) => {
      if (event.target === event.currentTarget) event.currentTarget.close();
    }} onClose={() => {
      setPreviewOpen(false);
      menuButton.current?.focus({ preventScroll: true });
    }}>
      <div>
        <h2>单元格内容</h2>
        <pre tabIndex={0}>{preview || "（空单元格）"}</pre>
        <footer>
          <span role="status">{copyStatus}</span>
          <button type="button" onClick={() => {
            void copyText(preview).then(() => setCopyStatus("已复制"), () => setCopyStatus("复制失败"));
          }}>复制单元格</button>
          <button type="button" onClick={() => dialog.current?.close()}>关闭</button>
        </footer>
      </div>
    </dialog></>, document.body)}
  </>;
}

function tableCell(wrapper: HTMLElement, cell: HTMLTableCellElement | null) {
  return cell?.isConnected && wrapper.contains(cell) ? cell : wrapper.querySelector<HTMLTableCellElement>("td, th");
}
