import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Menu } from "@mantine/core";
import type { DashboardData, Note, Notebook, NoteReminder, SessionUser, WorkspaceData } from "./api";
import { CalendarIcon, ChevronIcon, ClockIcon, ExternalIcon, FolderIcon, MoreIcon, PageIcon, PlusIcon, TemplateIcon } from "./icons";
import { can, formatDate, inputDate, NavigationToggle, NoteIcon, STATUS_LABEL } from "./workspace-common";
import { notebookNoteCounts } from "./workspace-navigation";
import { WorkspaceDialog } from "./workspace-primitives";
import { WorkspaceTooltip } from "./workspace-ui";
import "./workbench.css";

const ACTIVITY_LABELS: Record<string, string> = {
  created: "新建了", updated: "更新了", "ai-updated": "使用 AI 更新了", moved: "移动了",
  trashed: "移入回收站", restored: "恢复了", shared: "分享了", unshared: "调整了分享",
  commented: "评论了", uploaded: "上传文件到", "revision-restored": "恢复了历史版本",
  "template-created": "创建模板自", "template-used": "使用模板创建了",
  "reminder-created": "为页面设置了提醒", "relations-updated": "更新了关联页面",
};
const activityLimit = 4;
const pinLimit = 4;
const activityWindow = 5 * 60 * 1000;

function readPinnedBooks(key: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(stored) ? [...new Set(stored.filter(item => typeof item === "string"))].slice(0, pinLimit) : [];
  } catch { return []; }
}

function recentActivities(activities: DashboardData["activities"]) {
  const lastByEditor = new Map<string, number>();
  return [...activities].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")).filter(activity => {
    const actor = activity.actorId ?? activity.actor?.id;
    const time = Date.parse(activity.createdAt || "");
    if (actor == null || !Number.isFinite(time) || !["updated", "ai-updated"].includes(activity.kind)) return true;
    const key = JSON.stringify([String(activity.noteId), String(actor), activity.kind]);
    const last = lastByEditor.get(key);
    if (last != null && last - time < activityWindow) return false;
    lastByEditor.set(key, time);
    return true;
  });
}

interface WorkbenchProps {
  user: SessionUser;
  data: WorkspaceData;
  dashboard: DashboardData;
  onSelect: (note: Note) => void;
  onCreate: () => void;
  onCreateTodo: () => void;
  onCreateTagged: () => void;
  onCreateNotebook: () => void;
  onCompleteReminder: (reminder: NoteReminder) => void | Promise<void>;
  onDownload: (upload: DashboardData["recentUploads"][number]) => void;
  onUpload: () => void;
  onImportMarkdown?: () => void;
  onSelectBook: (book: Notebook) => void;
  onToggleSidebar: () => void;
}

function NoteRow({ note, context, onSelect }: { note: Note; context: string; onSelect: (note: Note) => void }) {
  const title = note.title || "无标题";
  return <li>
    <WorkspaceTooltip label={title}>
      <button type="button" className="workbench-item" onClick={() => onSelect(note)}>
        <span className="workbench-item-icon"><NoteIcon icon={note.icon} /></span>
        <span className="workbench-item-copy">
          <strong>{title}</strong>
          {context && <small>{context}</small>}
        </span>
      </button>
    </WorkspaceTooltip>
  </li>;
}

function ReminderRow({
  reminder, note, now, onSelect, onCompleteReminder,
}: {
  reminder: NoteReminder;
  note?: Note;
  now: Date;
  onSelect: (note: Note) => void;
  onCompleteReminder: WorkbenchProps["onCompleteReminder"];
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const due = new Date(reminder.dueAt) < now;
  const text = <>
    <strong>{reminder.title}</strong>
    <small><span className={due ? "workbench-overdue" : undefined}>{due ? "已到期" : "待处理"}</span> · {formatDate(reminder.dueAt, true)}</small>
  </>;

  async function complete() {
    setSaving(true);
    setError("");
    try {
      await onCompleteReminder(reminder);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "更新提醒失败");
    } finally {
      setSaving(false);
    }
  }

  return <li>
    <div className="workbench-reminder">
      <WorkspaceTooltip label="完成提醒">
        <button type="button" className="icon-button workbench-reminder-check" aria-label={"完成提醒 " + reminder.title}
          disabled={saving} onClick={() => void complete()}><span aria-hidden="true" /></button>
      </WorkspaceTooltip>
      {note ? <WorkspaceTooltip label={reminder.title}>
        <button type="button" className="workbench-item workbench-item-copy" onClick={() => onSelect(note)}>{text}</button>
      </WorkspaceTooltip> : <span className="workbench-item-copy">{text}</span>}
    </div>
    {error && <p role="alert" className="workbench-reminder-error">{error}</p>}
  </li>;
}

