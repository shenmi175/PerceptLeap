import React, { FormEvent, ReactNode, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import { createPortal } from "react-dom";
import { MantineProvider, Menu } from "@mantine/core";
import { BlockNoteEditor, type Block } from "@blocknote/core";
import { zh } from "@blocknote/core/locales";
import { BlockNoteView } from "@blocknote/mantine";
import { FilePanel, FilePanelController, type FilePanelProps, useBlockNoteEditor } from "@blocknote/react";
import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import "./styles.css";
import "./admin.css";
import { AdminNotes } from "./admin";
import {
  api, ApiError, summaryForNote, type AccessLevel, type DashboardData, type Note, type NoteCollaborator,
  type NoteComment, type Notebook, type NoteReminder, type NoteRevision, type NoteStatus, type PublicUser,
  type SavedView, type SessionUser, type WorkspaceData,
} from "./api";
import {
  ChartIcon, ChevronIcon, ClockIcon, CloseIcon, CommentIcon, ExternalIcon,
  FocusIcon, HistoryIcon, LinkIcon, LogoutIcon, MenuIcon, MoonIcon, MoreIcon,
  OutlineIcon, PageIcon, PlusIcon, PropertiesIcon, SearchIcon, SettingsIcon, SidebarIcon,
  ShareIcon, SharedIcon, SparkleIcon, StarIcon, SunIcon, TemplateIcon, TrashIcon,
} from "./icons";

import { useNoteSession, type NoteSession, type SaveStatus } from "./note-session";
import { useMenuDismiss, WorkspaceDialog } from "./workspace-primitives";
import { WorkspaceFrame, WorkspaceTabs, WorkspaceCommandPalette, WorkspaceTooltip, useWorkspacePreferences, useWorkspaceNarrow } from "./workspace-ui";
import { TechnicalTableControls, technicalEditorOptions } from "./editor-tools";
import { ACCESS_LABEL, NoteIcon, NavigationToggle, STATUSES, STATUS_LABEL, can, rank, formatDate, inputDate } from "./workspace-common";
import { DatabasePage, DEFAULT_LIBRARY_VIEW, FocusedLibraryPage, type LibraryAction, type LibraryViewState } from "./library";
import { Workbench } from "./workbench";
import { notebookNoteCounts, orderWorkspaceTabs, useDocumentScroll } from "./workspace-navigation";
import "./workspace-design.css";
import { SaveNoteTemplateDialog, TemplatePage } from "./templates";
import { downloadMarkdown, savedBlocks } from "./markdown-document";
import { DateControl, localCalendarDate, reminderIso } from "./workspace-date";

type DocumentLayout = "standard" | "wide" | "focus";
type DocumentTool = "toc" | "properties" | "related" | "comments" | "history" | "ai";
const DOCUMENT_TOOLS = [
  { key: "toc", label: "页面目录", icon: OutlineIcon },
  { key: "properties", label: "页面属性", icon: PropertiesIcon },
  { key: "related", label: "关联页面", icon: LinkIcon },
  { key: "comments", label: "评论", icon: CommentIcon },
  { key: "history", label: "历史版本", icon: HistoryIcon },
  { key: "ai", label: "AI 助手", icon: SparkleIcon },
] as const;
const DOCUMENT_LAYOUTS = [
  { value: "standard", label: "标准模式" },
  { value: "wide", label: "宽屏模式" },
  { value: "focus", label: "专注模式" },
] as const;

const AI_ACTIONS = ["改写得更清晰", "润色", "缩写", "扩写", "总结", "翻译为英文", "续写", "生成提纲", "生成标题和标签", "回答关于当前页面的问题"];
const BRAND_NAME = "PerceptLeap 知识库";
const PAGE_ICONS = [
  "📄", "📝", "📘", "📙", "📕", "📗", "📓", "📒", "📚", "🔖",
  "💡", "🎯", "✅", "📌", "⭐", "❤️", "🔥", "🚀", "✨", "⚡",
  "🧠", "🤖", "🔬", "🧪", "💻", "🛠️", "⚙️", "📊", "📈", "🗂️",
  "🏠", "🏢", "🌏", "🌱", "🌳", "☕", "🎨", "🎵", "📷", "🎬",
  "👤", "👥", "💬", "📅", "⏰", "🔐", "🔗", "🧭", "🗺️", "🏷️",
];

function attachmentContentUrl(noteId: Note["id"], attachmentId: string | number) {
  const params = new URLSearchParams({ noteId: String(noteId), id: String(attachmentId), download: "0" });
  return `/api/notesWorkspace:download?${params}`;
}
function attachmentUrlNeedsRepair(url?: string) {
  return !url || /^file:/i.test(url) || /^\/?[a-z]:[\\/]/i.test(url);
}
function clipboardFiles(event: ClipboardEvent) {
  const items = Array.from(event.clipboardData?.items || []).filter((item) => item.kind === "file").map((item) => item.getAsFile()).filter(Boolean) as File[];
  return items.length ? items : Array.from(event.clipboardData?.files || []);
}
async function imageMimeType(file: File) {
  if (file.type.startsWith("image/")) return file.type;
  const extension = file.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  const byExtension: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp", svg: "image/svg+xml" };
  if (extension && byExtension[extension]) return byExtension[extension];
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const ascii = String.fromCharCode(...bytes);
  if (bytes[0] === 0x89 && ascii.slice(1, 4) === "PNG") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a")) return "image/gif";
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "image/webp";
  if (ascii.startsWith("BM")) return "image/bmp";
  return undefined;
}
async function normalizedImageFile(file: File) {
  const mime = await imageMimeType(file);
  if (!mime || file.type === mime) return { file, mime };
  return {
    file: new File([file], file.name || `粘贴图片-${Date.now()}`, { type: mime, lastModified: file.lastModified }),
    mime,
  };
}
async function insertClipboardFiles(editor: BlockNoteEditor, files: File[]) {
  let anchor: Block<any, any, any> = editor.getTextCursorPosition().block;
  let replaceEmpty = Array.isArray(anchor.content) && anchor.content.length === 0;
  for (const originalFile of files) {
    const { file, mime: imageMime } = await normalizedImageFile(originalFile);
    const nextBlock = { type: imageMime ? "image" : "file", props: { name: file.name || `粘贴文件-${Date.now()}` } } as const;
    const inserted = replaceEmpty
      ? editor.updateBlock(anchor, nextBlock)
      : editor.insertBlocks([nextBlock], anchor, "after")[0];
    replaceEmpty = false;
    anchor = inserted;
    if (!editor.uploadFile) continue;
    const update = await editor.uploadFile(file, inserted.id);
    editor.updateBlock(inserted, typeof update === "string" ? { props: { url: update } } : update);
  }
}
function PasteableFilePanel({ blockId }: FilePanelProps) {
  const editor = useBlockNoteEditor();
  const [pasteState, setPasteState] = useState<"idle" | "uploading" | "error">("idle");

  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const files = clipboardFiles(event);
      if (!files.length) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void (async () => {
        const block = editor.getBlock(blockId);
        if (!block || !editor.uploadFile) return;
        setPasteState("uploading");
        try {
          let selected = files[0];
          if (block.type === "image") {
            const candidates = await Promise.all(files.map(normalizedImageFile));
            const image = candidates.find((item) => item.mime);
            if (!image) throw new Error("CLIPBOARD_IMAGE_REQUIRED");
            selected = image.file;
          }
          let update = await editor.uploadFile(selected, blockId);
          if (!editor.getBlock(blockId)) return;
          if (typeof update === "string") update = { props: { name: selected.name, url: update } };
          editor.updateBlock(blockId, update);
          setPasteState("idle");
        } catch {
          setPasteState("error");
        }
      })();
    };
    document.addEventListener("paste", handlePaste, true);
    return () => document.removeEventListener("paste", handlePaste, true);
  }, [blockId, editor]);

  return <div className="pasteable-file-panel">
    <FilePanel blockId={blockId} />
    <p className={pasteState === "error" ? "error" : ""}>
      {pasteState === "uploading" ? "正在粘贴上传…" : pasteState === "error" ? "剪贴板中没有可用图片，请重新复制后再试" : "也可以直接按 Ctrl+V / ⌘V 粘贴剪贴板图片"}
    </p>
  </div>;
}
function attachmentIdsInBlocks(blocks: readonly Block[], noteId: Note["id"], attachments: Note["attachments"] = []) {
  const ids = new Set<string>();
  const byName = new Map<string, string[]>();
  attachments.forEach((item) => {
    const name = item.filename || item.title || "";
    if (name) byName.set(name, [...(byName.get(name) || []), String(item.id)]);
  });
  const visit = (items: readonly Block[]) => items.forEach((block) => {
    if (["image", "file", "audio", "video"].includes(block.type)) {
      const props = block.props as { url?: string; name?: string };
      let resolvedByUrl = false;
      if (props.url) {
        try {
          const url = new URL(props.url, location.origin);
          const id = url.searchParams.get("id");
          if (id && url.origin === location.origin && url.pathname === "/api/notesWorkspace:download" && url.searchParams.get("noteId") === String(noteId)) {
            ids.add(id);
            resolvedByUrl = true;
          }
        } catch { /* keep external and malformed URLs untouched */ }
      }
      if (!resolvedByUrl && props.name && attachmentUrlNeedsRepair(props.url)) {
        const matches = byName.get(props.name) || [];
        if (matches.length === 1) ids.add(matches[0]);
      }
    }
    if (block.children?.length) visit(block.children);
  });
  visit(blocks);
  return ids;
}
function notePath(note: Note, notes: Note[], notebooks: Notebook[]) {
  const items: Array<{ id: string; title: string; note?: Note; book?: Notebook }> = [];
  let notebook = notebooks.find((item) => String(item.id) === String(note.notebookId));
  const notebookPath: Notebook[] = [];
  const seen = new Set<string>();
  while (notebook && !seen.has(String(notebook.id))) {
    seen.add(String(notebook.id)); notebookPath.unshift(notebook);
    notebook = notebooks.find((item) => String(item.id) === String(notebook?.parentId));
  }
  notebookPath.forEach((item) => items.push({ id: "book-" + item.id, title: item.title, book: item }));
  let cursor = note.parentId;
  const ancestors: Note[] = [];
  while (cursor && !seen.has("note-" + cursor)) { const parent = notes.find((item) => String(item.id) === String(cursor)); if (!parent) break; seen.add("note-" + cursor); ancestors.unshift(parent); cursor = parent.parentId; }
  ancestors.forEach((item) => items.push({ id: `note-${item.id}`, title: item.title, note: item }));
  items.push({ id: `note-${note.id}`, title: note.title, note });
  return items;
}

interface TocItem { id: string; level: number; text: string; }
function contentText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(contentText).join("");
  if (!value || typeof value !== "object") return "";
  const item = value as { text?: unknown; content?: unknown };
  return typeof item.text === "string" ? item.text : contentText(item.content);
}
function extractToc(blocks: readonly Block[]) {
  const result: TocItem[] = [];
  const walk = (items: readonly Block[]) => items.forEach((block) => {
    if (block.type === "heading") {
      const level = Number((block.props as { level?: number }).level || 1);
      const text = contentText(block.content).trim();
      if (text && level <= 3) result.push({ id: block.id, level, text });
    }
    if (block.children?.length) walk(block.children);
  });
  walk(blocks); return result;
}

function Login({ onLogin, expectedUser }: { onLogin: (user: SessionUser) => void; expectedUser?: SessionUser }) {
  const [account, setAccount] = useState(""); const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      onLogin(await api.signIn(account.trim(), password, expectedUser?.id));
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : "登录失败"); }
    finally { setBusy(false); }
  }
  return <main className="login-shell"><form className="login-card" onSubmit={submit}>
    <div className="brand-mark">P</div><h1>{BRAND_NAME}</h1><p>{expectedUser ? "登录已失效，请使用原账号重新登录。当前编辑内容已保留，登录后将继续保存。" : "登录后访问你的私人工作区"}</p>
    <label>账号<input autoFocus autoComplete="username" value={account} onChange={(e) => setAccount(e.target.value)} placeholder="用户名或邮箱" required /></label>
    <label>密码<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="输入密码" required /></label>
    {error && <div className="login-error" role="alert">{error}</div>}
    <button className="primary-button" disabled={busy}>{busy ? "正在登录…" : "登录"}</button>
  </form></main>;
}

function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <aside className="right-drawer"><header><strong>{title}</strong><button className="icon-button" aria-label={"关闭" + title} onClick={onClose}><CloseIcon /></button></header><div className="drawer-body">{children}</div></aside>;
}

function TocPanel({ items, activeId, onClose, onNavigate }: { items: TocItem[]; activeId?: string; onClose: () => void; onNavigate: (id: string) => void }) {
  return <Drawer title="页面目录" onClose={onClose}>{items.length ? <nav className="toc-list" aria-label="页面目录">{items.map((item) => <button key={item.id} className={activeId === item.id ? "active" : ""} style={{ paddingLeft: 10 + (item.level - 1) * 18 }} onClick={() => onNavigate(item.id)}><span className="toc-level">H{item.level}</span><span>{item.text}</span></button>)}</nav> : <div className="toc-empty"><MenuIcon /><strong>还没有目录</strong><p>在正文中使用 H1、H2 或 H3 标题，目录会自动生成。</p></div>}</Drawer>;
}

function CommentsPanel({ note, onClose }: { note: Note; onClose: () => void }) {
  const [items, setItems] = useState<NoteComment[]>([]); const [draft, setDraft] = useState(""); const [error, setError] = useState("");
  const [members, setMembers] = useState<PublicUser[]>([]); const [mentions, setMentions] = useState<Array<PublicUser["id"]>>([]);
  const [busy, setBusy] = useState(false);
  const mayComment = can(note, "Commenter");
  const load = useCallback(() => api.listComments(note.id).then(setItems).catch((e) => setError(e.message)), [note.id]);
  useEffect(() => {
    void load();
    if (mayComment) void api.listMembers().then(setMembers, (reason) => setError(reason.message));
  }, [load, mayComment, note.id]);
  async function updateComment(operation: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await operation(); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "评论更新失败"); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim()) return;
    void updateComment(async () => {
      await api.addComment(note.id, draft, undefined, mentions);
      setDraft("");
      setMentions([]);
    });
  }
  return <Drawer title="评论" onClose={onClose}>
    {!can(note, "Commenter") && <p className="muted-callout">你可以阅读评论，但当前权限不能发表评论。</p>}
    <div className="comment-list">{items.map((item) => <article key={item.id} className={item.resolvedAt ? "resolved" : ""}>
      <header><span className="avatar-small">{(item.author?.nickname || item.author?.username || "用")[0]}</span><strong>{item.author?.nickname || item.author?.username || "用户"}</strong><time>{formatDate(item.createdAt, true)}</time></header>
      <p>{item.body}</p>{mayComment && <button className="text-button" disabled={busy} onClick={() => void updateComment(() => api.resolveComment(item.id, !item.resolvedAt))}>{item.resolvedAt ? "重新打开" : "解决"}</button>}
    </article>)}{!items.length && <div className="drawer-empty">还没有评论</div>}</div>
    {error && <div className="inline-error" role="alert">{error}</div>}
    {can(note, "Commenter") && <form className="comment-form" onSubmit={submit}><textarea value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="发表评论…" />
      <label className="mention-picker">提及成员<select value="" onChange={(e) => { const id = e.target.value; if (id && !mentions.some((item) => String(item) === id)) setMentions((items) => [...items, id]); }}><option value="">选择成员</option>{members.map((member) => <option key={member.id} value={String(member.id)}>{member.nickname || member.username || member.email}</option>)}</select></label>
      {mentions.length > 0 && <div className="mention-chips">{mentions.map((id) => { const member = members.find((item) => String(item.id) === String(id)); return <button type="button" key={id} onClick={() => setMentions((items) => items.filter((item) => String(item) !== String(id)))}>@{member?.nickname || member?.username || id} ×</button>; })}</div>}
      <button className="primary-button" disabled={busy || !draft.trim()}>{busy ? "正在提交…" : "评论"}</button></form>}
  </Drawer>;
}

