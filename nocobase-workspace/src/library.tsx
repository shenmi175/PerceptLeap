import { useMemo, useState, type FormEvent } from "react";
import { Menu } from "@mantine/core";
import type { Note, Notebook, NoteStatus, SavedView, ViewType } from "./api";
import {
  BoardIcon, CalendarIcon, ChartIcon, ChevronIcon, ClockIcon, CloseIcon, GalleryIcon,
  MoreIcon, OutlineIcon, PlusIcon, SearchIcon, SharedIcon, StarIcon, TableIcon, TemplateIcon,
} from "./icons";
import { ACCESS_LABEL, can, formatDate, inputDate, NavigationToggle, NoteIcon, STATUSES, STATUS_LABEL } from "./workspace-common";
import { WorkspaceTooltip } from "./workspace-ui";
import { WorkspaceDialog } from "./workspace-primitives";
import "./library.css";

type SortOrder = "default" | "updated" | "title" | "visited";

export interface LibraryViewState {
  view: ViewType;
  query: string;
  status: NoteStatus | "all";
  tag: string;
  sort: SortOrder;
  sharingDirection?: "incoming" | "outgoing";
}

export type LibraryAction = "move" | "archive" | "tag";

export const DEFAULT_LIBRARY_VIEW: LibraryViewState = {
  view: "list", query: "", status: "all", tag: "all", sort: "default",
};

const primaryViews = [
  { type: "list", label: "列表", Icon: OutlineIcon },
  { type: "table", label: "表格", Icon: TableIcon },
] as const;

const secondaryViews = [
  { type: "board", label: "看板", Icon: BoardIcon },
  { type: "calendar", label: "日历", Icon: CalendarIcon },
  { type: "gallery", label: "画廊", Icon: GalleryIcon },
  { type: "timeline", label: "时间轴", Icon: ClockIcon },
  { type: "chart", label: "图表", Icon: ChartIcon },
] as const;

const sortOrders = { default: "默认顺序", updated: "最近更新", title: "按标题排序" };
const favoriteOrders = { updated: sortOrders.updated, visited: "最近访问", title: sortOrders.title };
const sharingDirections = { incoming: "与我共享的", outgoing: "我共享的" } as const;
const titleOrder = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
const visitClock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function notePreview(note: Note, notebooks: Map<string, Notebook>) {
  const text = note.excerpt;
  if (text) return text;
  const path: string[] = [];
  const visited = new Set<string>();
  let id = String(note.notebookId ?? "");
  while (id && !visited.has(id)) {
    visited.add(id);
    const notebook = notebooks.get(id);
    if (!notebook) break;
    if (notebook.title.trim()) path.unshift(notebook.title);
    id = String(notebook.parentId ?? "");
  }
  return path.join(" / ") || STATUS_LABEL[note.status ?? "Inbox"];
}

function compareNotes(left: Note, right: Note, sort: SortOrder) {
  if (sort === "updated") return (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "");
  if (sort === "title") return titleOrder.compare(left.title, right.title);
  if (sort === "visited") return visitTime(right) - visitTime(left);
  return 0;
}

function visitTime(note: Note) {
  return Date.parse(note.userState?.lastVisitedAt || "") || 0;
}

function stateFromView(view: SavedView): LibraryViewState {
  const { query, status, tag, sort } = view.config || {};
  return {
    view: view.type,
    query: typeof query === "string" ? query : "",
    status: STATUSES.find(item => item === status) ?? "all",
    tag: typeof tag === "string" && tag ? tag : "all",
    sort: sort === "updated" || sort === "title" ? sort : "default",
  };
}

interface NotesViewProps {
  notes: Note[];
  type: ViewType;
  sort: SortOrder;
  notebooks: Map<string, Notebook>;
  onSelect: (note: Note) => void;
  onStatus: (note: Note, status: NoteStatus) => void;
  onCreate: (parent?: Note) => void;
  onAction: (note: Note, action: LibraryAction) => void;
}

