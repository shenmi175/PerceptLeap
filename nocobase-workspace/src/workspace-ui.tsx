import {
  cloneElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type Dispatch, type DOMAttributes, type KeyboardEvent, type ReactElement, type ReactNode, type SetStateAction,
} from "react";
import { Tooltip } from "@mantine/core";
import { createPortal } from "react-dom";
import { api, type Note, type Notebook, type SessionUser } from "./api";
import { CloseIcon, MoreIcon, PageIcon, PlusIcon, SearchIcon } from "./icons";
import { orderWorkspaceTabs } from "./workspace-navigation";
import "./workspace-ui.css";

const narrowQuery = "(max-width: 1099px)";
const leftRange = [200, 400] as const;
const rightRange = [260, 420] as const;

export function WorkspaceTooltip({ label, position = "top", children, disabled = false }: {
  label: string;
  position?: "top" | "right" | "bottom" | "left";
  children: ReactElement<DOMAttributes<HTMLElement>>;
  disabled?: boolean;
}) {
  const [visibility, setVisibility] = useState<"closed" | "pending" | "open">("closed");
  const hovered = useRef(false);
  const keyboardFocused = useRef(false);

  useEffect(() => {
    if (disabled) {
      setVisibility("closed");
      return;
    }
    if (visibility === "closed") return;
    const timeout = visibility === "pending" ? window.setTimeout(() => setVisibility("open"), 350) : undefined;
    const dismiss = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      window.clearTimeout(timeout);
      setVisibility("closed");
    };
    window.addEventListener("keydown", dismiss, true);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("keydown", dismiss, true);
    };
  }, [disabled, visibility]);

  return <Tooltip label={label} position={position} opened={!disabled && visibility === "open"}
    events={{ hover: false, focus: false, touch: false }} classNames={{ tooltip: "workspace-tooltip" }}>
    {cloneElement(children, {
      onPointerEnter: (event) => {
        children.props.onPointerEnter?.(event);
        if (event.pointerType !== "mouse") return;
        hovered.current = true;
        if (!disabled && !keyboardFocused.current) setVisibility("pending");
      },
      onPointerLeave: (event) => {
        children.props.onPointerLeave?.(event);
        hovered.current = false;
        if (!keyboardFocused.current) setVisibility("closed");
      },
      onPointerDown: (event) => {
        children.props.onPointerDown?.(event);
        setVisibility("closed");
      },
      onFocus: (event) => {
        children.props.onFocus?.(event);
        keyboardFocused.current = event.currentTarget.matches(":focus-visible");
        if (!disabled && keyboardFocused.current) setVisibility("open");
      },
      onBlur: (event) => {
        children.props.onBlur?.(event);
        keyboardFocused.current = false;
        if (!hovered.current) setVisibility("closed");
      },
    })}
  </Tooltip>;
}

export type WorkspaceLayout = "standard" | "wide" | "focus";
export type WorkspaceTool = "toc" | "properties" | "related" | "comments" | "history" | "ai";
const tools: WorkspaceTool[] = ["toc", "properties", "related", "comments", "history", "ai"];
export interface WorkspacePreferences {
  leftWidth: number;
  rightWidth: number;
  leftOpen: boolean;
  rightOpen: boolean;
  rightTool?: WorkspaceTool;
  layout?: WorkspaceLayout;
  theme: "light" | "dark";
}

function clampWidth(value: number, range: readonly [number, number]) {
  return Math.min(range[1], Math.max(range[0], Math.round(value)));
}