function HistoryPanel({ note, onClose, onRestore, beforeChange, busy }: {
  note: Note; onClose: () => void; onRestore: (id: NoteRevision["id"]) => Promise<void>; beforeChange: () => Promise<boolean>; busy: boolean;
}) {
  const [items, setItems] = useState<NoteRevision[]>([]); const [label, setLabel] = useState(""); const [error, setError] = useState("");
  const load = useCallback(() => api.listRevisions(note.id).then(setItems).catch((e) => setError(e.message)), [note.id]);
  useEffect(() => { void load(); }, [load]);
  return <Drawer title="页面历史" onClose={onClose}>
    {can(note, "Editor") && <form className="revision-form" onSubmit={async (e) => { e.preventDefault(); try { if (!await beforeChange()) return; await api.createRevision(note.id, label); setLabel(""); await load(); } catch (reason) { setError(reason instanceof Error ? reason.message : "保存版本失败"); } }}><input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="命名当前版本" /><button disabled={busy}>保存版本</button></form>}
    <div className="revision-list">{items.map((item) => <article key={item.id}><div><strong>{item.label || (item.automatic ? "自动快照" : "历史版本")}</strong><span>版本 {item.revision} · {formatDate(item.createdAt, true)}</span></div>{can(note, "Editor") && <button disabled={busy} onClick={async () => { if (!confirm("恢复此版本？当前状态会先保存，可再次恢复。")) return; try { await onRestore(item.id); await load(); } catch (reason) { setError(reason instanceof Error ? reason.message : "恢复版本失败"); } }}>{busy ? "正在恢复…" : "恢复"}</button>}</article>)}{!items.length && <div className="drawer-empty">尚无历史快照</div>}</div>
    {error && <div className="inline-error">{error}</div>}
  </Drawer>;
}

const shareOptions = ["Viewer", "Commenter", "Editor"] as const;

function SharePanel({ note, onChange, onClose }: { note: Note; onChange: () => Promise<void>; onClose: () => void }) {
  const [userId, setUserId] = useState(""); const [permission, setPermission] = useState<AccessLevel>("Viewer"); const [message, setMessage] = useState("");
  const [members, setMembers] = useState<PublicUser[]>([]); const [collaborators, setCollaborators] = useState<NoteCollaborator[]>([]); const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => { if (!can(note, "Owner")) return; const [nextMembers, nextCollaborators] = await Promise.all([api.listMembers(query), api.listCollaborators(note.id)]); setMembers(nextMembers); setCollaborators(nextCollaborators); }, [note.id, note.access, query]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load().catch(reason => { setFailed(true); setMessage(reason.message); }), 180);
    return () => clearTimeout(timer);
  }, [load]);

  async function updateShare(action: () => Promise<unknown>, afterSave?: () => void) {
    if (pending) return;
    setPending(true);
    setFailed(false);
    setMessage("");
    try {
      await action();
      afterSave?.();
      await Promise.all([load(), onChange()]);
      setMessage("权限已更新");
    } catch (reason) {
      setFailed(true);
      setMessage(reason instanceof Error ? reason.message : "更新分享权限失败");
    } finally {
      setPending(false);
    }
  }

  return <Drawer title="分享页面" onClose={onClose}>
    <div className="permission-summary"><strong>当前权限：{ACCESS_LABEL[note.access ?? "Viewer"]}</strong><p>访问权限来自所在笔记本、上级页面或页面的直接共享。</p></div>
    {can(note, "Owner") ? <><form className="share-form" onSubmit={event => {
      event.preventDefault();
      if (userId) void updateShare(() => api.shareNote(note.id, userId, permission), () => setUserId(""));
    }}>
      <label>查找成员<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="姓名、用户名或邮箱" /></label>
      <label>成员<select value={userId} onChange={(e) => setUserId(e.target.value)} required><option value="">选择内部成员</option>{members.map((member) => <option key={member.id} value={String(member.id)}>{member.nickname || member.username || member.email}</option>)}</select></label>
      <label>权限<select value={permission} onChange={(e) => setPermission(e.target.value as AccessLevel)}>
        {shareOptions.map(role => <option key={role} value={role}>{ACCESS_LABEL[role]}</option>)}
      </select></label>
      <button type="submit" className="primary-button" disabled={pending}>添加或更新</button>
      {message && <p className="form-message" role={failed ? "alert" : "status"}>{message}</p>}
    </form><div className="collaborator-list"><h3>已分享成员</h3>{collaborators.map(item => {
      const name = item.user?.nickname || item.user?.username || String(item.userId);
      return <article key={item.id}>
        <span className="avatar-small">{Array.from(name)[0]}</span><div><strong>{name}</strong><small>{ACCESS_LABEL[item.permission]}</small></div>
        <select aria-label={name + "的权限"} value={item.permission} disabled={pending} onChange={event => {
          const updated = event.target.value as AccessLevel;
          void updateShare(() => api.shareNote(note.id, item.userId, updated));
        }}>
          {item.permission === "Owner" && <option value="Owner" disabled>{ACCESS_LABEL.Owner}</option>}
          {shareOptions.map(role => <option key={role} value={role}>{ACCESS_LABEL[role]}</option>)}
        </select>
        <button type="button" className="danger-subtle" disabled={pending} onClick={() => void updateShare(() => api.unshareNote(note.id, item.userId))}>移除</button>
      </article>;
    })}{!collaborators.length && <div className="drawer-empty">尚未直接分享给其他成员</div>}</div></> : <p className="muted-callout">所有者和管理员可以更改分享权限。</p>}
  </Drawer>;
}

function AIPanel({ note, onClose, onInsert, onReplace }: { note: Note; onClose: () => void; onInsert: (markdown: string) => void; onReplace: (markdown: string) => void }) {
  const [instruction, setInstruction] = useState(""); const [model, setModel] = useState("deepseek-v4-flash");
  const [webSearch, setWebSearch] = useState(false);
  const [output, setOutput] = useState(""); const [status, setStatus] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function run() { const prompt = instruction.trim(); if (!prompt || busy) return; setBusy(true); setOutput(""); setStatus(webSearch ? "准备联网检索…" : ""); setError(""); try { await api.askAI(prompt, { model, webSearch }, setOutput, setStatus); } catch (reason) { setError(reason instanceof Error ? reason.message : "AI 请求失败"); } finally { setBusy(false); } }
  return <Drawer title="Notes 助手" onClose={onClose}>
    <p className="muted-callout">助手仅使用你输入的问题。联网搜索可按需开启，结果生成后可预览。</p>
    <div className="ai-actions">{AI_ACTIONS.map((item) => <button key={item} className={instruction === item ? "active" : ""} onClick={() => setInstruction(item)}>{item}</button>)}</div>
    <textarea aria-label="AI 输入" className="ai-question" value={instruction} onChange={(e) => setInstruction(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void run(); } }} placeholder="直接输入问题或指令…（Ctrl/⌘ + Enter 生成）" />
    <div className="ai-options"><label><input type="checkbox" checked={webSearch} onChange={(e) => setWebSearch(e.target.checked)} />联网搜索</label></div>
    <label className="select-label">模型<select value={model} onChange={(e) => setModel(e.target.value)}><option value="deepseek-v4-flash">DeepSeek V4 Flash</option><option value="deepseek-v4-pro">DeepSeek V4 Pro</option></select></label>
    <button className="primary-button" onClick={() => void run()} disabled={busy || !instruction.trim()}>{busy ? "正在生成…" : "生成预览"}</button>
    {status && busy && <div className="ai-search-status">{status}</div>}{error && <div className="inline-error">{error}</div>}{(output || busy) && <div className="ai-preview"><div className="ai-preview-title">预览</div><pre>{output || "正在等待流式响应…"}</pre>{output && can(note, "Editor") && <div className="preview-actions"><button onClick={() => onInsert(output)}>插入末尾</button><button className="danger-subtle" onClick={() => onReplace(output)}>替换页面</button></div>}</div>}
  </Drawer>;
}

function PageInfoPanel({ note, notes, notebooks, reminders, onSelect, onSelectBook, onClose, onReminder, children }: {
  note: Note;
  notes: Note[];
  notebooks: Notebook[];
  reminders: NoteReminder[];
  onSelect: (note: Note) => void;
  onSelectBook: (book: Notebook) => void;
  onClose: () => void;
  onReminder: () => void;
  children: ReactNode;
}) {
  const parent = notes.find((item) => String(item.id) === String(note.parentId));
  const notebook = notebooks.find((item) => String(item.id) === String(note.notebookId));
  const descendants = notes.filter((item) => String(item.parentId) === String(note.id));
  const [dueAt, setDueAt] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function addReminder(event: FormEvent) {
    event.preventDefault();
    if (!dueAt || busy) return;
    const timestamp = reminderIso(dueAt);
    if (!timestamp) { setMessage("选择有效的提醒时间"); return; }
    setBusy(true);
    setMessage("");
    try {
      await api.createReminder(note.id, timestamp, note.title);
      setDueAt("");
      setMessage("提醒已添加");
      onReminder();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "添加提醒失败");
    } finally {
      setBusy(false);
    }
  }

  return <Drawer title="页面属性" onClose={onClose}><div className="inspector-content">
    <dl>
      <div><dt>所属笔记本</dt><dd>{notebook ? <button onClick={() => onSelectBook(notebook)}>{notebook.title}</button> : "未归类"}</dd></div>
      <div><dt>父页面</dt><dd>{parent ? <button onClick={() => onSelect(parent)}>{parent.title}</button> : "—"}</dd></div>
      <div><dt>子页面</dt><dd>{descendants.length ? descendants.map((child) => <button key={child.id} onClick={() => onSelect(child)}>{child.title}</button>) : "—"}</dd></div>
      <div><dt>权限</dt><dd><span className="permission-badge">{note.access || "Viewer"}</span></dd></div>
    </dl>
    {children}
    <section><h3>提醒</h3>
      {reminders.map((item) => <div className="document-reminder" key={item.id}>{formatDate(item.dueAt, true)}</div>)}
      <form className="reminder-create" onSubmit={addReminder}>
        <DateControl label="提醒时间" type="datetime-local" value={dueAt} onChange={setDueAt} />
        <button disabled={!dueAt || busy}>{busy ? "添加中…" : "添加"}</button>
      </form>
      {message && <p role="status">{message}</p>}
    </section>
    <section className="update-meta"><h3>记录</h3>
      <p>创建于 {formatDate(note.createdAt, true) || "—"}{note.createdBy && " · " + (note.createdBy.nickname || note.createdBy.username || "")}</p>
      <p>更新于 {formatDate(note.updatedAt, true) || "—"}{note.updatedBy && " · " + (note.updatedBy.nickname || note.updatedBy.username || "")}</p>
    </section>
  </div></Drawer>;
}

function RelatedPanel({ note, notes, onSelect, onSaved, onClose }: {
  note: Note; notes: Note[]; onSelect: (note: Note) => void; onSaved: (note: Note) => void; onClose: () => void;
}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const related = note.relatedNotes || [];
  const relatedIds = new Set(related.map((item) => String(item.id)));
  const candidates = notes.filter((item) => String(item.id) !== String(note.id) && !relatedIds.has(String(item.id)));
  async function update(ids: string[]) {
    if (busy) return;
    setBusy(true);
    try {
      onSaved(await api.setRelatedNotes(note.id, ids));
      setMessage("关联已更新");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "更新关联失败");
    } finally {
      setBusy(false);
    }
  }
  return <Drawer title="关联页面" onClose={onClose}>
    {can(note, "Editor") && <select className="relation-select" aria-label="添加关联页面" value="" disabled={busy || !candidates.length} onChange={(event) => { if (event.target.value) void update([...relatedIds, event.target.value]); }}>
      <option value="">添加关联页面</option>{candidates.map((item) => <option key={item.id} value={String(item.id)}>{item.title}</option>)}
    </select>}
    <div className="related-list">{related.map((item) => <div key={item.id}>
      <button onClick={() => onSelect(notes.find((page) => String(page.id) === String(item.id)) || item)}><NoteIcon icon={item.icon} />{item.title || "无标题"}</button>
      {can(note, "Editor") && <button aria-label={"取消关联：" + item.title} disabled={busy} onClick={() => void update([...relatedIds].filter((id) => id !== String(item.id)))}><CloseIcon /></button>}
    </div>)}</div>
    {!related.length && <p className="drawer-empty">尚无关联页面</p>}
    {message && <p role="status">{message}</p>}
  </Drawer>;
}

interface EditorProps {
  note: Note;
  userId: SessionUser["id"];
  notes: Note[];
  notebooks: Notebook[];
  reminders: NoteReminder[];
  theme: "light" | "dark";
  layout: DocumentLayout;
  active: boolean;
  locked: boolean;
  tool: DocumentTool | null;
  rightTarget: HTMLElement | null;
  onSaved: (note: Note) => void;
  registerSession: (id: string, session: NoteSession | null) => void;
  reportStatus: (id: string, status: SaveStatus) => void;
  onTrash: (note: Note) => void;
  onSelect: (note: Note) => void;
  onSelectBook: (book: Notebook) => void;
  onCreateChild: (note: Note) => void;
  onSharingChanged: () => Promise<void>;
  onTemplateCreated: (template: WorkspaceData["templates"][number]) => void;
  onToggleSidebar: () => void;
  onSearch: () => void;
  onOpenTools: () => void;
  onCloseTool: () => void;
  onLayout: (layout: DocumentLayout) => void;
  onReminder: () => void;
  onFeedback: (message: string, error?: boolean) => void;
}