export function Workbench({
  user, data, dashboard, onSelect, onCreate, onCreateTodo, onCreateTagged, onCreateNotebook,
  onCompleteReminder, onDownload, onUpload, onImportMarkdown, onSelectBook, onToggleSidebar,
}: WorkbenchProps) {
  const [showActivities, setShowActivities] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [pinSearch, setPinSearch] = useState<string | null>(null);
  const pinKey = "notes.workspace.ui.v1." + user.id + ".pinned-books";
  const [pinnedBooks, setPinnedBooks] = useState(() => readPinnedBooks(pinKey));
  const notesById = new Map(data.notes.map(note => [String(note.id), note]));
  const bookById = new Map(data.notebooks.map(book => [String(book.id), book]));
  const notebookNames = new Map(data.notebooks.map(book => [String(book.id), book.title]));
  const notebookCounts = useMemo(() => notebookNoteCounts(data.notes, data.notebooks), [data.notes, data.notebooks]);
  const activePins = pinnedBooks.filter(id => bookById.has(id));
  const byUpdated = [...data.notes].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  const editable = byUpdated.filter(note => can(note, "Editor") && note.status !== "Archived");
  const byVisit = editable.filter(note => note.userState?.lastVisitedAt)
    .sort((a, b) => (b.userState?.lastVisitedAt || "").localeCompare(a.userState?.lastVisitedAt || ""));
  const resume = [...byVisit, ...editable.filter(note => !note.userState?.lastVisitedAt)].slice(0, 3);
  const resumeIds = new Set(resume.map(note => String(note.id)));
  const recent = byUpdated.filter(note => !resumeIds.has(String(note.id))).slice(0, 5);
  const favorites = byUpdated.filter(note => note.userState?.favorite).slice(0, 5);

  const notebookStats = new Map<string, { visits: number; lastVisit: string }>();
  const tagCounts = new Map<string, number>();
  let inProgress = 0;
  let archived = 0;
  for (const note of data.notes) {
    if (note.status === "Archived") archived += 1;
    if (note.status === "Draft" || note.status === "Writing") inProgress += 1;
    for (const tag of new Set(note.tags || [])) tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);

    if (note.notebookId == null) continue;
    const id = String(note.notebookId);
    const stats = notebookStats.get(id) || { visits: 0, lastVisit: "" };
    const visit = note.userState?.lastVisitedAt;
    if (visit) {
      stats.visits += 1;
      if (visit > stats.lastVisit) stats.lastVisit = visit;
    }
    notebookStats.set(id, stats);
  }

  const rankedBooks = [...data.notebooks].sort((a, b) => {
    const first = notebookStats.get(String(a.id));
    const second = notebookStats.get(String(b.id));
    return (second?.visits || 0) - (first?.visits || 0)
      || (second?.lastVisit || "").localeCompare(first?.lastVisit || "");
  });
  const books = [
    ...activePins.map(id => bookById.get(id)!),
    ...rankedBooks.filter(book => !activePins.includes(String(book.id))),
  ].slice(0, pinLimit);
  const tagEntries = [...tagCounts].sort(([tagA, countA], [tagB, countB]) => countB - countA || tagA.localeCompare(tagB)).slice(0, 6);
  const now = new Date();
  const today = inputDate(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString());
  const schedule = data.notes
    .filter(note => inputDate(note.startDate) === today)
    .sort((a, b) => (a.startDate || "").localeCompare(b.startDate || ""));
  const reminders = dashboard.reminders
    .filter(reminder => reminder.status === "pending")
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    .slice(0, 6);
  const activities = recentActivities(dashboard.activities.filter(entry => notesById.has(String(entry.noteId))));
  const uploads = dashboard.recentUploads.slice(0, 5);
  const createActions: Array<{ label: string; icon: ReactNode; run: () => void }> = [
    { label: "新建笔记本", icon: <FolderIcon />, run: onCreateNotebook },
    { label: "新建待办", icon: <ClockIcon />, run: onCreateTodo },
    { label: "上传文件", icon: <ExternalIcon />, run: onUpload },
    ...(onImportMarkdown ? [{ label: "导入 Markdown", icon: <PageIcon />, run: onImportMarkdown }] : []),
    { label: "新建带标签的笔记", icon: <TemplateIcon />, run: onCreateTagged },
  ];

  useEffect(() => {
    try { localStorage.setItem(pinKey, JSON.stringify(pinnedBooks)); } catch { /* Pins still work in this session. */ }
  }, [pinKey, pinnedBooks]);

  function togglePin(book: Notebook) {
    const id = String(book.id);
    setPinnedBooks(current => {
      const authorized = current.filter(value => bookById.has(value));
      if (authorized.includes(id)) return authorized.filter(value => value !== id);
      return authorized.length < pinLimit ? [...authorized, id] : authorized;
    });
  }

  function noteContext(note: Note, useVisited = false) {
    const date = useVisited ? note.userState?.lastVisitedAt || note.updatedAt : note.updatedAt;
    return [
      notebookNames.get(String(note.notebookId)),
      STATUS_LABEL[note.status || "Inbox"],
      formatDate(date, true),
    ].filter(Boolean).join(" · ");
  }

  return <section className="page-shell workbench">
    <header className="topbar">
      <NavigationToggle onClick={onToggleSidebar} />
      <div className="breadcrumb"><span>工作台</span></div>
    </header>
    <main className="workbench-scroll workbench-home-scroll">
      <div className="workbench-home">
        <header className="workbench-welcome">
          <h1>你好，{user.nickname?.trim() || "成员"}</h1>
          <div className="workbench-create-actions">
            <button type="button" className="primary-compact workbench-create" onClick={onCreate}><PlusIcon />新建笔记</button>
            <Menu position="bottom-end" offset={5} middlewares={{ size: { padding: 5 } }} returnFocus closeOnEscape opened={createMenuOpen} onChange={setCreateMenuOpen}
              classNames={{ dropdown: "workbench-create-menu" }}>
              <Menu.Target>
                <button type="button" className="icon-button" aria-label="更多创建操作" onKeyDown={event => {
                  if (createMenuOpen && event.key === "Escape") {
                    event.preventDefault();
                    setCreateMenuOpen(false);
                  }
                }}><MoreIcon /></button>
              </Menu.Target>
              <Menu.Dropdown aria-label="更多创建操作">
                {createActions.map(({ label, icon, run }) => <Menu.Item key={label} leftSection={icon} onClick={run}>{label}</Menu.Item>)}
              </Menu.Dropdown>
            </Menu>
          </div>
        </header>

        <div className="workbench-overview">
          <div className="workbench-overview-main">
            {resume.length > 0 && <section className="workbench-module workbench-resume">
              <h2>继续工作</h2>
              <ul>{resume.map(note => <NoteRow key={note.id} note={note} context={noteContext(note, true)} onSelect={onSelect} />)}</ul>
            </section>}

            <section className="workbench-module">
              <h2>最近编辑</h2>
              {recent.length ? <ul>
                {recent.map(note => <NoteRow key={note.id} note={note} context={noteContext(note)} onSelect={onSelect} />)}
              </ul> : <p className="workbench-empty">{resume.length ? "暂无其他编辑记录" : "暂无编辑记录"}</p>}
            </section>

            <section className="workbench-module">
              <div className="workbench-module-header"><h2>常用知识库</h2>
                {data.notebooks.length > 0 && <button type="button" className="workbench-more" onClick={() => setPinSearch("")}>管理固定</button>}
              </div>
              {books.length ? <ul className="workbench-books">
                {books.map(book => <li key={book.id}>
                  <WorkspaceTooltip label={book.title}>
                    <button type="button" className="workbench-item" onClick={() => onSelectBook(book)}>
                      <span className="workbench-item-icon"><NoteIcon icon={book.isDefault && book.icon === "📘" ? undefined : book.icon} notebook /></span>
                      <span className="workbench-item-copy"><strong>{book.title}</strong><small>{activePins.includes(String(book.id)) ? "已固定 · " : ""}{notebookCounts.get(String(book.id)) || 0} 条笔记</small></span>
                    </button>
                  </WorkspaceTooltip>
                </li>)}
              </ul> : <p className="workbench-empty">暂无笔记本</p>}
            </section>
          </div>

          <aside className="workbench-overview-aside" aria-label="安排和动态">
            <section className="workbench-module">
              <div className="workbench-module-header">
                <h2>安排与提醒</h2>
                <time dateTime={today}>{new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" }).format(now)}</time>
              </div>
              {schedule.length || reminders.length ? <ul>
                {schedule.map(note => <li key={"schedule-" + note.id}>
                  <WorkspaceTooltip label={note.title || "无标题"}>
                    <button type="button" className="workbench-item" onClick={() => onSelect(note)}>
                      <span className="workbench-item-icon"><CalendarIcon /></span>
                      <span className="workbench-item-copy">
                        <strong>{note.title || "无标题"}</strong>
                        <small>{note.endDate ? "今日安排 · 截至 " + inputDate(note.endDate) : "今日安排 · " + STATUS_LABEL[note.status || "Inbox"]}</small>
                      </span>
                    </button>
                  </WorkspaceTooltip>
                </li>)}
                {reminders.map(reminder => <ReminderRow key={"reminder-" + reminder.id} reminder={reminder}
                  note={notesById.get(String(reminder.noteId))} now={now} onSelect={onSelect} onCompleteReminder={onCompleteReminder} />)}
              </ul> : <p className="workbench-empty">今天没有安排或待处理提醒</p>}
            </section>

            <section className="workbench-module">
              <h2>收藏的笔记</h2>
              {favorites.length ? <ul>
                {favorites.map(note => <NoteRow key={note.id} note={note} context={notebookNames.get(String(note.notebookId)) || ""} onSelect={onSelect} />)}
              </ul> : <p className="workbench-empty">收藏笔记后可在这里快速打开。</p>}
            </section>

            <section className="workbench-module">
              <div className="workbench-module-header">
                <h2>最近动态</h2>
                {activities.length > activityLimit && <button type="button" className="workbench-more" aria-expanded={showActivities}
                  aria-controls="workbench-activities" onClick={() => setShowActivities(!showActivities)}>
                  {showActivities ? "收起" : "查看更多"}<ChevronIcon />
                </button>}
              </div>
              {activities.length ? <ul id="workbench-activities">
                {(showActivities ? activities : activities.slice(0, activityLimit)).map(activity => {
                  const note = notesById.get(String(activity.noteId))!;
                  const title = activity.title || note.title || "无标题";
                  const actor = activity.actor?.nickname?.trim() || "成员";
                  return <li key={activity.id}>
                    <WorkspaceTooltip label={title}>
                      <button type="button" className="workbench-item" onClick={() => onSelect(note)}>
                        <span className="avatar-small workbench-actor" aria-hidden="true">{Array.from(actor)[0]}</span>
                        <span className="workbench-item-copy">
                          <strong>{title}</strong>
                          <small>{actor} {ACTIVITY_LABELS[activity.kind] || "操作了页面"} · {formatDate(activity.createdAt, true)}</small>
                        </span>
                      </button>
                    </WorkspaceTooltip>
                  </li>;
                })}
              </ul> : <p className="workbench-empty">暂无动态</p>}
            </section>
          </aside>
        </div>

        <div className="workbench-secondary">
          <section className="workbench-module">
            <h2>知识库概览</h2>
            <dl className="workbench-metrics">
              <div><dt>全部笔记</dt><dd>{data.notes.length}</dd></div>
              <div><dt>处理中</dt><dd>{inProgress}</dd></div>
              <div><dt>已归档</dt><dd>{archived}</dd></div>
              <div><dt>标签</dt><dd>{tagCounts.size}</dd></div>
            </dl>
            {tagEntries.length > 0 && <>
              <h3>标签统计</h3>
              <ul aria-label="标签统计" className="workbench-tag-list">
                {tagEntries.map(([tag, count]) => <li key={tag}>
                  <span title={tag}>{tag}</span>
                  <strong>{count}</strong>
                  <span className="workbench-tag-track" aria-hidden="true">
                    <span style={{ width: (count / data.notes.length * 100) + "%" }} />
                  </span>
                </li>)}
              </ul>
            </>}
          </section>

          <section className="workbench-module">
            <h2>最近上传</h2>
            {uploads.length ? <ul>
              {uploads.map(upload => {
                const file = upload.filename || upload.title || "附件";
                return <li key={upload.noteId + "-" + upload.id}>
                  <WorkspaceTooltip label={file}>
                    <button type="button" className="workbench-item workbench-upload" aria-label={"下载 " + file} onClick={() => onDownload(upload)}>
                      <span className="workbench-item-icon"><PageIcon /></span>
                      <span className="workbench-item-copy"><strong>{file}</strong>{upload.noteTitle && <small title={upload.noteTitle}>{upload.noteTitle}</small>}</span>
                      {typeof upload.size === "number" && <small className="workbench-file-size">{Math.ceil(upload.size / 1024)} KB</small>}
                    </button>
                  </WorkspaceTooltip>
                </li>;
              })}
            </ul> : <p className="workbench-empty">暂无上传文件</p>}
          </section>
        </div>
      </div>
    </main>
    {pinSearch !== null && <WorkspaceDialog label="固定常用知识库" onClose={() => setPinSearch(null)}>
      <section className="workbench-pins">
        <h2>固定常用知识库</h2>
        <p role="status">已固定 {activePins.length} / {pinLimit}</p>
        <label>筛选笔记本<input type="search" autoFocus value={pinSearch} onChange={event => setPinSearch(event.target.value)} /></label>
        <div className="workbench-pin-list">
          {rankedBooks.filter(book => book.title.toLocaleLowerCase().includes(pinSearch.trim().toLocaleLowerCase())).map(book => {
            const pinned = activePins.includes(String(book.id));
            return <label key={book.id} className="workbench-pin-option" title={book.title}>
              <input type="checkbox" checked={pinned} disabled={!pinned && activePins.length >= pinLimit} onChange={() => togglePin(book)} />
              <span>{book.title}</span>
            </label>;
          })}
        </div>
        <button type="button" className="primary-compact" onClick={() => setPinSearch(null)}>完成</button>
      </section>
    </WorkspaceDialog>}
  </section>;
}