function readPreferences(key: string): WorkspacePreferences {
  let saved: Partial<WorkspacePreferences> = {};
  let legacyTheme: string | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(key) || "{}") || {};
    legacyTheme = localStorage.getItem("notes.workspace.theme");
  } catch { /* Settings may be disabled by the browser. */ }
  const theme = saved.theme || legacyTheme;
  return {
    leftWidth: clampWidth(typeof saved.leftWidth === "number" ? saved.leftWidth : 260, leftRange),
    rightWidth: clampWidth(typeof saved.rightWidth === "number" ? saved.rightWidth : 300, rightRange),
    leftOpen: saved.leftOpen !== false,
    rightOpen: saved.rightOpen === true,
    rightTool: saved.rightTool && tools.includes(saved.rightTool) ? saved.rightTool : undefined,
    layout: saved.layout === "wide" || saved.layout === "focus" || saved.layout === "standard" ? saved.layout : undefined,
    theme: theme === "dark" || (!theme && matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light",
  };
}

export function useWorkspacePreferences(userId: SessionUser["id"]) {
  const key = `notes.workspace.ui.v1.${userId}`;
  const [settings, setSettings] = useState(() => ({ key, value: readPreferences(key) }));
  const preferences = settings.key === key ? settings.value : readPreferences(key);

  useEffect(() => {
    if (settings.key !== key) return;
    try { localStorage.setItem(key, JSON.stringify(settings.value)); } catch { /* Settings still work in memory. */ }
  }, [key, settings]);

  const updatePreferences: Dispatch<SetStateAction<WorkspacePreferences>> = (update) => {
    setSettings((current) => {
      const value = current.key === key ? current.value : readPreferences(key);
      return { key, value: typeof update === "function" ? update(value) : update };
    });
  };
  return [preferences, updatePreferences] as const;
}