function NoteEditor({
  note, userId, notes, notebooks, reminders, theme, layout, active, locked, tool, rightTarget, onSaved, registerSession, reportStatus,
  onTrash, onSelect, onSelectBook, onCreateChild, onSharingChanged, onTemplateCreated, onToggleSidebar, onSearch, onOpenTools,
  onCloseTool, onLayout, onReminder, onFeedback,
}: EditorProps) {
  const id = String(note.id);
  const storageScope = JSON.stringify([String(userId), id]);
  const [restoringVersion, setRestoringVersion] = useState(false);
  const editable = can(note, "Editor") && !locked && !restoringVersion;
  const initialBlocks = useMemo(() => savedBlocks(note.contentBlocks, note.content), [note.id]);
  const { current: noteRef, status: saveState, conflict, enqueue, flush, reset, hasWork, draft } = useNoteSession(note, onSaved, (patch): Partial<Note> => {
    if (patch.content !== undefined || !Array.isArray(patch.contentBlocks)) return patch;
    return { ...patch, content: editor.blocksToMarkdownLossy(patch.contentBlocks as Block[]) };
  });
  const [attachments, setAttachments] = useState(note.attachments || []);
  const [uploads, setUploads] = useState<Array<{ id: string; name: string; state: "uploading" | "error" }>>([]);
  const uploadsInProgress = useRef(0);
  const scrollRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const hydrated = useRef(false);
  const restoring = useRef(false);
  const restoreInProgress = useRef(false);
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const embeddedAttachments = useRef(new Set<string>());
  const attachmentSync = useRef<Promise<void> | null>(null);
  const editor = useMemo(() => BlockNoteEditor.create({
    ...technicalEditorOptions(storageScope),
    dictionary: { ...zh, placeholders: { ...zh.placeholders, default: "输入 / 选择区块，或直接开始写作", emptyDocument: "输入 / 选择区块，或直接开始写作", heading: "标题" } },
    initialContent: initialBlocks,
    uploadFile: async (file) => {
      if (!can(noteRef.current, "Editor") || lockedRef.current || restoreInProgress.current) throw new ApiError("当前页面暂时无法上传附件", 403);
      const uploadId = Date.now() + "-" + Math.random().toString(36).slice(2);
      const displayName = file.name || "粘贴文件";
      uploadsInProgress.current += 1;
      setUploads((items) => [...items, { id: uploadId, name: displayName, state: "uploading" }]);
      try {
        await attachmentSync.current;
        const attachment = await api.uploadAttachment(noteRef.current.id, file);
        setAttachments((items) => items.some((item) => String(item.id) === String(attachment.id)) ? items : [...items, attachment]);
        setUploads((items) => items.filter((item) => item.id !== uploadId));
        return { props: { url: attachmentContentUrl(noteRef.current.id, attachment.id), name: attachment.filename || attachment.title || displayName } };
      } catch (error) {
        setUploads((items) => items.map((item) => item.id === uploadId ? { ...item, state: "error" } : item));
        throw error;
      } finally {
        uploadsInProgress.current -= 1;
      }
    },
    resolveFileUrl: (url) => api.resolveFileUrl(url),
    pasteHandler: ({ event, editor: activeEditor, defaultPasteHandler }) => {
      const files = clipboardFiles(event);
      if (!files.length) return defaultPasteHandler();
      if (!can(noteRef.current, "Editor") || lockedRef.current || restoreInProgress.current) return false;
      void insertClipboardFiles(activeEditor, files).catch(() => onFeedback("粘贴附件失败，请重试", true));
      return true;
    },
  }), [note.id, storageScope]);
  const [title, setTitle] = useState(note.title || "");
  const [icon, setIcon] = useState(note.icon ?? "📄");
  const [status, setStatus] = useState<NoteStatus>(note.status || "Inbox");
  const [tags, setTags] = useState(note.tags || []);
  const [startDate, setStartDate] = useState(inputDate(note.startDate));
  const [endDate, setEndDate] = useState(inputDate(note.endDate));
  const [tagDraft, setTagDraft] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [iconDraft, setIconDraft] = useState("");
  const [shareOpen, setShareOpen] = useState(false);
  const [blockActions, setBlockActions] = useState<string>();
  const [conflictOpen, setConflictOpen] = useState(false);
  const [conflictBusy, setConflictBusy] = useState(false);
  const [revealHeading, setRevealHeading] = useState(false);
  const [headingSelected, setHeadingSelected] = useState(false);
  const [tocItems, setTocItems] = useState<TocItem[]>(() => extractToc(editor.document));
  const [firstBlock, setFirstBlock] = useState(() => editor.document[0]);
  const [activeHeading, setActiveHeading] = useState<string>();

  const queueSave = useCallback((patch: Partial<Note>) => {
    if (can(noteRef.current, "Editor") && !lockedRef.current && !restoreInProgress.current) enqueue(patch);
  }, [enqueue, noteRef]);
  useEffect(() => {
    registerSession(id, {
      hasWork: () => hasWork() || uploadsInProgress.current > 0 || Boolean(attachmentSync.current) || restoreInProgress.current,
      enqueue: queueSave,
      revision: () => noteRef.current.revision,
      confirmedNote: () => noteRef.current,
      flush: async () => {
        if (uploadsInProgress.current || restoreInProgress.current) return false;
        if (!await flush()) return false;
        await attachmentSync.current;
        return !hasWork() && !uploadsInProgress.current;
      },
    });
    return () => registerSession(id, null);
  }, [id, registerSession, hasWork, queueSave, flush, noteRef]);
  useEffect(() => reportStatus(id, saveState), [id, reportStatus, saveState]);
  useEffect(() => {
    if (!active) {
      setMenuOpen(false);
      setSaveTemplateOpen(false);
      setIconPickerOpen(false);
      setShareOpen(false);
      setBlockActions(undefined);
      setConflictOpen(false);
    } else if (conflict) setConflictOpen(true);
  }, [active, conflict]);
  useMenuDismiss(menuRef, menuOpen, () => setMenuOpen(false));

  useEffect(() => {
    if (saveState !== "saved") return;
    setTitle(note.title || "");
    setIcon(note.icon ?? "📄");
    setStatus(note.status || "Inbox");
    setTags(note.tags || []);
    setStartDate(inputDate(note.startDate));
    setEndDate(inputDate(note.endDate));
  }, [note, saveState]);

  useEffect(() => {
    if (!hydrated.current) {
      const imported = !initialBlocks && Boolean(note.content);
      if (imported) {
        const blocks = editor.tryParseMarkdownToBlocks(note.content || "");
        if (blocks.length) editor.replaceBlocks(editor.document, blocks);
      }
      const byName = new Map(attachments.map((item) => [item.filename || item.title || "", item]));
      const repair = (blocks: readonly Block[]) => blocks.forEach((block) => {
        const props = block.props as { url?: string; name?: string };
        const attachment = props.name ? byName.get(props.name) : undefined;
        if (attachment && ["image", "file", "audio", "video"].includes(block.type) && attachmentUrlNeedsRepair(props.url)) {
          editor.updateBlock(block, { props: { url: attachmentContentUrl(note.id, attachment.id) } });
        }
        if (block.children?.length) repair(block.children);
      });
      repair(editor.document);
      setTocItems(extractToc(editor.document));
      setFirstBlock(editor.document[0]);
      embeddedAttachments.current = attachmentIdsInBlocks(editor.document, note.id, attachments);
      hydrated.current = true;
    }
  }, [editor, initialBlocks, note.id, note.content, attachments]);

  useDocumentScroll(scrollRef, userId, note.id, active);

  useEffect(() => {
    if (!editable || saveState !== "saved" || !hydrated.current || uploadsInProgress.current || attachmentSync.current) return;
    const referenced = attachmentIdsInBlocks(editor.document, note.id, attachments);
    const detached = new Set([...embeddedAttachments.current].filter((item) => !referenced.has(item)));
    if (!detached.size) {
      embeddedAttachments.current = referenced;
      return;
    }
    const revision = noteRef.current.revision;
    const sync = api.getNote(note.id)
      .then((latest) => {
        if (latest.revision !== revision || noteRef.current.revision !== revision || hasWork()) return null;
        const retained = (latest.attachments || attachments).filter((item) => !detached.has(String(item.id)));
        return api.syncAttachments(note.id, retained.map((item) => item.id));
      })
      .then((synced) => {
        if (!synced) return;
        embeddedAttachments.current = referenced;
        setAttachments(synced);
        onSaved({ ...noteRef.current, attachments: synced });
      })
      .catch(() => onFeedback("附件状态未更新，请稍后重试", true))
      .finally(() => { attachmentSync.current = null; });
    attachmentSync.current = sync;
  }, [attachments, editable, editor, hasWork, note.id, noteRef, onFeedback, onSaved, saveState, uploads]);

  const leadingHeadingId = firstBlock?.type === "heading" && Number(firstBlock.props.level) === 1
    && title.trim() !== "" && contentText(firstBlock.content).trim().normalize("NFC") === title.trim().normalize("NFC")
    ? firstBlock.id : undefined;
  const collapsedHeading = leadingHeadingId && !revealHeading && !headingSelected ? leadingHeadingId : undefined;
  const availableToc = useMemo(() => tocItems.filter((item) => item.id !== collapsedHeading), [tocItems, collapsedHeading]);

  const headingElement = useCallback((blockId: string) =>
    scrollRef.current?.querySelector<HTMLElement>('[data-node-type="blockContainer"][data-id="' + CSS.escape(blockId) + '"]'), []);
  useLayoutEffect(() => {
    if (!collapsedHeading) return;
    const heading = headingElement(collapsedHeading)?.querySelector<HTMLElement>(".bn-block-content");
    if (!heading) return;
    heading.dataset.workspaceDuplicateHeading = "true";
    return () => { delete heading.dataset.workspaceDuplicateHeading; };
  }, [collapsedHeading, headingElement, tocItems]);
  useLayoutEffect(() => {
    const input = titleRef.current;
    if (!active || !input || !input.parentElement) return;
    const fit = () => {
      input.style.height = "auto";
      input.style.height = input.scrollHeight + "px";
    };
    fit();
    let width = input.clientWidth;
    const observer = new ResizeObserver(() => {
      if (input.clientWidth === width) return;
      width = input.clientWidth;
      fit();
    });
    observer.observe(input.parentElement);
    return () => observer.disconnect();
  }, [active, title]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !active) return;
    let frame = 0;
    const nodes = availableToc.map((item) => ({ id: item.id, element: headingElement(item.id) }));
    const update = () => {
      frame = 0;
      const threshold = root.getBoundingClientRect().top + 54;
      let found: string | undefined;
      for (const node of nodes) {
        if (!node.element) continue;
        if (node.element.getBoundingClientRect().top > threshold) break;
        found = node.id;
      }
      setActiveHeading(found || nodes[0]?.id);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const observer = new ResizeObserver(schedule);
    observer.observe(root);
    if (root.firstElementChild) observer.observe(root.firstElementChild);
    root.addEventListener("scroll", schedule, { passive: true });
    schedule();
    return () => {
      observer.disconnect();
      root.removeEventListener("scroll", schedule);
      cancelAnimationFrame(frame);
    };
  }, [active, availableToc, headingElement]);

  function contentChanged() {
    const blocks = editor.document;
    setTocItems(extractToc(blocks));
    setFirstBlock(blocks[0]);
    if (hydrated.current && !restoring.current) {
      for (const attachmentId of attachmentIdsInBlocks(blocks, note.id, attachments)) embeddedAttachments.current.add(attachmentId);
      queueSave({ contentBlocks: blocks, content: undefined });
    }
  }

  function loadIntoEditor(latest: Note) {
    const blocks = savedBlocks(latest.contentBlocks, latest.content) || editor.tryParseMarkdownToBlocks(latest.content || "");
    restoring.current = true;
    try {
      editor.replaceBlocks(editor.document, blocks.length ? blocks : [{ type: "paragraph", content: "" }]);
      const latestAttachments = latest.attachments ?? attachments;
      embeddedAttachments.current = attachmentIdsInBlocks(editor.document, note.id, latestAttachments);
      setAttachments(latestAttachments);
      setFirstBlock(editor.document[0]);
      reset({ ...noteRef.current, ...latest, attachments: latestAttachments });
      setConflictOpen(false);
    } finally {
      restoring.current = false;
    }
  }

  async function beforeServerChange() {
    if (!uploadsInProgress.current && await flush()) {
      await attachmentSync.current;
      return true;
    }
    onFeedback("请先处理当前页面的保存或附件上传", true);
    return false;
  }

  async function restoreVersion(revisionId: NoteRevision["id"]) {
    if (restoreInProgress.current || lockedRef.current) return;
    restoreInProgress.current = true;
    setRestoringVersion(true);
    try {
      if (!await beforeServerChange()) return;
      const restored = await api.restoreRevision(revisionId);
      const latest = await api.getNote(note.id).catch(() => restored);
      loadIntoEditor(latest.revision >= restored.revision ? latest : restored);
      onFeedback("已恢复历史版本");
    } finally {
      restoreInProgress.current = false;
      setRestoringVersion(false);
    }
  }

  async function resolveConflict(action: "reload" | "copy" | "overwrite") {
    if (!conflict || conflictBusy) return;
    setConflictBusy(true);
    try {
      if (action === "reload") {
        const latest = await api.getNote(note.id);
        if (latest.revision < conflict.latestRevision) throw new Error("服务器版本正在更新，请重试");
        loadIntoEditor(latest);
      } else if (action === "overwrite") {
        if (await flush(true)) setConflictOpen(false);
        else onFeedback("覆盖失败，编辑内容仍可重试", true);
      } else {
        const copy = await api.createNote({
          ...draft(), content: editor.blocksToMarkdownLossy(editor.document), contentBlocks: editor.document,
          title: (title || "无标题") + "（冲突副本）", notebookId: note.notebookId, parentId: note.parentId,
        });
        const latest = await api.getNote(note.id).catch(() => conflict.latestNote);
        loadIntoEditor(latest.revision >= conflict.latestRevision ? latest : conflict.latestNote);
        onSelect(copy);
      }
    } catch (reason) {
      onFeedback(reason instanceof Error ? reason.message : "未能处理编辑冲突", true);
    } finally {
      setConflictBusy(false);
    }
  }

  function addTag() {
    const nextTag = tagDraft.trim();
    setTagDraft("");
    if (!nextTag || tags.includes(nextTag)) return;
    const next = [...tags, nextTag];
    setTags(next);
    queueSave({ tags: next });
  }

  function chooseIcon(value: string) {
    setIcon(value);
    queueSave({ icon: value });
    setIconPickerOpen(false);
    setIconDraft("");
  }

  function applyAI(markdown: string, replace: boolean) {
    const blocks = editor.tryParseMarkdownToBlocks(markdown);
    if (!blocks.length) return;
    if (replace) {
      if (!confirm("用预览内容替换当前正文？")) return;
      editor.replaceBlocks(editor.document, blocks);
      queueSave({ content: markdown, contentBlocks: editor.document });
    } else {
      editor.insertBlocks(blocks, editor.document.at(-1)!, "after");
      contentChanged();
    }
    onCloseTool();
  }

  async function toggleFavorite() {
    const next = !noteRef.current.userState?.favorite;
    try {
      await api.setNoteState(note.id, { favorite: next });
      onSaved({ ...noteRef.current, userState: { ...noteRef.current.userState, favorite: next } });
    } catch (reason) {
      onFeedback(reason instanceof Error ? reason.message : "收藏状态更新失败", true);
    }
  }

  const path = notePath({ ...note, title }, notes, notebooks);
  const saveLabel = { saved: "已保存", dirty: "等待保存", saving: "保存中…", error: "保存失败", conflict: "编辑冲突" }[saveState];
  let panel: ReactNode;
  if (active && tool === "toc") panel = <TocPanel items={availableToc} activeId={activeHeading} onClose={onCloseTool} onNavigate={(blockId) => {
    const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    headingElement(blockId)?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    setActiveHeading(blockId);
  }} />;
  if (active && tool === "properties") panel = <PageInfoPanel note={note} notes={notes} notebooks={notebooks} reminders={reminders}
    onSelect={onSelect} onSelectBook={onSelectBook} onClose={onCloseTool} onReminder={onReminder}>
    <section className="document-properties">
      <label className="property-row"><span>状态</span><select disabled={!editable} value={status} onChange={(event) => {
        const next = event.target.value as NoteStatus;
        setStatus(next);
        queueSave({ status: next });
      }}>{STATUSES.map((item) => <option key={item} value={item}>{STATUS_LABEL[item]}</option>)}</select></label>
      <div className="property-row"><span>标签</span><div className="tag-editor">
        {tags.map((tag) => <button key={tag} className="tag" disabled={!editable} aria-label={editable ? "移除标签 " + tag : tag} onClick={() => {
          const next = tags.filter((item) => item !== tag);
          setTags(next);
          queueSave({ tags: next });
        }}>{tag}<CloseIcon /></button>)}
        {editable && <input aria-label="添加标签" value={tagDraft} onChange={(event) => setTagDraft(event.target.value)} onBlur={addTag} onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === ",") { event.preventDefault(); addTag(); }
        }} placeholder="添加标签" />}
      </div></div>
      <DateControl label="开始日期" disabled={!editable} value={startDate} onChange={value => {
        setStartDate(value); queueSave({ startDate: value || null });
      }} />
      <DateControl label="结束日期" disabled={!editable} value={endDate} onChange={value => {
        setEndDate(value); queueSave({ endDate: value || null });
      }} />
    </section>
  </PageInfoPanel>;
  if (active && tool === "related") panel = <RelatedPanel note={note} notes={notes} onSelect={onSelect} onSaved={onSaved} onClose={onCloseTool} />;
  if (active && tool === "comments") panel = <CommentsPanel note={note} onClose={onCloseTool} />;
  if (active && tool === "history") panel = <HistoryPanel note={note} onClose={onCloseTool} onRestore={restoreVersion} beforeChange={beforeServerChange} busy={restoringVersion || locked} />;
  if (active && tool === "ai") panel = <AIPanel note={note} onClose={onCloseTool}
    onInsert={(markdown) => applyAI(markdown, false)} onReplace={(markdown) => applyAI(markdown, true)} />;

  return <section className="page-shell document-shell">
    <header className="topbar">
      {layout === "focus" ? <button className="icon-button navigation-toggle" aria-label="退出专注模式" title="退出专注模式" onClick={() => onLayout("standard")}><FocusIcon /></button> : <NavigationToggle onClick={onToggleSidebar} />}
      <nav className="breadcrumb" aria-label="页面位置">{path.map((item, index) => <React.Fragment key={item.id}>
        {index > 0 && <span className="crumb-separator" aria-hidden="true">/</span>}
        {index === path.length - 1 ? <span className="breadcrumb-current" aria-current="page" title={item.title}>{item.title || "无标题"}</span>
          : <button title={item.title} onClick={() => { if (item.note) onSelect(item.note); else if (item.book) onSelectBook(item.book); }}>{item.title}</button>}
      </React.Fragment>)}</nav>
      <button className="icon-button document-switch" aria-label="查找页面" title="查找页面" onClick={onSearch}><SearchIcon /></button>
      <div className="topbar-actions">
        {saveState === "error" || saveState === "conflict"
          ? <button className={"save-state " + saveState} onClick={() => saveState === "conflict" ? setConflictOpen(true) : void flush()}>{saveLabel}<span> · 处理</span></button>
          : <span className={"save-state " + saveState} role="status">{saveLabel}</span>}
        <button className={"icon-button " + (note.userState?.favorite ? "is-favorite" : "")} aria-label="收藏" title="收藏" aria-pressed={Boolean(note.userState?.favorite)} onClick={() => void toggleFavorite()}><StarIcon /></button>
        <button className="topbar-text-button" aria-label="分享" title="分享" onClick={() => setShareOpen(true)}><ShareIcon />分享</button>
        {layout !== "focus" && <button className="icon-button narrow-document-tools" aria-label="文档工具" title="文档工具" onClick={onOpenTools}><PropertiesIcon /></button>}
        <div className="menu-wrap" ref={menuRef}>
          <button className="icon-button" aria-label="更多页面操作" aria-expanded={menuOpen} title="更多页面操作" onClick={() => setMenuOpen(!menuOpen)}><MoreIcon /></button>
          {menuOpen && <div className="page-menu document-menu">
            <div className="menu-label">正文布局</div>
            {DOCUMENT_LAYOUTS.map((mode) => <button key={mode.value} aria-pressed={layout === mode.value} onClick={() => { onLayout(mode.value); setMenuOpen(false); }}>{mode.label}{mode.value === layout && <span aria-hidden="true">✓</span>}</button>)}
            {leadingHeadingId && <button aria-pressed={revealHeading} onClick={() => {
              setHeadingSelected(false);
              setRevealHeading((shown) => !shown);
              setMenuOpen(false);
              menuRef.current?.querySelector<HTMLButtonElement>("button[aria-expanded]")?.focus({ preventScroll: true });
            }}>显示正文首标题{revealHeading && <span aria-hidden="true">✓</span>}</button>}
            <div className="menu-divider" />
            {editable && <button onClick={() => { setMenuOpen(false); onCreateChild(note); }}><PlusIcon />新建子页面</button>}
            <button onClick={() => {
              setMenuOpen(false);
              void navigator.clipboard.writeText(location.href).then(() => onFeedback("已复制页面链接"), () => onFeedback("无法复制页面链接", true));
            }}><LinkIcon />复制页面链接</button>
            <button onClick={() => { setMenuOpen(false); window.print(); }}><PageIcon />打印 / PDF</button>
            <button onClick={() => {
              setMenuOpen(false);
              const current = noteRef.current;
              const original = saveState === "saved" && !savedBlocks(current.contentBlocks, current.content) ? current.content : undefined;
              downloadMarkdown(title, original ?? editor.blocksToMarkdownLossy(editor.document));
            }}><PageIcon />导出 Markdown</button>
            {editable && <button onClick={() => {
              const editorStyle = note.layout?.editorStyle === "markdown-focus" ? "default" : "markdown-focus";
              queueSave({ layout: { ...note.layout, editorStyle } });
              setMenuOpen(false);
            }}><PageIcon />{note.layout?.editorStyle === "markdown-focus" ? "使用默认样式" : "Markdown 专注样式"}</button>}
            {editable && <button onClick={() => { setMenuOpen(false); setSaveTemplateOpen(true); }}><TemplateIcon />保存为模板</button>}
            {can(note, "Owner") && <button className="danger" onClick={() => { setMenuOpen(false); onTrash(note); }}><TrashIcon />移到回收站</button>}
          </div>}
        </div>
      </div>
    </header>
    <main className="document-scroll" ref={scrollRef} onKeyDown={(event) => {
      const target = event.target;
      if (!editable || event.defaultPrevented || !(target instanceof HTMLElement) || !target.matches('.bn-editor[contenteditable="true"]')) return;
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault();
        setBlockActions(editor.getTextCursorPosition().block.id);
      }
    }}>
      {note.cover && <div className="page-cover" style={{ backgroundImage: "url(" + note.cover + ")" }} />}
      <article className={"document" + (layout === "wide" ? " full-width" : "") + (note.layout?.editorStyle === "markdown-focus" ? " markdown-focus" : "")} data-layout={layout}>
        <h1 className="sr-only">{title || "无标题"}</h1>
        <header className="document-heading">
          {editable ? <button className="page-emoji" aria-label="更改页面图标" title="更改页面图标" onClick={() => setIconPickerOpen(true)}><NoteIcon icon={icon} /></button> : <span className="page-emoji"><NoteIcon icon={icon} /></span>}
          <textarea ref={titleRef} className="title-input" aria-label="页面标题" rows={1} value={title} placeholder="无标题" readOnly={!editable} onChange={(event) => {
            setTitle(event.target.value); queueSave({ title: event.target.value || "无标题" });
          }} />
        </header>
        <BlockNoteView editor={editor} editable={editable} theme={theme} onChange={contentChanged} onSelectionChange={() => {
          setHeadingSelected(Boolean(leadingHeadingId && editor.getTextCursorPosition().block.id === leadingHeadingId));
        }} filePanel={false} formattingToolbar={active} linkToolbar={active} slashMenu={active} sideMenu={active} tableHandles={active}>
          {active && <FilePanelController filePanel={PasteableFilePanel} />}
          {active && <TechnicalTableControls editor={editor} storageScope={storageScope} />}
        </BlockNoteView>
        {(attachments.length > 0 || uploads.length > 0) && <section className="page-end-metadata page-attachments">
          <h3>附件</h3><div className="attachment-strip">
            {attachments.map((item) => <button key={item.id} onClick={() => void api.downloadAttachment(note.id, item).catch((reason) => onFeedback(reason.message, true))}><PageIcon /><span>{item.filename || item.title || "附件"}</span>{Boolean(item.size) && <small>{Math.ceil(item.size! / 1024)} KB</small>}</button>)}
            {uploads.map((item) => <button className={item.state} key={item.id} disabled={item.state === "uploading"} onClick={() => setUploads((items) => items.filter((entry) => entry.id !== item.id))}><PageIcon /><span>{item.name}</span><small>{item.state === "uploading" ? "上传中" : "失败，点击移除"}</small></button>)}
          </div>
        </section>}
      </article>
    </main>
    {active && rightTarget && panel && createPortal(panel, rightTarget)}
    {active && blockActions && <WorkspaceDialog label="当前区块操作" className="block-action-dialog" onClose={() => setBlockActions(undefined)}>
      <h2>区块操作</h2>
      <button onClick={() => { editor.moveBlocksUp(blockActions); setBlockActions(undefined); }}>上移区块</button>
      <button onClick={() => { editor.moveBlocksDown(blockActions); setBlockActions(undefined); }}>下移区块</button>
      <button onClick={() => { editor.removeBlocks([blockActions]); setBlockActions(undefined); }}>删除区块</button>
      <button onClick={() => setBlockActions(undefined)}>关闭</button>
    </WorkspaceDialog>}
    {active && shareOpen && <WorkspaceDialog label="分享页面" onClose={() => setShareOpen(false)}><SharePanel note={note} onChange={onSharingChanged} onClose={() => setShareOpen(false)} /></WorkspaceDialog>}
    {active && saveTemplateOpen && <SaveNoteTemplateDialog noteId={note.id} title={title} beforeSave={beforeServerChange}
      onClose={() => { setSaveTemplateOpen(false); requestAnimationFrame(() => menuRef.current?.querySelector<HTMLButtonElement>("button[aria-expanded]")?.focus()); }}
      onSave={template => { onTemplateCreated(template); onFeedback("模板已保存"); }} />}
    {active && iconPickerOpen && <WorkspaceDialog label="页面图标库" className="icon-dialog" onClose={() => setIconPickerOpen(false)}>
      <div className="page-icon-picker">
        <header><strong>选择页面图标</strong><button className="icon-button" aria-label="关闭图标库" onClick={() => setIconPickerOpen(false)}><CloseIcon /></button></header>
        <div className="page-icon-grid">{PAGE_ICONS.map((item) => <button key={item} className={icon === item ? "selected" : ""} title={"使用 " + item} onClick={() => chooseIcon(item)}>{item}</button>)}</div>
        <form className="page-icon-custom" onSubmit={(event) => { event.preventDefault(); if (iconDraft.trim()) chooseIcon(iconDraft.trim()); }}><input aria-label="自定义图标" value={iconDraft} onChange={(event) => setIconDraft(event.target.value)} placeholder="输入自定义 Emoji" maxLength={12} /><button disabled={!iconDraft.trim()}>应用</button></form>
        <button className="remove-page-icon" onClick={() => chooseIcon("")}>移除图标</button>
      </div>
    </WorkspaceDialog>}
    {active && conflict && conflictOpen && <WorkspaceDialog label="页面已被其他人更新" onClose={() => !conflictBusy && setConflictOpen(false)}>
      <div className="conflict-dialog"><h2>页面已被其他人更新</h2><p>当前编辑已保留。请选择如何处理这个版本。</p><div className="conflict-actions">
        <button disabled={conflictBusy} onClick={() => void resolveConflict("reload")}>查看最新版本</button>
        <button disabled={conflictBusy} onClick={() => void resolveConflict("copy")}>保存我的内容为副本</button>
        <button disabled={conflictBusy} className="danger-button" onClick={() => void resolveConflict("overwrite")}>明确覆盖最新版本</button>
        <button disabled={conflictBusy} onClick={() => setConflictOpen(false)}>稍后处理</button>
      </div></div>
    </WorkspaceDialog>}
  </section>;
}