function RowActions({ note, onAction, onCreate }: {
  note: Note;
  onAction: NotesViewProps["onAction"];
  onCreate?: () => void;
}) {
  if (!can(note, "Editor")) return null;
  const label = "操作：" + (note.title || "无标题");
  return <Menu position="bottom-end" offset={5} middlewares={{ size: { padding: 5 } }} transitionProps={{ duration: 0 }} classNames={{ dropdown: "library-menu" }}>
    <WorkspaceTooltip label="页面操作">
      <Menu.Target>
        <button type="button" className="icon-button library-row-actions" aria-label={label}><MoreIcon /></button>
      </Menu.Target>
    </WorkspaceTooltip>
    <Menu.Dropdown aria-label={label}>
      {onCreate && <Menu.Item onClick={onCreate}>新建子页面</Menu.Item>}
      <Menu.Item onClick={() => onAction(note, "move")}>移动</Menu.Item>
      {note.status !== "Archived" && <Menu.Item onClick={() => onAction(note, "archive")}>归档</Menu.Item>}
      <Menu.Item onClick={() => onAction(note, "tag")}>添加标签</Menu.Item>
    </Menu.Dropdown>
  </Menu>;
}

function LibraryRow({ note, notebooks, onSelect, onAction, metadata, action, dateMode = "updated" }: Pick<NotesViewProps, "notebooks" | "onSelect"> & {
  note: Note;
  onAction?: NotesViewProps["onAction"];
  metadata?: string;
  action?: React.ReactNode;
  dateMode?: "updated" | "visited" | "clock";
}) {
  const preview = useMemo(() => notePreview(note, notebooks), [note.excerpt, note.title, note.notebookId, note.status, notebooks]);
  const title = note.title || "无标题";
  const shownDate = dateMode === "updated" ? note.updatedAt : note.userState?.lastVisitedAt;
  return <li className="library-list-row">
    <WorkspaceTooltip label={title}>
      <button type="button" className="library-list-open" aria-label={title} onClick={() => onSelect(note)}>
        <NoteIcon icon={note.icon} />
        <span className="library-note-text"><strong>{title}</strong><small title={metadata}>{metadata ?? preview}</small></span>
      </button>
    </WorkspaceTooltip>
    <span className="library-list-status">{STATUS_LABEL[note.status ?? "Inbox"]}</span>
    <time className="library-list-date" dateTime={shownDate}>{dateMode === "clock" && visitTime(note)
      ? visitClock.format(visitTime(note))
      : formatDate(shownDate)}</time>
    {action ?? (onAction && <RowActions note={note} onAction={onAction} />)}
  </li>;
}

type TreeTableOptions = Pick<NotesViewProps, "onSelect" | "onAction" | "onCreate"> & { childrenByParent: Map<string, Note[]> };

const libraryBatchSize = 80;

function BatchButton({ count, shown, onClick }: { count: number; shown: number; onClick: () => void }) {
  return <button type="button" className="library-view-button library-load-more" onClick={onClick}>
    显示更多 <span>（已显示 {shown} / {count}）</span>
  </button>;
}

function TreeTableBatch({ notes, depth, table }: { notes: Note[]; depth: number; table: TreeTableOptions }) {
  const [limit, setLimit] = useState(libraryBatchSize);
  return <>
    {notes.slice(0, limit).map(note => <TreeTableRow key={note.id} note={note} depth={depth} table={table} />)}
    {notes.length > limit && <tr><td colSpan={6}>
      <BatchButton count={notes.length} shown={limit} onClick={() => setLimit(value => value + libraryBatchSize)} />
    </td></tr>}
  </>;
}