export function useWorkspaceNarrow() {
  const [narrow, setNarrow] = useState(() => matchMedia(narrowQuery).matches);
  useEffect(() => {
    const query = matchMedia(narrowQuery);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
}

const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusableElements(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>(focusableSelector)].filter((element) => element.getClientRects().length > 0);
}

function trapFocus(event: KeyboardEvent, container: HTMLElement | null) {
  if (event.key !== "Tab" || !container) return;
  const controls = focusableElements(container).filter((control) => control.tabIndex >= 0);
  const first = controls[0];
  const last = controls[controls.length - 1];
  if ((!event.shiftKey && document.activeElement === last) || (event.shiftKey && document.activeElement === first)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

function ResizeHandle({ side, width, onWidth }: { side: "left" | "right"; width: number; onWidth: (value: number) => void }) {
  const drag = useRef<{ x: number; width: number }>();
  const isLeft = side === "left";
  const range = isLeft ? leftRange : rightRange;
  const direction = isLeft ? 1 : -1;

  return <div
    className={`pl-resize pl-resize-${side}`}
    role="separator" aria-orientation="vertical" tabIndex={0}
    aria-label={isLeft ? "调整左侧导航栏宽度" : "调整右侧工具面板宽度"}
    aria-valuemin={range[0]} aria-valuemax={range[1]} aria-valuenow={width} aria-valuetext={`${width} 像素`}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.focus();
      const panel = isLeft ? event.currentTarget.previousElementSibling : event.currentTarget.nextElementSibling;
      drag.current = { x: event.clientX, width: panel?.getBoundingClientRect().width || width };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={(event) => {
      if (drag.current) onWidth(clampWidth(drag.current.width + direction * (event.clientX - drag.current.x), range));
    }}
    onLostPointerCapture={() => { drag.current = undefined; }}
    onDoubleClick={() => onWidth(isLeft ? 260 : 300)}
    onKeyDown={(event) => {
      const step = event.shiftKey ? 32 : 8;
      const widths = { ArrowLeft: width - direction * step, ArrowRight: width + direction * step, Home: range[0], End: range[1] };
      if (!(event.key in widths)) return;
      event.preventDefault();
      onWidth(clampWidth(widths[event.key as keyof typeof widths], range));
    }}
  />;
}

interface WorkspaceFrameProps {
  left: ReactNode;
  children: ReactNode;
  rightRail?: ReactNode;
  rightPanel?: ReactNode;
  preferences: WorkspacePreferences;
  onPreferencesChange: Dispatch<SetStateAction<WorkspacePreferences>>;
  leftDrawer: boolean;
  rightDrawer: boolean;
  onLeftDrawerChange: (open: boolean) => void;
  onRightDrawerChange: (open: boolean) => void;
  focused?: boolean;
}

export function WorkspaceFrame({ left, children, rightRail, rightPanel, preferences, onPreferencesChange, leftDrawer, rightDrawer, onLeftDrawerChange, onRightDrawerChange, focused }: WorkspaceFrameProps) {
  const narrow = useWorkspaceNarrow();
  const leftVisible = !focused && (narrow ? leftDrawer : preferences.leftOpen);
  const railVisible = !focused && Boolean(rightRail);
  const rightVisible = !focused && (narrow ? rightDrawer && !leftDrawer && (Boolean(rightPanel) || railVisible) : Boolean(rightPanel) && preferences.rightOpen);
  const activeDrawer = narrow ? leftVisible ? "left" : rightVisible ? "right" : null : null;
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const centerRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!activeDrawer) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const center = centerRef.current;
    const rail = railRef.current;
    const drawer = activeDrawer === "left" ? leftRef.current : rightRef.current;
    if (center) center.inert = true;
    if (rail) rail.inert = true;
    drawer?.querySelector<HTMLElement>(".pl-drawer-close")?.focus();
    return () => {
      if (center) center.inert = false;
      if (rail) rail.inert = false;
      requestAnimationFrame(() => {
        if (center?.inert) return;
        if (previousFocus?.isConnected && previousFocus.getClientRects().length) previousFocus.focus();
        else center?.querySelector<HTMLElement>(".topbar button:not([disabled])")?.focus();
      });
    };
  }, [activeDrawer]);

  const closeDrawer = () => activeDrawer === "left" ? onLeftDrawerChange(false) : onRightDrawerChange(false);
  const handleDrawerKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!activeDrawer) return;
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      closeDrawer();
    }
    trapFocus(event, event.currentTarget);
  };

  return <div className="pl-frame" data-left-open={leftVisible} data-right-open={rightVisible} data-rail-visible={railVisible && !narrow}
    style={{ "--pl-left-request": `${preferences.leftWidth}px`, "--pl-right-request": `${preferences.rightWidth}px` } as CSSProperties}>
    {activeDrawer && <div className="pl-drawer-scrim" aria-hidden="true" onClick={closeDrawer} />}
    <div className="pl-side-left" id="workspace-navigation" ref={leftRef} hidden={!leftVisible}
      role={activeDrawer === "left" ? "dialog" : undefined} aria-modal={activeDrawer === "left" || undefined} aria-label={activeDrawer === "left" ? "知识库导航" : undefined} onKeyDown={handleDrawerKey}>
      {activeDrawer === "left" && <button type="button" className="pl-drawer-close" aria-label="关闭知识库导航" onClick={closeDrawer}><CloseIcon /></button>}
      {left}
    </div>
    {!narrow && leftVisible && <ResizeHandle side="left" width={preferences.leftWidth} onWidth={(width) => onPreferencesChange((current) => ({ ...current, leftWidth: width }))} />}
    <div className="pl-center" ref={centerRef}>{children}</div>
    {!narrow && rightVisible && <ResizeHandle side="right" width={preferences.rightWidth} onWidth={(width) => onPreferencesChange((current) => ({ ...current, rightWidth: width }))} />}
    <div className="pl-side-right" id="workspace-tools-panel" ref={rightRef} hidden={!rightVisible}
      role={activeDrawer === "right" ? "dialog" : undefined} aria-modal={activeDrawer === "right" || undefined} aria-label={activeDrawer === "right" ? "文档辅助工具" : undefined} onKeyDown={handleDrawerKey}>
      {activeDrawer === "right" && <button type="button" className="pl-drawer-close" aria-label="关闭文档辅助工具" onClick={closeDrawer}><CloseIcon /></button>}
      {activeDrawer === "right" && railVisible && <div className="pl-drawer-tools">{rightRail}</div>}
      {rightVisible && rightPanel}
    </div>
    <div className="pl-right-rail" ref={railRef} hidden={!railVisible || narrow}>{railVisible && !narrow && rightRail}</div>
  </div>;
}