type Area = "home" | "all" | "favorites" | "recent" | "private" | "shared" | "templates" | "trash" | "about";
interface TreeAction {
  label: string;
  danger?: boolean;
  onSelect: () => void;
}

type TreePlacement = "before" | "inside" | "after";
type TreeItem = {
  id: Note["id"];
  parentId?: Note["parentId"];
  sort?: number;
};

function readLocal<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) || "null") ?? fallback; }
  catch { return fallback; }
}

function writeLocal<T>(key: string, value: T) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* The current workspace still works when browser storage is unavailable. */ }
}

function descendantsOf<T extends TreeItem>(id: T["id"], items: T[]) {
  const visited = new Set([String(id)]);
  const children = new Map<string, string[]>();
  for (const item of items) {
    const parentId = String(item.parentId ?? "");
    const siblings = children.get(parentId) || [];
    siblings.push(String(item.id));
    children.set(parentId, siblings);
  }
  const pending = [String(id)];
  while (pending.length) {
    for (const child of children.get(pending.pop()!) || []) {
      if (visited.has(child)) continue;
      visited.add(child);
      pending.push(child);
    }
  }
  return visited;
}

function sortSiblings<T extends TreeItem>(items: T[], order?: string[]) {
  const positions = new Map(order?.map((id, index) => [id, index]));
  return [...items].sort((a, b) => {
    const posA = positions.get(String(a.id)) ?? Number.MAX_SAFE_INTEGER;
    const posB = positions.get(String(b.id)) ?? Number.MAX_SAFE_INTEGER;
    return posA - posB || (a.sort || 0) - (b.sort || 0);
  });
}

function groupTreeItems<T extends TreeItem>(items: T[], getKey: (item: T) => string, orders: Record<string, string[]>) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = getKey(item);
    const siblings = groups.get(key);
    if (siblings) siblings.push(item);
    else groups.set(key, [item]);
  }
  for (const [key, siblings] of groups) groups.set(key, sortSiblings(siblings, orders[key]));
  return groups;
}

function placementAt(event: React.DragEvent<HTMLElement>): TreePlacement {
  const { height, top } = event.currentTarget.getBoundingClientRect();
  const position = (event.clientY - top) / height;
  return position < .24 ? "before" : position > .76 ? "after" : "inside";
}