function TreeTableRow({ note, depth, table }: { note: Note; depth: number; table: TreeTableOptions }) {
  const { onSelect, onCreate, onAction, childrenByParent } = table;
  const children = childrenByParent.get(String(note.id));
  const [open, setOpen] = useState(true);
  const title = note.title || "无标题";
  return <>
    <tr onClick={(event) => {
      if (event.target instanceof Element && event.currentTarget.contains(event.target) && !event.target.closest("button")) onSelect(note);
    }}>
      <td>
        <div className="library-table-title" style={{ paddingInlineStart: Math.min(depth, 12) * 12 }}>
          {children?.length ? <button type="button" className="library-disclosure" aria-expanded={open} aria-label={(open ? "收起子页面：" : "展开子页面：") + title} onClick={() => setOpen(!open)}>
            <ChevronIcon />
          </button> : <span className="library-disclosure" aria-hidden="true" />}
          <WorkspaceTooltip label={title}>
            <button type="button" className="library-table-open" onClick={() => onSelect(note)}>
              <NoteIcon icon={note.icon} /><span>{title}</span>
            </button>
          </WorkspaceTooltip>
        </div>
      </td>
      <td><span className="table-status">{STATUS_LABEL[note.status ?? "Inbox"]}</span></td>
      <td><div className="library-table-tags">{note.tags?.map(tag => <span className="table-tag" title={tag} key={tag}>{tag}</span>)}</div></td>
      <td>{inputDate(note.startDate)}</td>
      <td><time dateTime={note.updatedAt}>{formatDate(note.updatedAt, true)}</time></td>
      <td><RowActions note={note} onAction={onAction} onCreate={() => onCreate(note)} /></td>
    </tr>
    {open && children?.length ? <TreeTableBatch notes={children} depth={depth + 1} table={table} /> : null}
  </>;
}

function CalendarView({ notes, onSelect }: Pick<NotesViewProps, "notes" | "onSelect">) {
  const now = new Date();
  const [cursor, setCursor] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const cells = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(first);
    day.setDate(index - first.getDay() + 1);
    return day;
  });
  const keyOf = (day: Date) => day.getFullYear() + "-" + String(day.getMonth() + 1).padStart(2, "0") + "-" + String(day.getDate()).padStart(2, "0");
  const today = keyOf(now);
  const byDay = new Map<string, Note[]>();
  notes.forEach(note => {
    if (!note.startDate) return;
    const key = inputDate(note.startDate);
    const datedNotes = byDay.get(key) ?? [];
    datedNotes.push(note);
    byDay.set(key, datedNotes);
  });

  return <div className="calendar-view">
    <header>
      <button type="button" aria-label="上个月" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>‹</button>
      <strong>{new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" }).format(cursor)}</strong>
      <button type="button" aria-label="下个月" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>›</button>
      <button type="button" onClick={() => setCursor(new Date(now.getFullYear(), now.getMonth(), 1))}>今天</button>
    </header>
    <div className="calendar-grid">{cells.map(day => {
      const key = keyOf(day);
      return <div key={key} className={day.getMonth() !== cursor.getMonth() ? "outside" : key === today ? "today" : undefined}>
        <time dateTime={key}>{day.getDate()}</time>
        {byDay.get(key)?.map(note => <button type="button" key={note.id} onClick={() => onSelect(note)} title={note.title}>
          <NoteIcon icon={note.icon} />{note.title || "无标题"}
        </button>)}
      </div>;
    })}</div>
  </div>;
}