export interface WorkspaceTab {
  id: string;
  title: string;
  pinned?: boolean;
  dirty?: boolean;
  icon?: ReactNode;
}

interface WorkspaceTabsProps {
  tabs: WorkspaceTab[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onCloseOthers: (id: string) => void;
  onTogglePin: (id: string) => void;
  onReorder: (ids: string[]) => void;
}

export function WorkspaceTabs({ tabs, activeId, onSelect, onClose, onCloseOthers, onTogglePin, onReorder }: WorkspaceTabsProps) {
  const ordered = useMemo(() => orderWorkspaceTabs(tabs), [tabs]);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const tabListRef = useRef<HTMLDivElement>(null);
  const dragId = useRef<string>();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [target, setTarget] = useState<{ id: string; before: boolean }>();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number }>();

  useEffect(() => {
    if (!activeId || !tabListRef.current) return;
    const showActive = () => buttons.current.get(activeId)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    showActive();
    const observer = new ResizeObserver(showActive);
    observer.observe(tabListRef.current);
    return () => observer.disconnect();
  }, [activeId, ordered.length]);

  useLayoutEffect(() => {
    const dropdown = menuRef.current;
    if (!menu || !dropdown) return;
    const viewport = window.visualViewport;
    const fitMenu = () => {
      const margin = 4;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      dropdown.style.maxWidth = `${Math.max(0, width - 2 * margin)}px`;
      dropdown.style.maxHeight = `${Math.max(0, height - 2 * margin)}px`;
      const bounds = dropdown.getBoundingClientRect();
      dropdown.style.left = `${Math.max(left + margin, Math.min(menu.x, left + width - bounds.width - margin))}px`;
      dropdown.style.top = `${Math.max(top + margin, Math.min(menu.y, top + height - bounds.height - margin))}px`;
    };
    fitMenu();
    window.addEventListener("resize", fitMenu);
    viewport?.addEventListener("resize", fitMenu);
    viewport?.addEventListener("scroll", fitMenu);
    return () => {
      window.removeEventListener("resize", fitMenu);
      viewport?.removeEventListener("resize", fitMenu);
      viewport?.removeEventListener("scroll", fitMenu);
    };
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest("[aria-controls]")?.getAttribute("aria-controls") === menuId) return;
      if (!menuRef.current?.contains(target as Node)) setMenu(undefined);
    };
    menuRef.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menu, menuId]);

  if (!ordered.length) return null;

  const showMenu = (id: string, x: number, y: number) => {
    setMenu({ id, x, y });
  };
  const focusTab = (id: string, select?: boolean) => {
    if (select) onSelect(id);
    requestAnimationFrame(() => (buttons.current.get(id) || (activeId && buttons.current.get(activeId)) || buttons.current.values().next().value)?.focus());
  };
  const finishMenu = (id: string, action?: () => void) => {
    setMenu(undefined);
    action?.();
    focusTab(id);
  };

  function moveTab(id: string, otherId: string, before: boolean) {
    const tab = ordered.find((item) => item.id === id);
    const other = ordered.find((item) => item.id === otherId);
    if (!tab || !other || tab.id === other.id || Boolean(tab.pinned) !== Boolean(other.pinned)) return;
    const ids = ordered.filter((item) => item.id !== id).map((item) => item.id);
    ids.splice(ids.indexOf(otherId) + (before ? 0 : 1), 0, id);
    if (ids.some((nextId, index) => nextId !== ordered[index].id)) onReorder(ids);
  }

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>, tab: WorkspaceTab, index: number) {
    const { key, shiftKey } = event;
    if (key === "ArrowLeft" || key === "ArrowRight") {
      event.preventDefault();
      const offset = key === "ArrowLeft" ? -1 : 1;
      const next = ordered[(index + offset + ordered.length) % ordered.length];
      if (shiftKey) {
        if (ordered[index + offset]) moveTab(tab.id, next.id, offset < 0);
      } else focusTab(next.id, true);
    } else if (key === "Home" || key === "End") {
      event.preventDefault();
      focusTab(ordered[key === "Home" ? 0 : ordered.length - 1].id, true);
    } else if (key === "Delete") {
      event.preventDefault();
      onClose(tab.id);
      focusTab(ordered[index + 1]?.id || ordered[index - 1]?.id || tab.id);
    } else if (key === "ContextMenu" || (event.shiftKey && key === "F10")) {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      showMenu(tab.id, rect.left, rect.bottom);
    }
  }

  const menuIndex = menu ? ordered.findIndex(item => item.id === menu.id) : -1;
  const menuTab = ordered[menuIndex];
  const menuPrevious = menuTab && ordered[menuIndex - 1];
  const menuNext = menuTab && ordered[menuIndex + 1];
  const rovingId = activeId || ordered[0].id;
  return <>
    <div className="pl-tabs" ref={tabListRef} role="tablist" aria-label="已打开的文档">
      {ordered.map((tab, index) => <div key={tab.id} role="presentation" className="pl-tab-row" data-active={tab.id === activeId} data-pinned={Boolean(tab.pinned)}
        data-drop={target?.id === tab.id ? target.before ? "before" : "after" : undefined}
        onContextMenu={(event) => { event.preventDefault(); showMenu(tab.id, event.clientX, event.clientY); }}
        onDragOver={(event) => {
          const moving = ordered.find((item) => item.id === dragId.current);
          if (!moving || moving.id === tab.id || Boolean(moving.pinned) !== Boolean(tab.pinned)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          const rect = event.currentTarget.getBoundingClientRect();
          setTarget({ id: tab.id, before: event.clientX < rect.left + rect.width / 2 });
        }}
        onDrop={(event) => {
          if (!dragId.current) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          moveTab(dragId.current, tab.id, event.clientX < rect.left + rect.width / 2);
          setTarget(undefined);
        }}>
        <WorkspaceTooltip label={tab.title || "无标题"} position="bottom" disabled={Boolean(menu || target)}>
          <button type="button" role="tab" id={`workspace-tab-${tab.id}`} aria-controls={`workspace-document-${tab.id}`}
            aria-selected={tab.id === activeId} aria-label={tab.title || "无标题"}
            aria-description={[tab.pinned && "已固定", tab.dirty && "尚未保存"].filter(Boolean).join("，") || undefined}
            tabIndex={tab.id === rovingId ? 0 : -1}
            ref={(node) => { if (node) buttons.current.set(tab.id, node); else buttons.current.delete(tab.id); }}
            onClick={() => onSelect(tab.id)} onKeyDown={(event) => onTabKey(event, tab, index)} draggable
            onDragStart={(event) => { dragId.current = tab.id; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/pl-note-tab", tab.id); }}
            onDragEnd={() => { dragId.current = undefined; setTarget(undefined); }}>
            <span className="pl-tab-icon" aria-hidden="true">{tab.pinned ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m16 3 5 5-2.3.7-3.6 3.6.4 3.7-1.3 1.3-7.5-7.5L8 8.5l3.7.4 3.6-3.6L16 3ZM10 14l-6 6" /></svg> : tab.icon || <PageIcon />}</span>
            <span className="pl-tab-title">{tab.title || "无标题"}</span>
            {tab.dirty && <span className="pl-tab-dirty" aria-hidden="true" />}
          </button>
        </WorkspaceTooltip>
        <WorkspaceTooltip label="标签页操作" position="bottom" disabled={Boolean(menu)}>
          <button type="button" className="pl-tab-action" tabIndex={-1} aria-label={`标签页操作：${tab.title}`}
            aria-haspopup="menu" aria-expanded={menu?.id === tab.id} aria-controls={menu?.id === tab.id ? menuId : undefined}
            onClick={(event) => {
              if (menu?.id === tab.id) { setMenu(undefined); return; }
              const rect = event.currentTarget.getBoundingClientRect();
              showMenu(tab.id, rect.left, rect.bottom);
            }}><MoreIcon /></button>
        </WorkspaceTooltip>
        {!tab.pinned && <WorkspaceTooltip label="关闭标签页" position="bottom">
          <button type="button" className="pl-tab-action pl-tab-close" tabIndex={-1} aria-label={`关闭：${tab.title}`} onClick={() => onClose(tab.id)}><CloseIcon /></button>
        </WorkspaceTooltip>}
      </div>)}
    </div>
    {menu && menuTab && createPortal(<div id={menuId} className="pl-tab-menu" ref={menuRef} role="menu" aria-label="标签页操作"
      style={{ left: menu.x, top: menu.y }} onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          finishMenu(menuTab.id);
        }
        if (event.key === "Tab") setMenu(undefined);
        const items = focusableElements(event.currentTarget);
        const current = items.indexOf(document.activeElement as HTMLElement);
        if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
          event.preventDefault();
          const index = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
          items[index]?.focus();
        }
      }}>
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => finishMenu(menuTab.id, () => onTogglePin(menuTab.id))}>{menuTab.pinned ? "取消固定" : "固定标签页"}</button>
      <button type="button" role="menuitem" tabIndex={-1} disabled={!menuPrevious || Boolean(menuPrevious.pinned) !== Boolean(menuTab.pinned)}
        onClick={() => finishMenu(menuTab.id, () => moveTab(menuTab.id, menuPrevious.id, true))}>左移标签页</button>
      <button type="button" role="menuitem" tabIndex={-1} disabled={!menuNext || Boolean(menuNext.pinned) !== Boolean(menuTab.pinned)}
        onClick={() => finishMenu(menuTab.id, () => moveTab(menuTab.id, menuNext.id, false))}>右移标签页</button>
      <button type="button" role="menuitem" tabIndex={-1} onClick={() => finishMenu(menuTab.id, () => onClose(menuTab.id))}>关闭标签页</button>
      <button type="button" role="menuitem" tabIndex={-1} disabled={ordered.length < 2} onClick={() => finishMenu(menuTab.id, () => onCloseOthers(menuTab.id))}>关闭其他标签页</button>
    </div>, document.body)}
  </>;
}