function TreeActionsMenu({ label, open, onOpen, actions }: { label: string; open: boolean; onOpen: (value: boolean) => void; actions: TreeAction[] }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  useLayoutEffect(() => {
    if (!open) return;
    const regions = [trigger.current?.closest(".workspace-sidebar-scroll"), trigger.current?.closest(".pl-side-left")];
    const removeListeners = regions.flatMap(region => {
      if (!region) return [];
      const top = region.scrollTop;
      const left = region.scrollLeft;
      const dismiss = () => {
        if (region.scrollTop !== top || region.scrollLeft !== left) onOpen(false);
      };
      region.addEventListener("scroll", dismiss);
      return [() => region.removeEventListener("scroll", dismiss)];
    });
    return () => removeListeners.forEach(remove => remove());
  }, [open, onOpen]);

  return <div className="tree-menu-wrap"><Menu opened={open} onChange={onOpen} position="bottom-end"
    offset={5} withinPortal floatingStrategy="fixed" zIndex="var(--layer-menu)"
    middlewares={{ flip: true, shift: { padding: 8 } }} transitionProps={{ duration: 0 }}
    clickOutsideEvents={["mousedown", "touchstart"]} withInitialFocusPlaceholder={false}
    classNames={{ dropdown: "tree-context-menu" }}>
    <WorkspaceTooltip label="更多操作" position="right" disabled={open}>
      <Menu.Target>
        <button ref={trigger} type="button" className="tree-more" aria-label={"更多：" + label}><MoreIcon /></button>
      </Menu.Target>
    </WorkspaceTooltip>
    <Menu.Dropdown aria-labelledby={labelId} style={{ width: 158 }} onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
    }}>
      <span id={labelId} className="sr-only">{label}的操作</span>
      {actions.map((action) => <Menu.Item key={action.label} className={action.danger ? "danger" : undefined}
        onClick={action.onSelect}>{action.label}</Menu.Item>)}
    </Menu.Dropdown>
  </Menu></div>;
}

interface NoteTreeActions {
  select: (note: Note) => void;
  create: (note: Note) => void;
  rename: (note: Note) => void;
  trash: (note: Note) => void;
  move: (note: Note) => void;
  drop: (id: string, target: Note, placement: TreePlacement) => void;
  expanded: (note: Note, open: boolean) => void;
}

interface TreeOptions {
  orderedPages: Map<string, Note[]>;
  orderedBooks: Map<string, Notebook[]>;
  noteNeighbors: Map<string, { previous?: Note; next?: Note }>;
  selectedTreePath: Set<string>;
  notebookCounts: Map<string, number>;
  selected?: Note | null;
  activeBookId: Notebook["id"] | null;
  bookExpansion: Record<string, boolean>;
  noteActions: NoteTreeActions;
  selectBook: (book: Notebook) => void;
  expandBook: (book: Notebook, open: boolean) => void;
  addPage: (book: Notebook) => void;
  addBook: (book: Notebook) => void;
  renameBook: (book: Notebook) => void;
  trashBook: (book: Notebook) => void;
  dropOnBook: (type: "notebook" | "note", id: string, target: Notebook, placement: TreePlacement) => void;
}

function noteOrderKey(note: Pick<Note, "parentId" | "notebookId">) {
  return "notes:" + (note.parentId ? "page:" + note.parentId : "book:" + (note.notebookId ?? ""));
}

function bookOrderKey(parentId: Notebook["parentId"]) {
  return "books:" + (parentId ?? "");
}

function TreeNote({ note, tree, depth }: { note: Note; tree: TreeOptions; depth: number }) {
  const actions = tree.noteActions;
  const children = tree.orderedPages.get("notes:page:" + note.id) || [];
  const open = note.userState?.expanded ?? true;
  const editable = can(note, "Editor");
  const selected = String(tree.selected?.id) === String(note.id);
  const [menu, setMenu] = useState(false);
  const [placement, setPlacement] = useState<TreePlacement>();
  const menuActions = [
    { label: "重命名", onSelect: () => actions.rename(note) },
    { label: "新建子页面", onSelect: () => actions.create(note) },
    { label: "移动页面", onSelect: () => actions.move(note) },
    ...(can(note, "Owner") ? [{ label: "移到回收站", danger: true, onSelect: () => actions.trash(note) }] : []),
  ];
  const { previous, next } = tree.noteNeighbors.get(String(note.id)) || {};
  if (previous) menuActions.push({ label: "上移页面", onSelect: () => actions.drop(String(note.id), previous, "before") });
  if (next) menuActions.push({ label: "下移页面", onSelect: () => actions.drop(String(note.id), next, "after") });
  return <div className="tree-node">
    <div className={"tree-row" + (selected ? " selected" : "")} data-drop={placement} style={{ "--workspace-tree-depth": Math.min(depth, 10) } as React.CSSProperties}
      draggable={editable}
      onContextMenu={(event) => { if (editable) { event.preventDefault(); setMenu(true); } }}
      onKeyDown={(event) => { if (editable && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) { event.preventDefault(); setMenu(true); } }}
      onDragStart={(event) => { event.stopPropagation(); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("note-id", String(note.id)); }}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("note-id")) { event.preventDefault(); setPlacement(placementAt(event)); } }}
      onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setPlacement(undefined); }}
      onDrop={(event) => {
        event.preventDefault(); event.stopPropagation(); setPlacement(undefined);
        const id = event.dataTransfer.getData("note-id");
        if (id && id !== String(note.id)) actions.drop(id, note, placementAt(event));
      }}>
      <button className={"tree-chevron" + (children.length ? "" : " invisible") + (open ? " open" : "")} aria-label={(open ? "折叠 " : "展开 ") + note.title}
        aria-expanded={children.length ? open : undefined} disabled={!children.length} onClick={() => actions.expanded(note, !open)}><ChevronIcon /></button>
      <WorkspaceTooltip label={note.title || "无标题"} position="right" disabled={menu}>
        <button className="tree-page" aria-current={selected ? "page" : undefined} onClick={() => actions.select(note)}><NoteIcon icon={note.icon} /><span>{note.title || "无标题"}</span></button>
      </WorkspaceTooltip>
      {editable && <>
        <WorkspaceTooltip label="新建子页面" position="right">
          <button className="tree-add" aria-label={"新建子页面：" + note.title} onClick={() => actions.create(note)}><PlusIcon /></button>
        </WorkspaceTooltip>
        <TreeActionsMenu label={note.title || "无标题"} open={menu} onOpen={setMenu} actions={menuActions} />
      </>}
    </div>
    {open && children.length > 0 && <TreePageBatch notes={children} tree={tree} depth={depth + 1} />}
  </div>;
}

const treePageBatchSize = 80;

function TreePageBatch({ notes, tree, depth }: { notes: Note[]; tree: TreeOptions; depth: number }) {
  const [limit, setLimit] = useState(treePageBatchSize);
  const visible = notes.filter((note, index) => index < limit || tree.selectedTreePath.has(String(note.id)));
  return <>
    {visible.map(note => <TreeNote key={note.id} note={note} tree={tree} depth={depth} />)}
    {visible.length < notes.length && <button type="button" className="tree-load-more"
      style={{ "--workspace-tree-depth": Math.min(depth, 10) } as React.CSSProperties}
      onClick={() => setLimit(value => value + treePageBatchSize)}>
      显示更多笔记 <span>{notes.length - visible.length} 篇</span>
    </button>}
  </>;
}

function NotebookGroup({ book, tree, depth = 0 }: { book: Notebook; tree: TreeOptions; depth?: number }) {
  const children = tree.orderedBooks.get(bookOrderKey(book.id)) || [];
  const pages = tree.orderedPages.get("notes:book:" + book.id) || [];
  const count = tree.notebookCounts.get(String(book.id)) || 0;
  const open = tree.bookExpansion[String(book.id)] ?? true;
  const editable = rank(book.access) >= rank("Editor");
  const selected = !tree.selected && String(tree.activeBookId) === String(book.id);
  const [menu, setMenu] = useState(false);
  const [placement, setPlacement] = useState<TreePlacement>();
  const actions = [
    { label: "重命名", onSelect: () => tree.renameBook(book) },
    { label: "新建页面", onSelect: () => tree.addPage(book) },
    { label: "新建子笔记本组", onSelect: () => tree.addBook(book) },
    ...(rank(book.access) >= rank("Owner") ? [{ label: "移到回收站", danger: true, onSelect: () => tree.trashBook(book) }] : []),
  ];
  return <div className="notebook-node">
    <div className={"notebook-row" + (selected ? " selected" : "")} data-drop={placement} style={{ "--workspace-tree-depth": Math.min(depth, 10) } as React.CSSProperties}
      draggable={editable}
      onContextMenu={(event) => { if (editable) { event.preventDefault(); setMenu(true); } }}
      onKeyDown={(event) => { if (editable && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) { event.preventDefault(); setMenu(true); } }}
      onDragStart={(event) => { event.stopPropagation(); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("notebook-id", String(book.id)); }}
      onDragOver={(event) => {
        const types = event.dataTransfer.types;
        if (types.includes("notebook-id") || types.includes("note-id")) {
          event.preventDefault(); setPlacement(types.includes("note-id") ? "inside" : placementAt(event));
        }
      }}
      onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setPlacement(undefined); }}
      onDrop={(event) => {
        event.preventDefault(); event.stopPropagation(); setPlacement(undefined);
        const notebookId = event.dataTransfer.getData("notebook-id");
        const noteId = event.dataTransfer.getData("note-id");
        if (notebookId && notebookId !== String(book.id)) tree.dropOnBook("notebook", notebookId, book, placementAt(event));
        else if (noteId) tree.dropOnBook("note", noteId, book, "inside");
      }}>
      <button className={"tree-chevron" + (open ? " open" : "")} aria-label={(open ? "折叠 " : "展开 ") + book.title} aria-expanded={open} onClick={() => tree.expandBook(book, !open)}><ChevronIcon /></button>
      <WorkspaceTooltip label={book.title} position="right" disabled={menu}>
        <button className="notebook-title" aria-current={selected ? "page" : undefined} onClick={() => tree.selectBook(book)}>
          <NoteIcon icon={book.icon} notebook /><strong>{book.title}</strong><small title={count + " 篇可访问的笔记"}>{count}</small>
        </button>
      </WorkspaceTooltip>
      {editable && <>
        <WorkspaceTooltip label="在此组新建页面" position="right">
          <button className="tree-add" aria-label={"新建页面：" + book.title} onClick={() => tree.addPage(book)}><PlusIcon /></button>
        </WorkspaceTooltip>
        <TreeActionsMenu label={book.title} open={menu} onOpen={setMenu} actions={actions} />
      </>}
    </div>
    {open && <>
      {children.map((child) => <NotebookGroup key={child.id} book={child} tree={tree} depth={depth + 1} />)}
      {pages.length > 0 && <TreePageBatch notes={pages} tree={tree} depth={depth + 1} />}
    </>}
  </div>;
}

function loadTabs(key: string, notes: Note[]) {
  const stored = readLocal<unknown>(key, []);
  const authorized = new Set(notes.map((note) => String(note.id)));
  const used = new Set<string>();
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((item): Array<{ id: string; pinned: boolean }> => {
    if (!item || typeof item.id !== "string" || !authorized.has(item.id) || used.has(item.id)) return [];
    used.add(item.id);
    return [{ id: item.id, pinned: item.pinned === true }];
  });
}

function hashNoteId() {
  const prefix = "#note-";
  if (!location.hash.startsWith(prefix)) return null;
  try { return decodeURIComponent(location.hash.slice(prefix.length)) || null; }
  catch { return null; }
}

function updateNoteHash(id: string | null, replace = false) {
  const hash = id ? "#note-" + encodeURIComponent(id) : "";
  if (hash !== location.hash) history[replace ? "replaceState" : "pushState"](null, "", location.pathname + location.search + hash);
}

function insertionRank<T extends TreeItem>(order: T[], at: number) {
  const before = order[at - 1];
  const after = order[at];
  const previous = before ? (before.sort || 0) : -2147483649;
  const next = after ? (after.sort || 0) : 2147483648;
  if (next - previous <= 1) return null;
  if (!before) return after ? next - 1 : 0;
  if (!after) return previous + 1;
  return Math.floor((previous + next) / 2);
}