function NotesView({ notes, type, sort, notebooks, onSelect, onStatus, onCreate, onAction }: NotesViewProps) {
  const [limit, setLimit] = useState(libraryBatchSize);
  if (type === "table") {
    const ids = new Set(notes.map(note => String(note.id)));
    const childrenByParent = new Map<string, Note[]>();
    const roots: Note[] = [];
    notes.forEach(note => {
      const parent = String(note.parentId ?? "");
      if (!parent || !ids.has(parent)) roots.push(note);
      else {
        const children = childrenByParent.get(parent) ?? [];
        children.push(note);
        childrenByParent.set(parent, children);
      }
    });
    const order = (left: Note, right: Note) => sort === "default"
      ? (left.sort ?? 0) - (right.sort ?? 0) : compareNotes(left, right, sort);
    roots.sort(order);
    childrenByParent.forEach(children => children.sort(order));
    const table = { childrenByParent, onSelect, onAction, onCreate };
    return <div className="table-wrap"><table className="notes-table">
      <thead><tr>{["标题", "状态", "标签", "日期", "更新时间", "操作"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody><TreeTableBatch notes={roots} depth={0} table={table} /></tbody>
    </table></div>;
  }
  if (type === "board") {
    return <div className="board-view">{STATUSES.map(status => {
      const cards = notes.filter(note => (note.status ?? "Inbox") === status);
      return <section key={status} onDragOver={event => event.preventDefault()} onDrop={event => {
        event.preventDefault();
        const id = event.dataTransfer.getData("note-id");
        const note = notes.find(item => String(item.id) === id);
        if (note && can(note, "Editor") && (note.status ?? "Inbox") !== status) onStatus(note, status);
      }}>
        <header><span className={"status-dot " + status.toLowerCase()} />{STATUS_LABEL[status]} <small>{cards.length}</small></header>
        {cards.map(note => <button type="button" key={note.id} draggable={can(note, "Editor")} onDragStart={event => {
          if (can(note, "Editor")) event.dataTransfer.setData("note-id", String(note.id));
        }} onClick={() => onSelect(note)}>
          <strong><NoteIcon icon={note.icon} />{note.title || "无标题"}</strong><span>{note.tags?.join(" · ") || "无标签"}</span>
        </button>)}
      </section>;
    })}</div>;
  }
  if (type === "gallery") {
    return <div className="gallery-view">{notes.map(note => <button type="button" key={note.id} title={note.title} onClick={() => onSelect(note)}>
      <div className="gallery-cover" style={note.cover ? { backgroundImage: "url(" + note.cover + ")" } : undefined}>{!note.cover && <NoteIcon icon={note.icon} />}</div>
      <strong>{note.title || "无标题"}</strong><span>{notePreview(note, notebooks)}</span>
    </button>)}</div>;
  }
  if (type === "calendar") return <CalendarView notes={notes} onSelect={onSelect} />;
  if (type === "timeline") {
    const dated = notes.filter(note => note.startDate || note.endDate).sort((left, right) => String(left.startDate || "").localeCompare(String(right.startDate || "")));
    if (!dated.length) return <div className="library-empty"><p>当前页面还没有日期。</p></div>;
    return <div className="timeline-view">{dated.map(note => <button type="button" key={note.id} onClick={() => onSelect(note)}>
      <time>{inputDate(note.startDate) || "未定"} → {inputDate(note.endDate) || "未定"}</time>
      <span><NoteIcon icon={note.icon} />{note.title || "无标题"}</span>
    </button>)}</div>;
  }
  if (type === "chart") {
    const counts = STATUSES.map(status => notes.filter(note => (note.status ?? "Inbox") === status).length);
    const maximum = Math.max(1, ...counts);
    return <div className="chart-view"><h3>页面状态分布</h3>{STATUSES.map((status, index) => <div key={status}>
      <span>{STATUS_LABEL[status]}</span><div><i style={{ width: counts[index] / maximum * 100 + "%" }} /></div><strong>{counts[index]}</strong>
    </div>)}</div>;
  }
  const ordered = sort === "default" ? notes : [...notes].sort((left, right) => compareNotes(left, right, sort));
  return <>
    <ul className="list-view library-list">{ordered.slice(0, limit).map(note => <LibraryRow key={note.id} note={note} notebooks={notebooks} onSelect={onSelect} onAction={onAction} />)}</ul>
    {ordered.length > limit && <BatchButton count={ordered.length} shown={limit} onClick={() => setLimit(value => value + libraryBatchSize)} />}
  </>;
}

interface DatabasePageProps extends Pick<NotesViewProps, "notes" | "onSelect" | "onStatus" | "onCreate" | "onAction"> {
  title: string;
  privateScope?: boolean;
  notebooks: Notebook[];
  views: SavedView[];
  notebookId?: Notebook["id"] | null;
  state: LibraryViewState;
  onStateChange: (state: LibraryViewState) => void;
  onSaveView: (view: Omit<SavedView, "id">) => Promise<void>;
  onDeleteView: (id: SavedView["id"]) => Promise<void>;
  onToggleSidebar: () => void;
}

export function DatabasePage({
  title, privateScope, notes, notebooks, views, notebookId, state, onStateChange, onSelect, onStatus, onCreate, onAction, onSaveView, onDeleteView, onToggleSidebar,
}: DatabasePageProps) {
  const [viewName, setViewName] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const { view, query, status, tag, sort } = state;
  const filter = query.trim().toLocaleLowerCase();
  const filtered = Boolean(filter || status !== "all" || tag !== "all");
  const bookMap = useMemo(() => new Map(notebooks.map(book => [String(book.id), book])), [notebooks]);
  const tags = useMemo(() => [...new Set(notes.flatMap(note => note.tags ?? []))].sort(titleOrder.compare), [notes]);
  const scopedViews = privateScope ? [] : views.filter(item => String(item.notebookId ?? "") === String(notebookId ?? ""));
  const visible = useMemo(() => notes.filter(note =>
    (status === "all" || (note.status ?? "Inbox") === status)
    && (tag === "all" || note.tags?.includes(tag))
    && (!filter || [note.title, note.excerpt ?? "", ...(note.tags ?? [])].some(text => text.toLocaleLowerCase().includes(filter))),
  ), [notes, status, tag, filter]);
  const highlightedSavedView = scopedViews.find(item => {
    const saved = stateFromView(item);
    return saved.view === view && saved.query === query && saved.status === status && saved.tag === tag && saved.sort === sort;
  });
  const currentSecondary = secondaryViews.find(item => item.type === view);
  const currentBook = bookMap.get(String(notebookId));

  function changeView(patch: Partial<LibraryViewState>) {
    onStateChange({ ...state, ...patch });
  }

  async function saveView(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!viewName?.trim() || saving) return;
    setSaving(true);
    setSaveError("");
    try {
      await onSaveView({ title: viewName.trim(), type: view, notebookId, config: { query, status, tag, sort } });
      setViewName(null);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "保存视图失败");
    } finally {
      setSaving(false);
    }
  }

  return <section className="page-shell database-page library-page">
    <header className="topbar library-topbar">
      <NavigationToggle onClick={onToggleSidebar} />
      <div className="breadcrumb"><span title={title}>{title}</span></div>
      <div className="topbar-actions"><span className="library-count">{visible.length} 个页面</span></div>
    </header>
    <main className="database-scroll">
      <div className="database-header">
        <div className="library-title-row">
          <div className="library-title"><NoteIcon icon={currentBook?.icon} notebook={Boolean(currentBook)} /><h1 title={title}>{title}</h1></div>
          <button type="button" className="primary-compact library-create" onClick={() => onCreate()}><PlusIcon />新建页面</button>
        </div>
        {privateScope && <p className="library-scope-description">你拥有且未向其他成员共享的页面。系统管理员仍可按系统权限访问。</p>}
        <div className="library-toolbar">
          <div className="library-view-switcher" role="group" aria-label="页面视图">
            {primaryViews.map(({ type, label, Icon }) => <button type="button" key={type} className="library-view-button" aria-pressed={view === type} onClick={() => changeView({ view: type })}>
              <Icon />{label}
            </button>)}
            {!privateScope && <Menu position="bottom-start" middlewares={{ size: { padding: 5 } }} transitionProps={{ duration: 0 }} classNames={{ dropdown: "library-menu" }}>
              <Menu.Target>
                <button type="button" className="library-view-button" aria-label="更多视图" data-selected={Boolean(currentSecondary)}>
                  <MoreIcon />{currentSecondary?.label || "更多视图"}
                </button>
              </Menu.Target>
              <Menu.Dropdown aria-label="更多视图">
                {secondaryViews.map(({ type, label, Icon }) => <Menu.Item key={type} leftSection={<Icon />} aria-current={view === type || undefined} onClick={() => changeView({ view: type })}>{label}</Menu.Item>)}
              </Menu.Dropdown>
            </Menu>}
          </div>
          <div className="library-filters" role="group" aria-label="页面筛选和排序">
            <label className="library-search"><SearchIcon /><input type="search" value={query} onChange={event => changeView({ query: event.target.value })} placeholder="筛选页面" aria-label="筛选页面" /></label>
            <select aria-label="按状态筛选" value={status} onChange={event => changeView({ status: event.target.value as LibraryViewState["status"] })}>
              <option value="all">全部状态</option>{STATUSES.map(item => <option value={item} key={item}>{STATUS_LABEL[item]}</option>)}
            </select>
            <select aria-label="按标签筛选" value={tag} onChange={event => changeView({ tag: event.target.value })}>
              <option value="all">全部标签</option>
              {tag !== "all" && !tags.includes(tag) && <option value={tag}>{tag}</option>}
              {tags.map(item => <option value={item} key={item}>{item}</option>)}
            </select>
            {(view === "list" || view === "table") && <select aria-label="页面排序" value={sort} onChange={event => changeView({ sort: event.target.value as SortOrder })}>
              {Object.entries(sortOrders).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select>}
            {!privateScope && <WorkspaceTooltip label="保存当前视图">
              <button type="button" className="icon-button library-save-view" aria-label="保存当前视图" onClick={() => { setViewName(title + "视图"); setSaveError(""); }}><TemplateIcon /></button>
            </WorkspaceTooltip>}
          </div>
        </div>
        {scopedViews.length > 0 && <div className="library-saved-views" role="group" aria-label="已保存的视图">
          {scopedViews.map(saved => <div className="library-saved-view" key={saved.id}>
            <WorkspaceTooltip label={saved.title}>
              <button type="button" aria-pressed={highlightedSavedView?.id === saved.id} onClick={() => onStateChange(stateFromView(saved))}>{saved.title}</button>
            </WorkspaceTooltip>
            <WorkspaceTooltip label="删除视图">
              <button type="button" className="icon-button" aria-label={"删除视图：" + saved.title} onClick={() => void onDeleteView(saved.id)}><CloseIcon /></button>
            </WorkspaceTooltip>
          </div>)}
        </div>}
      </div>
      {visible.length > 0
        ? <NotesView key={JSON.stringify([notebookId, privateScope, view, query, status, tag, sort])} notes={visible} type={view} sort={sort} notebooks={bookMap} onSelect={onSelect} onStatus={onStatus} onCreate={onCreate} onAction={onAction} />
        : <div className="library-empty" role="status">
          <p>{filtered ? "没有匹配的页面" : privateScope ? "还没有私人页面" : "暂无页面"}</p>
          {filtered && <button type="button" className="library-view-button" onClick={() => changeView({ query: "", status: "all", tag: "all" })}>清除筛选</button>}
        </div>}
      {view === "table" && visible.length > 0 && <section className="related-preview">
        <h2>页面预览</h2><div>{visible.slice(0, 4).map(note => <button type="button" key={note.id} title={note.title} onClick={() => onSelect(note)}>
          <header><NoteIcon icon={note.icon} /><strong>{note.title || "无标题"}</strong><em>{STATUS_LABEL[note.status ?? "Inbox"]}</em></header>
          <p>{notePreview(note, bookMap)}</p><small>更新于 {formatDate(note.updatedAt, true) || "—"}</small>
        </button>)}</div>
      </section>}
    </main>
    {viewName !== null && <WorkspaceDialog label="保存当前视图" onClose={() => { if (!saving) setViewName(null); }}>
      <form className="move-page-form library-view-form" onSubmit={saveView}>
        <h2>保存当前视图</h2>
        <label>视图名称<input autoFocus value={viewName} onChange={event => setViewName(event.target.value)} maxLength={100} required /></label>
        {saveError && <p role="alert">{saveError}</p>}
        <div>
          <button type="button" onClick={() => setViewName(null)} disabled={saving}>取消</button>
          <button type="submit" className="primary-compact" disabled={saving || !viewName.trim()}>{saving ? "保存中…" : "保存"}</button>
        </div>
      </form>
    </WorkspaceDialog>}
  </section>;
}

type FocusedLibraryScope = "recent" | "favorites" | "shared";
const focusedScopes = {
  recent: { title: "最近访问", Icon: ClockIcon, empty: "打开笔记后，访问记录会按日期显示在这里。" },
  favorites: { title: "收藏", Icon: StarIcon, empty: "还没有收藏。可以从现有笔记中添加。" },
  shared: { title: "共享", Icon: SharedIcon, empty: "其他成员与你共享的笔记会显示在这里。" },
};
const pageLength = 50;

function visitGroups(notes: Note[]) {
  const now = new Date();
  const previousDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const format = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" });
  const today = format.format(now);
  const yesterday = format.format(previousDay);
  const groups = new Map<string, Note[]>();
  for (const note of notes) {
    const date = format.format(visitTime(note));
    const label = date === today ? "今天" : date === yesterday ? "昨天" : date;
    const group = groups.get(label);
    if (group) group.push(note);
    else groups.set(label, [note]);
  }
  return groups;
}

function sharingMetadata(note: Note) {
  const sharing = note.sharing;
  const permission = ACCESS_LABEL[note.access ?? "Viewer"];
  if (sharing?.kind === "incoming") return [
    sharing.sourceName && "共享者 " + sharing.sourceName,
    permission,
  ].filter(Boolean).join(" · ");
  const names = sharing?.collaborators?.map(person => person.name).filter(Boolean) ?? [];
  const count = sharing?.collaboratorCount ?? names.length;
  return [
    count > 0 && count + " 位协作者",
    names.length > 0 && names.join("、"),
    permission,
  ].filter(Boolean).join(" · ");
}

interface FocusedLibraryProps extends Pick<DatabasePageProps, "notebooks" | "state" | "onStateChange" | "onSelect" | "onAction" | "onToggleSidebar"> {
  scope: FocusedLibraryScope;
  notes: Note[];
  allNotes: Note[];
  onFavorite: (note: Note, favorite: boolean) => Promise<boolean>;
}

export function FocusedLibraryPage({
  scope, notes, allNotes, notebooks, state, onStateChange, onSelect, onAction, onToggleSidebar, onFavorite,
}: FocusedLibraryProps) {
  const { title, Icon, empty } = focusedScopes[scope];
  const [limit, setLimit] = useState(pageLength);
  const [picker, setPicker] = useState<string | null>(null);
  const [pickingLimit, setPickingLimit] = useState(pageLength);
  const [busy, setBusy] = useState<string | null>(null);
  const [favoriteError, setFavoriteError] = useState("");
  const books = useMemo(() => new Map(notebooks.map(book => [String(book.id), book])), [notebooks]);
  const { query, sharingDirection = "incoming" } = state;
  const filter = query.trim().toLocaleLowerCase();
  const sort = scope === "recent" ? "visited" : state.sort === "default" ? "updated" : state.sort;
  const visible = useMemo(() => notes.filter(note =>
    (scope !== "shared" || note.sharing?.kind === sharingDirection)
    && (!filter || [note.title, ...(note.tags ?? [])].some(text => text.toLocaleLowerCase().includes(filter))),
  ).sort((left, right) => compareNotes(left, right, sort) || String(left.id).localeCompare(String(right.id))), [notes, scope, sharingDirection, filter, sort]);
  const pages = visible.slice(0, limit);
  const pickerQuery = picker?.trim().toLocaleLowerCase() || "";
  const addableNotes = picker === null ? [] : allNotes.filter(note =>
    !note.userState?.favorite && note.title.toLocaleLowerCase().includes(pickerQuery));

  function changeView(patch: Partial<LibraryViewState>) {
    setLimit(pageLength);
    onStateChange({ ...state, ...patch });
  }

  async function changeFavorite(note: Note, favorite: boolean) {
    if (busy) return;
    setBusy(String(note.id));
    setFavoriteError("");
    try {
      if (await onFavorite(note, favorite)) {
        if (favorite) setPicker(null);
      } else setFavoriteError("收藏状态未更新，请重试。");
    } finally {
      setBusy(null);
    }
  }

  function renderRow(note: Note) {
    return <LibraryRow key={note.id} note={note} notebooks={books} onSelect={onSelect}
      dateMode={scope === "recent" ? "clock" : sort === "visited" ? "visited" : "updated"}
      onAction={scope === "shared" ? onAction : undefined}
      metadata={scope === "shared" ? sharingMetadata(note) : undefined}
      action={scope === "favorites" ? <WorkspaceTooltip label="取消收藏">
        <button type="button" className="icon-button library-favorite-action" aria-label={"取消收藏：" + note.title}
          aria-pressed="true" disabled={Boolean(busy)} onClick={() => void changeFavorite(note, false)}><StarIcon /></button>
      </WorkspaceTooltip> : undefined} />;
  }

  return <section className="page-shell database-page library-page library-focused" data-scope={scope}>
    <header className="topbar library-topbar">
      <NavigationToggle onClick={onToggleSidebar} />
      <div className="breadcrumb"><span>{title}</span></div>
      <div className="topbar-actions"><span className="library-count">{visible.length} 个页面</span></div>
    </header>
    <main className="database-scroll">
      <div className="database-header">
        <div className="library-title-row">
          <div className="library-title"><Icon /><h1>{title}</h1></div>
          {scope === "favorites" && <button type="button" className="primary-compact library-create" onClick={() => {
            setFavoriteError(""); setPickingLimit(pageLength); setPicker("");
          }}><PlusIcon />添加收藏</button>}
        </div>
        <div className="library-toolbar">
          {scope === "shared" && <div className="library-view-switcher" role="group" aria-label="共享方向">
            {Object.entries(sharingDirections).map(([direction, label]) => <button key={direction} type="button"
              className="library-view-button" aria-pressed={sharingDirection === direction}
              onClick={() => changeView({ sharingDirection: direction as LibraryViewState["sharingDirection"] })}>{label}</button>)}
          </div>}
          <div className="library-filters" role="group" aria-label="页面筛选和排序">
            <label className="library-search"><SearchIcon />
              <input type="search" value={query} onChange={event => changeView({ query: event.target.value })} placeholder="筛选页面" aria-label="筛选页面" />
            </label>
            {scope === "favorites" && <select aria-label="收藏排序" value={sort} onChange={event => changeView({ sort: event.target.value as SortOrder })}>
              {Object.entries(favoriteOrders).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select>}
          </div>
        </div>
      </div>
      {pages.length > 0 ? scope === "recent" ? <div className="library-date-groups">
        {[...visitGroups(pages)].map(([label, values]) => <section key={label} aria-label={label}>
          <h2>{label}</h2><ul className="library-list list-view">{values.map(renderRow)}</ul>
        </section>)}
      </div> : <ul className="library-list list-view">{pages.map(renderRow)}</ul> : <div className="library-empty" role="status">
        <p>{filter ? "没有匹配的页面" : scope === "shared" && sharingDirection === "outgoing" ? "你共享给其他成员的笔记会显示在这里。" : empty}</p>
        {filter && <button type="button" className="library-view-button" onClick={() => changeView({ query: "" })}>清除筛选</button>}
      </div>}
      {visible.length > limit && <div className="library-load-more"><button type="button" className="library-view-button" onClick={() => setLimit(limit + pageLength)}>显示更多</button></div>}
      {favoriteError && picker === null && <p className="inline-error" role="alert">{favoriteError}</p>}
    </main>
    {picker !== null && <WorkspaceDialog label="添加收藏" onClose={() => { if (!busy) setPicker(null); }}>
      <section className="library-favorite-picker">
        <h2>添加收藏</h2>
        <label className="library-search"><SearchIcon /><input autoFocus type="search" aria-label="查找可收藏笔记" placeholder="查找可收藏笔记"
          value={picker} onChange={event => { setPicker(event.target.value); setPickingLimit(pageLength); }} /></label>
        {favoriteError && <p className="inline-error" role="alert">{favoriteError}</p>}
        {addableNotes.length ? <ul className="library-favorite-choices">
          {addableNotes.slice(0, pickingLimit).map(note => <li key={note.id}>
            <button type="button" className="library-list-open" disabled={Boolean(busy)}
              title={note.title} onClick={() => void changeFavorite(note, true)}>
              <NoteIcon icon={note.icon} /><span>{note.title || "无标题"}</span>
            </button>
          </li>)}
        </ul> : <p className="library-empty">{pickerQuery ? "没有匹配的可收藏笔记。" : "没有可添加的笔记。"}</p>}
        {addableNotes.length > pickingLimit && <button type="button" className="library-view-button" onClick={() => setPickingLimit(pickingLimit + pageLength)}>显示更多笔记</button>}
      </section>
    </WorkspaceDialog>}
  </section>;
}