function notebookPath(note: Note, books: Map<string, Notebook>) {
  const names: string[] = [];
  const visited = new Set<string>();
  let id = String(note.notebookId ?? "");
  while (id && !visited.has(id)) {
    visited.add(id);
    const book = books.get(id);
    if (!book) break;
    names.unshift(book.title);
    id = String(book.parentId ?? "");
  }
  return names.join(" / ");
}

interface WorkspaceCommandPaletteProps {
  notes: Note[];
  notebooks: Notebook[];
  onClose: () => void;
  onSelect: (note: Note) => void;
  onCreate: () => void;
}

export function WorkspaceCommandPalette({ notes, notebooks, onClose, onSelect, onCreate }: WorkspaceCommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [response, setResponse] = useState<{ keyword: string; results?: Note[]; failed?: boolean }>();
  const keyword = query.trim();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const options = useRef(new Map<number, HTMLElement>());
  const books = useMemo(() => new Map(notebooks.map((book) => [String(book.id), book])), [notebooks]);
  const recent = useMemo(() => notes.filter((note) => note.userState?.lastVisitedAt).sort((left, right) =>
    String(right.userState?.lastVisitedAt).localeCompare(String(left.userState?.lastVisitedAt))).slice(0, 12), [notes]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inputRef.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);

  useEffect(() => {
    if (!keyword) return;
    let stale = false;
    const timer = window.setTimeout(async () => {
      try {
        const results = await api.search(keyword);
        if (!stale) setResponse({ keyword, results: Array.isArray(results) ? results : [] });
      } catch {
        if (!stale) setResponse({ keyword, failed: true });
      }
    }, 180);
    return () => { stale = true; window.clearTimeout(timer); };
  }, [keyword]);

  const ready = response?.keyword === keyword;
  const failed = ready && response?.failed;
  const results = !keyword ? recent : ready ? response.results || [] : [];
  const selected = Math.min(active, results.length);
  const loading = Boolean(keyword && !ready);

  useEffect(() => {
    options.current.get(selected)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  function choose(index: number) {
    const note = results[index];
    onClose();
    if (note) onSelect(note);
    else onCreate();
  }

  return createPortal(<div className="pl-search-scrim" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="pl-search" role="dialog" aria-modal="true" aria-label="搜索知识库" ref={dialogRef} onKeyDown={(event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
      trapFocus(event, dialogRef.current);
    }}>
      <div className="pl-search-input">
        <SearchIcon />
        <input ref={inputRef} role="combobox" aria-label="搜索标题、正文和标签" aria-controls={listId} aria-expanded="true" aria-autocomplete="list"
          aria-activedescendant={loading ? undefined : `${listId}-${selected}`} placeholder="搜索标题、正文和标签…" value={query}
          onChange={(event) => { setQuery(event.target.value); setActive(0); if (event.target.value.trim() !== keyword) setResponse(undefined); }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setActive((selected + (event.key === "ArrowDown" ? 1 : -1) + results.length + 1) % (results.length + 1));
            }
            if (event.key === "Enter" && !loading && (!keyword || results.length)) { event.preventDefault(); choose(selected); }
          }} />
        <button type="button" onClick={onClose} aria-label="关闭搜索"><kbd>Esc</kbd></button>
      </div>
      {!keyword && results.length > 0 && <div className="pl-search-label">最近访问</div>}
      {failed && <div className="pl-search-message" role="status">暂时无法连接搜索服务，请稍后重试。</div>}
      {loading && <div className="pl-search-message" role="status">正在搜索…</div>}
      {keyword && !loading && !results.length && <div className="pl-search-message" role="status">没有找到匹配的页面</div>}
      <div className="pl-search-list" role="listbox" id={listId} aria-label="搜索结果" aria-busy={loading}>
        {results.map((note, index) => <div className="pl-search-result" role="option" key={note.id} id={`${listId}-${index}`} aria-selected={selected === index}
          ref={(node) => { if (node) options.current.set(index, node); else options.current.delete(index); }}
          onPointerDown={(event) => event.preventDefault()} onPointerMove={() => setActive(index)} onClick={() => choose(index)}>
          <span className="pl-search-icon" aria-hidden="true">{note.icon && note.icon !== "📄" ? note.icon : <PageIcon />}</span>
          <span><strong>{note.title || "无标题"}</strong><small>{[notebookPath(note, books), (note.snippet || note.excerpt || "")].filter(Boolean).join(" · ")}</small></span>
        </div>)}
        <div className="pl-search-result" role="option" id={`${listId}-${results.length}`} aria-selected={!loading && selected === results.length}
          ref={(node) => { if (node) options.current.set(results.length, node); else options.current.delete(results.length); }}
          onPointerDown={(event) => event.preventDefault()} onPointerMove={() => setActive(results.length)} onClick={() => choose(results.length)}>
          <span className="pl-search-icon"><PlusIcon /></span><span><strong>新建页面</strong></span>
        </div>
      </div>
    </div>
  </div>, document.body);
}