function Workspace({ user, onLogout }: { user: SessionUser; onLogout: () => void }) {
  const [preferences, setPreferences] = useWorkspacePreferences(user.id);
  const narrow = useWorkspaceNarrow();
  const storageKey = "notes.workspace.ui.v1." + user.id;
  const tabsKey = storageKey + ".tabs";
  const [data, setData] = useState<WorkspaceData>({ notes: [], notebooks: [], views: [], templates: [] });
  const [dashboard, setDashboard] = useState<DashboardData>({ reminders: [], activities: [], recentUploads: [] });
  const [tabs, setTabs] = useState<Array<{ id: string; pinned: boolean }>>([]);
  const [openNotes, setOpenNotes] = useState<Record<string, Note>>({});
  const [sessionVersions, setSessionVersions] = useState<Record<string, number>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<Record<string, SaveStatus>>({});
  const sessions = useRef(new Map<string, NoteSession>());
  const lockedIds = useRef(new Set<string>());
  const [lockedNotes, setLockedNotes] = useState<ReadonlySet<string>>(() => new Set());
  const [signingOut, setSigningOut] = useState(false);
  const personalTreeKey = storageKey + ".tree";
  const [bookExpansion, setBookExpansion] = useState(() => readLocal<Record<string, boolean>>(personalTreeKey + ".expanded", {}));
  const [orders, setOrders] = useState(() => readLocal<Record<string, string[]>>(personalTreeKey + ".orders", {}));
  const [area, setArea] = useState<Area>(() => location.hash === "#templates" ? "templates" : "home");
  const [activeBookId, setActiveBookId] = useState<Notebook["id"] | null>(null);
  const [libraryViews, setLibraryViews] = useState<Record<string, LibraryViewState>>({});
  const [leftDrawer, setLeftDrawer] = useState(false);
  const [rightDrawer, setRightDrawer] = useState(false);
  const [rightTarget, setRightTarget] = useState<HTMLDivElement | null>(null);
  const [palette, setPalette] = useState(false);
  const [accountMenu, setAccountMenu] = useState(false);
  const [moveNote, setMoveNote] = useState<Note>();
  const [moveDestination, setMoveDestination] = useState("");
  const [tagNote, setTagNote] = useState<Note>();
  const [newTag, setNewTag] = useState("");
  const [savingTag, setSavingTag] = useState(false);
  const [trash, setTrash] = useState<Note[]>([]);
  const [notebookTrash, setNotebookTrash] = useState<Notebook[]>([]);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const markdownInput = useRef<HTMLInputElement>(null);
  const navSequence = useRef(0);
  const pendingNavigation = useRef<string | null>(null);
  const bootstrapSequence = useRef(0);
  const initialLoad = useRef(false);
  const openNotesRef = useRef(openNotes);
  openNotesRef.current = openNotes;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const selected = activeId ? openNotes[activeId] || null : null;
  const selectedLayout = preferences.layout || (selected?.layout?.fullWidth ? "wide" : "standard");
  const focused = Boolean(selected && selectedLayout === "focus");
  const activeTool = preferences.rightTool ?? "toc";
  const panelTool = selected && !focused && (narrow ? rightDrawer : preferences.rightOpen) ? activeTool : null;
  const isAdmin = user.roles?.some((role) => role.name === "root" || role.name === "admin");

  useMenuDismiss(accountMenuRef, accountMenu, () => setAccountMenu(false));
  useEffect(() => writeLocal(personalTreeKey + ".expanded", bookExpansion), [personalTreeKey, bookExpansion]);
  useEffect(() => writeLocal(personalTreeKey + ".orders", orders), [personalTreeKey, orders]);
  useEffect(() => { if (ready) writeLocal(tabsKey, tabs); }, [ready, tabsKey, tabs]);
  useEffect(() => {
    document.documentElement.dataset.theme = preferences.theme;
    document.documentElement.style.colorScheme = preferences.theme;
  }, [preferences.theme]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || (!event.metaKey && !event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      setPalette(true);
    };
    window.addEventListener("keydown", handler);
    const preventLoss = (event: BeforeUnloadEvent) => {
      if (![...sessions.current.values()].some((session) => session.hasWork())) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventLoss);
    return () => {
      window.removeEventListener("keydown", handler);
      window.removeEventListener("beforeunload", preventLoss);
    };
  }, []);

  const registerSession = useCallback((id: string, session: NoteSession | null) => {
    if (session) sessions.current.set(id, session);
    else sessions.current.delete(id);
  }, []);
  const reportStatus = useCallback((id: string, status: SaveStatus) => {
    setStatuses((current) => current[id] === status ? current : { ...current, [id]: status });
  }, []);
  const feedback = useCallback((message: string, failed = false) => {
    if (failed) setError(message);
    else setNotice(message);
  }, []);
  const noteSaved = useCallback((saved: Note) => {
    const id = String(saved.id);
    setData((current) => ({
      ...current,
      notes: current.notes.map((item) => String(item.id) === id && saved.revision >= item.revision ? summaryForNote(saved, item) : item),
    }));
    setOpenNotes((current) => current[id] && saved.revision >= current[id].revision ? { ...current, [id]: { ...current[id], ...saved } } : current);
  }, []);

  const loadDashboard = useCallback(async () => {
    try { setDashboard(await api.dashboard()); }
    catch (reason) { feedback(reason instanceof Error ? reason.message : "无法加载工作台", true); }
  }, [feedback]);

  async function setFavorite(note: Note, favorite: boolean) {
    const id = String(note.id);
    try {
      const state = await api.setNoteState(note.id, { favorite });
      const update = (item: Note) => ({ ...item, userState: { ...item.userState, favorite: state.favorite ?? favorite } });
      setData(current => ({ ...current, notes: current.notes.map(item => String(item.id) === id ? update(item) : item) }));
      setOpenNotes(current => current[id] ? { ...current, [id]: update(current[id]) } : current);
      return true;
    } catch (reason) {
      feedback(reason instanceof Error ? reason.message : "收藏状态更新失败", true);
      return false;
    }
  }

  const selectNote = useCallback(async (note: Pick<Note, "id">, replace = false) => {
    const id = String(note.id);
    const request = ++navSequence.current;
    pendingNavigation.current = id;
    setOpening(id);
    setLeftDrawer(false);
    setRightDrawer(false);
    setPalette(false);
    try {
      const fresh = await api.getNote(note.id);
      if (request !== navSequence.current) return;
      if (String(fresh.id) !== id || fresh.deletedAt) throw new ApiError("此页面已不可访问", 404);
      const cached = openNotesRef.current[id];
      const session = sessions.current.get(id);
      const freshRevision = cached && !session?.hasWork() && fresh.revision > (session?.revision() ?? cached.revision);
      const detail = cached && !freshRevision ? { ...cached, access: fresh.access, userState: fresh.userState, notebookId: fresh.notebookId, parentId: fresh.parentId, sort: fresh.sort } : fresh;
      if (freshRevision) setSessionVersions((current) => ({ ...current, [id]: (current[id] || 0) + 1 }));
      setOpenNotes((current) => ({ ...current, [id]: detail }));
      setData((current) => ({ ...current, notes: current.notes.map((item) => {
        if (String(item.id) !== id) return item;
        if (!cached || freshRevision) return summaryForNote(fresh, item);
        return { ...item, access: fresh.access, userState: fresh.userState };
      }) }));
      setTabs((current) => current.some((tab) => tab.id === id) ? current : [...current, { id, pinned: false }]);
      setActiveId(id);
      updateNoteHash(id, replace);
      void api.visitNote(id).then((state) => {
        setData((current) => ({ ...current, notes: current.notes.map((item) => {
          if (String(item.id) !== id || !state?.lastVisitedAt || String(item.userState?.lastVisitedAt || "") > state.lastVisitedAt) return item;
          return { ...item, userState: { ...item.userState, lastVisitedAt: state.lastVisitedAt } };
        }) }));
      }).catch(() => undefined);
    } catch (reason) {
      if (request !== navSequence.current) return;
      if (reason instanceof ApiError && [403, 404].includes(reason.status)) {
        api.releaseNoteFiles(id);
        setTabs((current) => current.filter((tab) => tab.id !== id));
        setData((current) => ({ ...current, notes: current.notes.filter((item) => String(item.id) !== id) }));
        setOpenNotes((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)));
        setActiveId((current) => current === id ? null : current);
        if (hashNoteId() === id) updateNoteHash(null, true);
      }
      feedback(reason instanceof Error ? reason.message : "页面加载失败", true);
    } finally {
      if (request === navSequence.current) {
        pendingNavigation.current = null;
        setOpening(null);
      }
    }
  }, [feedback]);

  const load = useCallback(async () => {
    const request = ++bootstrapSequence.current;
    setLoading(true);
    setError("");
    try {
      const [next, nextDashboard] = await Promise.all([api.bootstrap(), api.dashboard()]);
      if (request !== bootstrapSequence.current) return;
      setData(next);
      setDashboard(nextDashboard);
      if (!initialLoad.current) {
        initialLoad.current = true;
        const restored = loadTabs(tabsKey, next.notes);
        setTabs(restored);
        const linkedId = hashNoteId();
        const summary = linkedId ? next.notes.find((note) => String(note.id) === linkedId) : undefined;
        if (summary) void selectNote(summary, true);
        else if (linkedId) {
          updateNoteHash(null, true);
          feedback("此页面不存在或当前账号无权访问", true);
        }
      }
      setReady(true);
    } catch (reason) {
      if (request === bootstrapSequence.current) feedback(reason instanceof Error ? reason.message : "无法加载工作区", true);
    } finally {
      if (request === bootstrapSequence.current) setLoading(false);
    }
  }, [feedback, selectNote, tabsKey]);
  useEffect(() => { void load(); }, [load]);

  const clearSelection = useCallback((replace = false) => {
    navSequence.current += 1;
    pendingNavigation.current = null;
    setActiveId(null);
    setOpening(null);
    setLeftDrawer(false);
    setRightDrawer(false);
    updateNoteHash(null, replace);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const onHistory = () => {
      const next = hashNoteId();
      if (next === activeId || next === opening) return;
      if (!next) clearSelection(true);
      else {
        const entry = data.notes.find((item) => String(item.id) === next);
        if (entry) void selectNote(entry, true);
        else { clearSelection(true); feedback("此页面不存在或当前账号无权访问", true); }
      }
    };
    window.addEventListener("popstate", onHistory);
    window.addEventListener("hashchange", onHistory);
    return () => {
      window.removeEventListener("popstate", onHistory);
      window.removeEventListener("hashchange", onHistory);
    };
  }, [ready, activeId, opening, data.notes, selectNote, clearSelection, feedback]);

  async function prepareNotes(ids: Iterable<string>) {
    const targeted = [...ids];
    const waiting = targeted.map((id) => sessions.current.get(id)).filter((session): session is NoteSession => Boolean(session?.hasWork()));
    if (!waiting.length) return true;
    const results = await Promise.all(waiting.map((session) => session.flush()));
    if (results.every(Boolean) && targeted.every((id) => !sessions.current.get(id)?.hasWork())) return true;
    feedback("请先处理未保存的编辑或等待附件上传完成", true);
    return false;
  }

  async function withLockedNotes(ids: Iterable<string>, action: () => Promise<void>) {
    const targeted = [...ids];
    if (targeted.some((id) => lockedIds.current.has(id))) return false;
    targeted.forEach((id) => lockedIds.current.add(id));
    setLockedNotes(new Set(lockedIds.current));
    try {
      if (!await prepareNotes(targeted)) return false;
      await action();
      return true;
    } finally {
      targeted.forEach((id) => lockedIds.current.delete(id));
      setLockedNotes(new Set(lockedIds.current));
    }
  }

  function removeTabs(ids: Set<string>) {
    for (const id of ids) api.releaseNoteFiles(id);
    if (pendingNavigation.current && ids.has(pendingNavigation.current)) {
      navSequence.current += 1;
      pendingNavigation.current = null;
      setOpening(null);
    }
    setTabs((current) => current.filter((tab) => !ids.has(tab.id)));
    setOpenNotes((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !ids.has(id))));
    setStatuses((current) => Object.fromEntries(Object.entries(current).filter(([id]) => !ids.has(id))));
  }

  async function closeTabs(ids: Set<string>, nextId?: string) {
    if (!await prepareNotes(ids)) return;
    removeTabs(ids);
    const current = activeIdRef.current;
    if (current && !ids.has(current)) return;
    if (pendingNavigation.current) {
      setActiveId(null);
      return;
    }
    if (!current && !nextId) return;
    const adjacent = nextId || tabs.find((item) => !ids.has(item.id))?.id;
    if (adjacent) void selectNote({ id: adjacent }, true);
    else clearSelection(true);
  }

  function noteTrashed(ids: Array<Note["id"]>) {
    const removed = new Set(ids.map(String));
    setData((current) => ({ ...current, notes: current.notes.filter((item) => !removed.has(String(item.id))) }));
    removeTabs(removed);
    if (activeIdRef.current && removed.has(activeIdRef.current)) clearSelection(true);
  }

  async function createNote(parent?: Note, book?: Notebook, defaults: Partial<Note> = {}) {
    try {
      const defaultNotebook = data.notebooks.find((item) => item.isDefault) || data.notebooks.find((item) => item.access === "Owner");
      const notebookId = parent?.notebookId || book?.id || selected?.notebookId || activeBookId || defaultNotebook?.id;
      const created = await api.createNote({ ...defaults, parentId: parent?.id || null, notebookId });
      setData((current) => ({ ...current, notes: [summaryForNote(created), ...current.notes] }));
      void loadDashboard();
      await selectNote(created);
    } catch (reason) { feedback(reason instanceof Error ? reason.message : "创建失败", true); }
  }

  function createTodo() {
    void createNote(undefined, undefined, { title: "新建待办", icon: "✅", status: "Draft", tags: ["待办"], startDate: localCalendarDate() });
  }

  async function importMarkdown(file: File) {
    if (!/\.(?:md|markdown)$/i.test(file.name)) { feedback("请选择 Markdown 文件", true); return; }
    try {
      const content = await file.text();
      await createNote(undefined, undefined, { title: file.name.replace(/\.(?:md|markdown)$/i, ""), type: "Markdown", content, contentBlocks: null });
    } catch { feedback("读取 Markdown 文件失败", true); }
  }

  function createTaggedPage() {
    const tag = prompt("标签名称");
    if (tag?.trim()) void createNote(undefined, undefined, { title: tag.trim() + "笔记", icon: "🏷️", tags: [tag.trim()] });
  }

  function chooseBook(book: Notebook) {
    clearSelection();
    setArea("all");
    setActiveBookId(book.id);
  }

  async function createNotebook(parent?: Notebook) {
    const title = prompt(parent ? "在“" + parent.title + "”中新建笔记本组" : "新建笔记本组名称");
    if (!title?.trim()) return;
    try {
      const created = await api.createNotebook(title.trim(), parent?.id || null);
      setData((current) => ({ ...current, notebooks: [...current.notebooks, created] }));
      chooseBook(created);
    } catch (reason) { feedback(reason instanceof Error ? reason.message : "创建笔记本组失败", true); }
  }

  async function renameNote(note: Note) {
    const title = prompt("重命名页面", note.title || "无标题")?.trim();
    if (!title || title === note.title) return;
    const session = sessions.current.get(String(note.id));
    if (session) {
      session.enqueue({ title });
      await session.flush();
      return;
    }
    try { noteSaved((await api.saveNote(note.id, note.revision, { title })).note); }
    catch (reason) { feedback(reason instanceof Error ? reason.message : "重命名页面失败", true); }
  }

  async function trashNoteTree(note: Note) {
    const ids = descendantsOf(note.id, data.notes);
    const suffix = ids.size > 1 ? "及其 " + (ids.size - 1) + " 个子页面" : "";
    if (!confirm("把“" + (note.title || "无标题") + "”" + suffix + "移到回收站？可从回收站恢复。")) return;
    try {
      await withLockedNotes(ids, async () => {
        const removed = await api.trashNote(note.id);
        noteTrashed(removed.trashedIds || [note.id]);
        feedback("页面已移到回收站");
      });
    } catch (reason) { feedback(reason instanceof Error ? reason.message : "删除页面失败", true); }
  }

  async function renameNotebook(book: Notebook) {
    const title = prompt("重命名笔记本组", book.title)?.trim();
    if (!title || title === book.title) return;
    try {
      const saved = await api.updateNotebook(book.id, { title });
      setData((current) => ({ ...current, notebooks: current.notebooks.map((item) => String(item.id) === String(saved.id) ? { ...item, ...saved } : item) }));
    } catch (reason) { feedback(reason instanceof Error ? reason.message : "重命名笔记本组失败", true); }
  }

  async function trashNotebookGroup(book: Notebook) {
    const bookIds = descendantsOf(book.id, data.notebooks);
    const pages = data.notes.filter((item) => item.notebookId && bookIds.has(String(item.notebookId)));
    const groups = bookIds.size > 1 ? (bookIds.size - 1) + " 个子笔记本组和 " : "";
    if (!confirm("把笔记本组“" + book.title + "”移到回收站？\n将同时移入 " + groups + pages.length + " 个页面，之后可以整组恢复。")) return;
    const noteIds = new Set(pages.flatMap((page) => [...descendantsOf(page.id, data.notes)]));
    try {
      await withLockedNotes(noteIds, async () => {
      const result = await api.trashNotebook(book.id);
      const removedBooks = new Set(result.notebookIds.map(String));
      setData((current) => {
        let notebooks = current.notebooks.filter((item) => !removedBooks.has(String(item.id)));
        const replacement = result.defaultNotebook;
        if (replacement) {
          notebooks = notebooks.map((item) => String(item.ownerId) === String(replacement.ownerId) ? { ...item, isDefault: String(item.id) === String(replacement.id) } : item);
          if (!notebooks.some((item) => String(item.id) === String(replacement.id))) notebooks.push(replacement);
        }
        return { ...current, notebooks };
      });
      noteTrashed(result.noteIds);
      if (activeBookId && removedBooks.has(String(activeBookId))) setActiveBookId(null);
      feedback("笔记本组已移到回收站");
      });
    } catch (reason) { feedback(reason instanceof Error ? reason.message : "删除笔记本组失败", true); }
  }

  async function uploadFromWorkbench(files: FileList | null) {
    if (!files?.length) return;
    try {
      const notebookId = data.notebooks.find((book) => book.access === "Owner")?.id;
      const created = await api.createNote({ title: files.length === 1 ? files[0].name : "上传文件 " + new Date().toLocaleDateString("zh-CN"), notebookId });
      for (const file of Array.from(files)) await api.uploadAttachment(created.id, file);
      const complete = await api.getNote(created.id);
      setData((current) => ({ ...current, notes: [summaryForNote(complete), ...current.notes] }));
      void loadDashboard();
      await selectNote(complete);
    } catch (reason) { feedback(reason instanceof Error ? reason.message : "上传失败", true); }
  }

  async function saveView(view: Omit<SavedView, "id">) {
    try {
      const saved = await api.saveView(view);
      setData((current) => ({ ...current, views: [...current.views.filter((item) => String(item.id) !== String(saved.id)), saved] }));
    } catch (reason) { throw reason instanceof Error ? reason : new Error("保存视图失败"); }
  }

  async function deleteView(id: SavedView["id"]) {
    try {
      await api.deleteView(id);
      setData((current) => ({ ...current, views: current.views.filter((item) => String(item.id) !== String(id)) }));
    } catch (reason) { feedback(reason instanceof Error ? reason.message : "删除视图失败", true); }
  }

  function templateSaved(template: WorkspaceData["templates"][number]) {
    setData(current => ({ ...current, templates: [template, ...current.templates.filter(item => String(item.id) !== String(template.id))] }));
  }

  async function updateStatus(note: Note, status: NoteStatus) {
    if (!can(note, "Editor")) return;
    const session = sessions.current.get(String(note.id));
    if (session) {
      session.enqueue({ status });
      await session.flush();
      return;
    }
    try { noteSaved((await api.saveNote(note.id, note.revision, { status })).note); }
    catch (reason) { feedback(reason instanceof Error ? reason.message : "更新状态失败", true); }
  }

  function openMove(note: Note) {
    if (!can(note, "Editor")) return;
    setMoveDestination("");
    setMoveNote(note);
  }

  async function saveLibraryChange(note: Note, buildPatch: (current: Note) => Partial<Note> | undefined, message: string) {
    if (!can(note, "Editor")) return false;
    const id = String(note.id);
    try {
      return await withLockedNotes([id], async () => {
        const current = sessions.current.get(id)?.confirmedNote() || note;
        if (!can(current, "Editor")) throw new Error("没有编辑此页面的权限");
        const patch = buildPatch(current);
        if (!patch) return;
        const result = await api.saveNote(current.id, current.revision, patch);
        noteSaved({ ...current, ...patch, ...result.note, revision: result.revision });
        feedback(message);
      });
    } catch (reason) {
      feedback(reason instanceof Error ? reason.message : "保存页面管理操作失败", true);
      return false;
    }
  }

  function libraryAction(note: Note, action: LibraryAction) {
    if (!can(note, "Editor")) return;
    if (action === "move") {
      openMove(note);
    } else if (action === "tag") {
      setNewTag("");
      setTagNote(note);
    } else {
      void saveLibraryChange(note, (current) => current.status === "Archived" ? undefined : { status: "Archived" }, "已归档页面");
    }
  }

  async function submitNewTag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const tag = newTag.trim();
    if (!tagNote || !tag || savingTag) return;
    setSavingTag(true);
    try {
      const success = await saveLibraryChange(tagNote, (current) => {
        const tags = current.tags || [];
        return tags.includes(tag) ? undefined : { tags: [...tags, tag] };
      }, "已添加标签");
      if (success) setTagNote(undefined);
    } finally {
      setSavingTag(false);
    }
  }

  function shellAction(action: Promise<unknown>, fallback: string) {
    void action.catch((reason) => feedback(reason instanceof Error ? reason.message : fallback, true));
  }

  async function chooseArea(next: Area) {
    clearSelection();
    setArea(next);
    setActiveBookId(null);
    if (next === "trash") {
      try {
        const [notes, notebooks] = await Promise.all([api.listTrash(), api.listNotebookTrash()]);
        setTrash(notes);
        setNotebookTrash(notebooks);
      } catch (reason) { feedback(reason instanceof Error ? reason.message : "加载回收站失败", true); }
    }
  }

  function setExpanded(note: Note, expanded: boolean) {
    const update = (value: boolean | undefined) => noteSaved({ ...note, userState: { ...note.userState, expanded: value } });
    update(expanded);
    void api.setNoteState(note.id, { expanded }).catch((reason) => {
      update(note.userState?.expanded);
      feedback(reason instanceof Error ? reason.message : "目录状态未保存", true);
    });
  }

  function recordOrder<T extends TreeItem>(key: string, items: T[], item: T, at: number) {
    const order = items.map((entry) => String(entry.id));
    order.splice(at, 0, String(item.id));
    setOrders((current) => ({ ...current, [key]: order }));
  }

  async function movePageTo(moving: Note, target: Note | Notebook, asParent: boolean, position?: { items: Note[]; at: number }) {
    if (!can(moving, "Editor")) return;
    const parent = asParent ? target as Note : null;
    const notebookId = parent ? parent.notebookId : target.id;
    const book = data.notebooks.find((item) => String(item.id) === String(notebookId));
    if (!notebookId || (parent ? !can(parent, "Editor") : rank(book?.access) < rank("Editor"))) return;
    const branch = descendantsOf(moving.id, data.notes);
    if (parent && branch.has(String(parent.id))) { feedback("不能把页面移动到自己的子页面", true); return; }
    const key = noteOrderKey({ notebookId, parentId: parent?.id });
    const changedParent = noteOrderKey(moving) !== key;
    if (!changedParent && !position) return;
    if (changedParent && String(moving.notebookId) !== String(notebookId)) {
      const details = branch.size > 1 ? "\n原有子页面的笔记本归属维持现状。" : "";
      if (!confirm("将“" + moving.title + "”移到“" + target.title + "”？页面继承的访问权限可能改变。" + details)) return;
    }
    if (!await prepareNotes(branch)) return;
    const rankValue = position ? insertionRank(position.items, position.at) : 0;
    try {
      if (changedParent || rankValue !== null) noteSaved(await api.moveNote(moving.id, parent?.id ?? null, notebookId, rankValue ?? 0));
      if (position && (rankValue === null || orders[key])) recordOrder(key, position.items, moving, position.at);
      feedback(rankValue === null ? "已更新本机显示顺序" : "页面已移动");
    } catch (reason) { feedback(reason instanceof Error ? reason.message : "移动页面失败", true); }
  }

  function dropOnNote(id: string, target: Note, placement: TreePlacement) {
    const moving = data.notes.find((item) => String(item.id) === id);
    if (!moving) return;
    if (placement === "inside") { void movePageTo(moving, target, true); return; }
    const key = noteOrderKey(target);
    const parent = data.notes.find((item) => String(item.id) === String(target.parentId));
    const destination = parent || data.notebooks.find((item) => String(item.id) === String(target.notebookId));
    if (!destination) return;
    const items = sortSiblings(data.notes.filter((item) => noteOrderKey(item) === key && String(item.id) !== id), orders[key]);
    const at = items.findIndex((item) => String(item.id) === String(target.id)) + (placement === "after" ? 1 : 0);
    if (at >= 0) void movePageTo(moving, destination, Boolean(parent), { items, at });
  }

  async function dropOnBook(type: "notebook" | "note", id: string, target: Notebook, placement: TreePlacement) {
    if (type === "note") {
      const moving = data.notes.find((item) => String(item.id) === id);
      if (moving) await movePageTo(moving, target, false);
      return;
    }
    const moving = data.notebooks.find((item) => String(item.id) === id);
    if (!moving || rank(moving.access) < rank("Editor")) return;
    const parentId = placement === "inside" ? target.id : target.parentId ?? null;
    const parent = data.notebooks.find((item) => String(item.id) === String(parentId));
    if (parentId && (!parent || rank(parent.access) < rank("Editor"))) return;
    if (parentId && descendantsOf(moving.id, data.notebooks).has(String(parentId))) { feedback("不能把笔记本组移到自己的子组", true); return; }
    const key = bookOrderKey(parentId);
    const moved = key !== bookOrderKey(moving.parentId);
    if (moved && !confirm("将“" + moving.title + "”移到“" + (parent?.title || "知识库根目录") + "”？继承的访问权限可能改变。")) return;
    const items = sortSiblings(data.notebooks.filter((item) => bookOrderKey(item.parentId) === key && String(item.id) !== id), orders[key]);
    const at = placement === "inside" ? items.length : items.findIndex((item) => String(item.id) === String(target.id)) + (placement === "after" ? 1 : 0);
    const rankValue = insertionRank(items, at);
    try {
      if (moved || rankValue !== null) {
        const saved = await api.moveNotebook(moving.id, parentId, rankValue ?? 0);
        setData((current) => ({ ...current, notebooks: current.notebooks.map((item) => String(item.id) === id ? { ...item, ...saved } : item) }));
      }
      if (rankValue === null || orders[key]) recordOrder(key, items, moving, at);
      feedback(rankValue === null ? "已更新本机显示顺序" : "笔记本组已移动");
    } catch (reason) { feedback(reason instanceof Error ? reason.message : "移动笔记本组失败", true); }
  }

  function toggleLeft() {
    if (narrow) {
      setRightDrawer(false);
      setLeftDrawer(!leftDrawer);
    } else setPreferences((current) => ({ ...current, leftOpen: !current.leftOpen }));
  }

  function openTools() {
    setLeftDrawer(false);
    setRightDrawer(!rightDrawer);
  }

  function selectTool(tool: DocumentTool) {
    if (narrow) {
      if (activeTool === tool && rightDrawer) setRightDrawer(false);
      else setPreferences((current) => ({ ...current, rightTool: tool }));
    } else setPreferences((current) => ({ ...current, rightTool: tool, rightOpen: current.rightTool !== tool || !current.rightOpen }));
  }

  function closeTool() {
    if (narrow) setRightDrawer(false);
    else setPreferences((current) => ({ ...current, rightOpen: false }));
  }

  async function signOut() {
    setAccountMenu(false);
    setSigningOut(true);
    try {
      await withLockedNotes(sessions.current.keys(), async () => {
        try { await api.signOut(); }
        finally { onLogout(); }
      });
    } finally { setSigningOut(false); }
  }

  const libraryScope = area + ":" + (activeBookId ?? "");
  const libraryState = libraryViews[libraryScope] ?? DEFAULT_LIBRARY_VIEW;
  const changeLibraryState = (next: LibraryViewState) => setLibraryViews(current => ({ ...current, [libraryScope]: next }));
  const scopedBookIds = useMemo(() => activeBookId ? descendantsOf(activeBookId, data.notebooks) : null, [activeBookId, data.notebooks]);
  const areaNotes = area === "favorites" ? data.notes.filter((note) => note.userState?.favorite)
    : area === "recent" ? data.notes.filter((note) => Number.isFinite(Date.parse(note.userState?.lastVisitedAt ?? "")))
    : area === "shared" ? data.notes.filter((note) => note.sharing?.kind === "incoming" || note.sharing?.kind === "outgoing")
    : area === "private" ? data.notes.filter((note) => note.sharing?.kind === "private")
    : scopedBookIds ? data.notes.filter((note) => scopedBookIds.has(String(note.notebookId))) : data.notes;
  const activeBook = data.notebooks.find((book) => String(book.id) === String(activeBookId));
  const areaTitles: Record<Area, string> = { home: "工作台", all: activeBook?.title || "全部页面", favorites: "收藏", recent: "最近访问", private: "私人", shared: "共享", templates: "模板", trash: "回收站", about: "关于" };
  const notesById = useMemo(() => new Map(data.notes.map(note => [String(note.id), note])), [data.notes]);
  const notebookCounts = useMemo(() => notebookNoteCounts(data.notes, data.notebooks), [data.notes, data.notebooks]);
  const orderedBooks = useMemo(() => {
    const ids = new Set(data.notebooks.map(book => String(book.id)));
    return groupTreeItems(data.notebooks, book => bookOrderKey(ids.has(String(book.parentId)) ? book.parentId : null), orders);
  }, [data.notebooks, orders]);
  const { orderedPages, noteNeighbors } = useMemo(() => {
    const orderedPages = groupTreeItems(data.notes, note => noteOrderKey(notesById.has(String(note.parentId)) ? note : { notebookId: note.notebookId, parentId: null }), orders);
    const noteNeighbors = new Map<string, { previous?: Note; next?: Note }>();
    for (const siblings of orderedPages.values()) siblings.forEach((note, index) => {
      const previous = siblings[index - 1];
      const next = siblings[index + 1];
      noteNeighbors.set(String(note.id), {
        previous: previous && noteOrderKey(previous) === noteOrderKey(note) ? previous : undefined,
        next: next && noteOrderKey(next) === noteOrderKey(note) ? next : undefined,
      });
    });
    return { orderedPages, noteNeighbors };
  }, [data.notes, notesById, orders]);
  const selectedTreePath = new Set<string>();
  for (let note = selected || undefined; note && !selectedTreePath.has(String(note.id)); note = notesById.get(String(note.parentId))) {
    selectedTreePath.add(String(note.id));
  }
  const tree: TreeOptions = {
    orderedPages, orderedBooks, noteNeighbors, notebookCounts, selectedTreePath, selected, activeBookId, bookExpansion,
    noteActions: { select: selectNote, create: (note) => void createNote(note), rename: renameNote, trash: trashNoteTree,
      move: openMove, drop: dropOnNote, expanded: setExpanded },
    selectBook: chooseBook,
    expandBook: (book, open) => setBookExpansion((current) => ({ ...current, [String(book.id)]: open })),
    addPage: (book) => void createNote(undefined, book),
    addBook: createNotebook, renameBook: renameNotebook, trashBook: trashNotebookGroup, dropOnBook,
  };
  const rootBooks = orderedBooks.get(bookOrderKey(null)) || [];
  const tabItems = tabs.flatMap((tab) => {
    const note = openNotes[tab.id] || notesById.get(tab.id);
    return note ? [{ ...tab, title: note.title || "无标题", dirty: Boolean(statuses[tab.id] && statuses[tab.id] !== "saved"), icon: <NoteIcon icon={note.icon} /> }] : [];
  });
  const account = user.nickname || user.username || user.email || "账户";
  const sidebar = <aside className="sidebar" aria-label="知识库导航">
    <div className="workspace-title"><div className="workspace-avatar" aria-hidden="true">P</div><strong title={BRAND_NAME}>{BRAND_NAME}</strong>
      <button className="icon-button" aria-label="快速新建页面" title="快速新建页面" onClick={() => void createNote()}><PlusIcon /></button>
    </div>
    <button className="workspace-search-button" onClick={() => setPalette(true)}><SearchIcon /><span>搜索</span><kbd>{/Mac|iPad|iPhone/.test(navigator.platform) ? "⌘" : "Ctrl"} K</kbd></button>
    <div className="workspace-sidebar-navigation">
      <nav className="sidebar-nav" aria-label="常用入口">
        {([{ key: "home", icon: ChartIcon }, { key: "all", icon: PageIcon }, { key: "recent", icon: ClockIcon }, { key: "favorites", icon: StarIcon }] as const).map(({ key, icon: Icon }) =>
          <button key={key} aria-current={!selected && !activeBookId && area === key ? "page" : undefined} className={!selected && !activeBookId && area === key ? "active" : ""} onClick={() => void chooseArea(key)}><Icon />{key === "all" ? "全部页面" : areaTitles[key]}</button>)}
      </nav>
      <div className="section-label">工作区</div>
      <nav className="sidebar-nav" aria-label="工作区范围">
        <button aria-current={!selected && area === "private" ? "page" : undefined} className={!selected && area === "private" ? "active" : ""} onClick={() => void chooseArea("private")}><PageIcon />私人</button>
        <button aria-current={!selected && area === "shared" ? "page" : undefined} className={!selected && area === "shared" ? "active" : ""} onClick={() => void chooseArea("shared")}><SharedIcon />共享</button>
      </nav>
      <div className="section-label"><span>笔记本组</span><button className="icon-button" aria-label="新建根笔记本组" title="新建笔记本组" onClick={() => void createNotebook()}><PlusIcon /></button></div>
    </div>
    <div className="workspace-sidebar-scroll">
      <div className="note-tree">{rootBooks.map((book) => <NotebookGroup key={book.id} book={book} tree={tree} />)}</div>
    </div>
    <nav className="sidebar-nav sidebar-bottom-nav" aria-label="工作区管理">
      <button className={!selected && area === "templates" ? "active" : ""} onClick={() => void chooseArea("templates")}><TemplateIcon />模板</button>
      <button className={!selected && area === "trash" ? "active" : ""} onClick={() => void chooseArea("trash")}><TrashIcon />回收站</button>
    </nav>
    <div className="account-menu-wrap" ref={accountMenuRef}>
      <button className="workspace-account" aria-label="账户菜单" aria-expanded={accountMenu} onClick={() => setAccountMenu(!accountMenu)}>
        <span className="avatar-small">{account[0]}</span><span className="account-name">{account}</span><SettingsIcon />
      </button>
      {accountMenu && <div className="workspace-account-menu">
        <button onClick={() => { setPreferences((current) => ({ ...current, theme: current.theme === "light" ? "dark" : "light" })); setAccountMenu(false); }}>
          {preferences.theme === "light" ? <MoonIcon /> : <SunIcon />}{preferences.theme === "light" ? "深色模式" : "浅色模式"}
        </button>
        {isAdmin && <><a href="/workspace/admin/"><PropertiesIcon />笔记后台</a><a href="/v/"><SettingsIcon />系统后台</a></>}
        <button onClick={() => { setAccountMenu(false); void chooseArea("about"); }}><PageIcon />关于</button>
        <button onClick={() => void signOut().catch((reason) => feedback(reason.message, true))}><LogoutIcon />退出登录</button>
      </div>}
    </div>
  </aside>;

  let nonDocument: ReactNode;
  if (loading && !ready) nonDocument = <div className="center-message" role="status">正在加载授权工作区…</div>;
  else if (!ready) nonDocument = <div className="center-message error"><p>{error}</p><button onClick={() => void load()}>重试</button></div>;
  else if (area === "home") nonDocument = <Workbench user={user} data={data} dashboard={dashboard} onSelect={selectNote}
    onCreate={() => void createNote()} onCreateTodo={createTodo} onCreateTagged={createTaggedPage} onCreateNotebook={() => void createNotebook()}
    onCompleteReminder={(reminder) => api.updateReminder(reminder.id, { completed: true }).then(loadDashboard)}
    onDownload={(upload) => shellAction(api.downloadAttachment(upload.noteId, upload), "下载失败")}
    onUpload={() => fileInput.current?.click()} onImportMarkdown={() => markdownInput.current?.click()} onSelectBook={chooseBook} onToggleSidebar={toggleLeft} />;
  else if (area === "about") nonDocument = <section className="page-shell"><header className="topbar"><NavigationToggle onClick={toggleLeft} /><strong>关于</strong></header>
    <main className="about-page"><div className="about-mark">P</div><h1>{BRAND_NAME}</h1>
      <p>为私人知识整理、团队协作与 AI 辅助写作打造的知识工作区。</p>
      <dl><div><dt>当前账号</dt><dd>{account}</dd></div><div><dt>版本</dt><dd>Workspace 1.2.2</dd></div></dl>
      <section><h2>开源项目来源</h2><a href="https://github.com/nocobase/nocobase" target="_blank" rel="noreferrer">NocoBase Community Edition <ExternalIcon /></a>
        <a href="https://github.com/TypeCellOS/BlockNote" target="_blank" rel="noreferrer">BlockNote <ExternalIcon /></a></section>
    </main></section>;
  else if (area === "templates") nonDocument = <TemplatePage templates={data.templates} userId={user.id} theme={preferences.theme}
    notebooks={data.notebooks} notes={data.notes} onToggleSidebar={toggleLeft} onSave={templateSaved}
    onDelete={id => setData(current => ({ ...current, templates: current.templates.filter(item => String(item.id) !== String(id)) }))}
    onCreateNote={created => { noteSaved(created); void loadDashboard(); void selectNote(created); }} />;
  else if (area === "trash") nonDocument = <section className="page-shell"><header className="topbar"><NavigationToggle onClick={toggleLeft} /><strong>回收站</strong></header>
    <main className="trash-page"><h1>回收站</h1><p>回收站会保留页面和笔记本组。页面永久删除需要 Owner 或 Admin 权限。</p>
      {notebookTrash.length > 0 && <h2>笔记本组</h2>}
      {notebookTrash.map((book) => <article key={"book-" + book.id}><NoteIcon icon={book.icon} notebook /><strong>{book.title}</strong><time>{formatDate(book.deletedAt, true)}</time>
        <button onClick={() => shellAction(api.restoreNotebook(book.id).then(async () => { await load(); setNotebookTrash((items) => items.filter((item) => String(item.id) !== String(book.id))); }), "恢复笔记本组失败")}>整组恢复</button>
      </article>)}
      {trash.length > 0 && <h2>页面</h2>}
      {trash.map((note) => <article key={note.id}><NoteIcon icon={note.icon} /><strong>{note.title}</strong><time>{formatDate(note.deletedAt, true)}</time>
        <button onClick={() => shellAction(api.restoreNote(note.id).then(async () => { await load(); setTrash((items) => items.filter((item) => String(item.id) !== String(note.id))); }), "恢复页面失败")}>恢复</button>
        {(can(note, "Owner") || isAdmin) && <button className="danger-subtle" onClick={() => {
          const title = prompt("输入页面标题“" + note.title + "”以永久删除");
          if (title !== note.title) return;
          shellAction(api.destroyNote(note.id, title).then(() => setTrash((items) => items.filter((item) => String(item.id) !== String(note.id)))), "永久删除页面失败");
        }}>永久删除</button>}
      </article>)}
      {!notebookTrash.length && !trash.length && <p className="drawer-empty">回收站为空</p>}
    </main></section>;
  else if (area === "recent" || area === "favorites" || area === "shared") nonDocument = <FocusedLibraryPage key={area} scope={area}
    notes={areaNotes} allNotes={data.notes} notebooks={data.notebooks} state={libraryState} onStateChange={changeLibraryState}
    onSelect={selectNote} onAction={libraryAction} onFavorite={setFavorite} onToggleSidebar={toggleLeft} />;
  else nonDocument = <DatabasePage title={areaTitles[area]} privateScope={area === "private"} notes={areaNotes} notebooks={data.notebooks} views={data.views} notebookId={activeBookId}
    state={libraryState} onStateChange={changeLibraryState}
    onSelect={selectNote} onStatus={updateStatus} onAction={libraryAction} onCreate={(parent) => void createNote(parent)}
    onSaveView={saveView} onDeleteView={deleteView} onToggleSidebar={toggleLeft} />;

  const rail = selected && <nav className="document-tool-rail" aria-label="文档工具">
    {DOCUMENT_TOOLS.map(({ key, label, icon: Icon }) => <WorkspaceTooltip key={key} label={label} position={narrow ? "bottom" : "left"}>
      <button className="icon-button" aria-label={label} aria-pressed={panelTool === key} onClick={() => selectTool(key)}><Icon /></button>
    </WorkspaceTooltip>)}
  </nav>;
  const moveDescendants = moveNote ? descendantsOf(moveNote.id, data.notes) : new Set<string>();

  return <div className="workspace-app">
    <input className="workspace-file-input" ref={fileInput} type="file" multiple onChange={(event) => {
      const files = event.target.files;
      if (files?.length) void uploadFromWorkbench(files);
      event.target.value = "";
    }} />
    <input className="workspace-file-input" ref={markdownInput} type="file" accept=".md,.markdown,text/markdown" onChange={event => {
      const file = event.target.files?.[0];
      if (file) void importMarkdown(file);
      event.target.value = "";
    }} />
    <WorkspaceFrame left={sidebar} rightRail={rail} rightPanel={selected ? <div className="document-tool-target" ref={setRightTarget} /> : undefined}
      preferences={preferences} onPreferencesChange={setPreferences} focused={focused}
      leftDrawer={leftDrawer} rightDrawer={rightDrawer} onLeftDrawerChange={setLeftDrawer} onRightDrawerChange={setRightDrawer}>
      <div className="workspace-main" data-tabs={tabItems.length > 0}>
        {tabItems.length > 0 && <div className="workspace-tab-strip"><WorkspaceTabs tabs={tabItems} activeId={activeId} onSelect={(id) => { if (id !== activeId) void selectNote({ id }); }}
          onClose={(id) => {
            const ordered = orderWorkspaceTabs(tabItems);
            const index = ordered.findIndex((item) => item.id === id);
            const adjacent = ordered[index + 1]?.id ?? ordered[index - 1]?.id;
            void closeTabs(new Set([id]), adjacent);
          }}
          onCloseOthers={(id) => void closeTabs(new Set(tabs.filter((item) => item.id !== id && !item.pinned).map((item) => item.id)), id)}
          onTogglePin={(id) => setTabs((current) => current.map((tab) => tab.id === id ? { ...tab, pinned: !tab.pinned } : tab))}
          onReorder={(ids) => setTabs((current) => ids.flatMap((id) => current.find((tab) => tab.id === id) || []))} />
        </div>}
        {opening && <div className="workspace-opening" role="status" aria-label="正在打开页面" />}
        {!selected && nonDocument}
        {Object.entries(openNotes).map(([id, note]) => <div className="workspace-document" id={"workspace-document-" + id} role="tabpanel"
          aria-labelledby={"workspace-tab-" + id} key={id + ":" + (sessionVersions[id] || 0)} hidden={id !== activeId}>
          <NoteEditor note={note} userId={user.id} notes={data.notes} notebooks={data.notebooks} reminders={dashboard.reminders.filter((item) => String(item.noteId) === id)}
            theme={preferences.theme} layout={selectedLayout} active={id === activeId} locked={lockedNotes.has(id)} tool={panelTool} rightTarget={rightTarget}
            onSaved={noteSaved} registerSession={registerSession} reportStatus={reportStatus} onTrash={trashNoteTree}
            onSelect={selectNote} onSelectBook={chooseBook} onCreateChild={(page) => void createNote(page)} onSharingChanged={load}
            onTemplateCreated={templateSaved}
            onToggleSidebar={toggleLeft} onSearch={() => setPalette(true)} onOpenTools={openTools} onCloseTool={closeTool} onLayout={(layout) => {
              setPreferences((current) => ({ ...current, layout })); setLeftDrawer(false); setRightDrawer(false);
            }} onReminder={loadDashboard} onFeedback={feedback} />
        </div>)}
      </div>
    </WorkspaceFrame>
    {error && ready && <div className="toast-error" role="alert">{error}<button aria-label="关闭错误提示" onClick={() => setError("")}><CloseIcon /></button></div>}
    {notice && <div className="workspace-notice" role="status">{notice}</div>}
    {signingOut && <WorkspaceDialog label="正在退出登录" className="progress-dialog"><p role="status">正在完成保存并退出登录…</p></WorkspaceDialog>}
    {palette && <WorkspaceCommandPalette notes={data.notes} notebooks={data.notebooks} onClose={() => setPalette(false)} onSelect={selectNote} onCreate={() => void createNote()} />}
    {tagNote && <WorkspaceDialog label="添加标签" onClose={() => { if (!savingTag) setTagNote(undefined); }}>
      <form className="move-page-form" onSubmit={(event) => void submitNewTag(event)}>
        <h2>添加标签</h2><p>{tagNote.title}</p>
        <label>标签名称<input value={newTag} required onChange={(event) => setNewTag(event.target.value)} disabled={savingTag} /></label>
        <div><button type="button" disabled={savingTag} onClick={() => setTagNote(undefined)}>取消</button>
          <button className="primary-compact" disabled={savingTag || !newTag.trim()}>{savingTag ? "保存中…" : "添加"}</button></div>
      </form>
    </WorkspaceDialog>}
    {moveNote && <WorkspaceDialog label="移动页面" onClose={() => setMoveNote(undefined)}>
      <form className="move-page-form" onSubmit={(event) => {
        event.preventDefault();
        const [type, id] = moveDestination.split(":");
        const target = (type === "note" ? data.notes : data.notebooks).find((item) => String(item.id) === id);
        if (target) { void movePageTo(moveNote, target, type === "note"); setMoveNote(undefined); }
      }}>
        <h2>移动页面</h2><p>{moveNote.title}</p>
        <label>目标位置<select value={moveDestination} onChange={(event) => setMoveDestination(event.target.value)} required>
          <option value="">选择笔记本或父页面</option>
          <optgroup label="笔记本">{data.notebooks.filter((book) => rank(book.access) >= rank("Editor")).map((book) => <option key={book.id} value={"book:" + book.id}>{book.title}</option>)}</optgroup>
          <optgroup label="父页面">{data.notes.filter((note) => !moveDescendants.has(String(note.id)) && can(note, "Editor")).map((note) => <option key={note.id} value={"note:" + note.id}>{note.title}</option>)}</optgroup>
        </select></label>
        <div><button type="button" onClick={() => setMoveNote(undefined)}>取消</button><button className="primary-compact" disabled={!moveDestination}>移动</button></div>
      </form>
    </WorkspaceDialog>}
  </div>;
}

function App() {
  const [sessionExpired, setSessionExpired] = useState(false);
  useEffect(() => {
    const expired = () => setSessionExpired(true);
    window.addEventListener("notes:session-expired", expired);
    return () => window.removeEventListener("notes:session-expired", expired);
  }, []);
  const [user, setUser] = useState<SessionUser | null>(null); const [checking, setChecking] = useState(Boolean(api.token));
  useEffect(() => { if (!api.token) return; api.currentUser().then(setUser).catch(() => setUser(null)).finally(() => setChecking(false)); }, []);
  if (checking) return <div className="center-message">正在打开知识库…</div>;
  const adminRoute = location.pathname.startsWith("/workspace/admin");
  return user ? <>{(adminRoute ? <AdminNotes user={user} onLogout={() => setUser(null)} /> : <Workspace user={user} onLogout={() => setUser(null)} />)}{sessionExpired && <WorkspaceDialog label="重新登录" className="reauth-dialog"><Login expectedUser={user} onLogin={() => { setSessionExpired(false); api.resumeSession(); }} /></WorkspaceDialog>}</> : <Login onLogin={setUser} />;
}

ReactDOM.createRoot(document.getElementById("root")!).render(<React.StrictMode><MantineProvider><App /></MantineProvider></React.StrictMode>);
