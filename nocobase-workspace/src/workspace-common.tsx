import type { AccessLevel, Note, NoteStatus } from "./api";
import { FolderIcon, PageIcon, SidebarIcon } from "./icons";
import { WorkspaceTooltip } from "./workspace-ui";

export function NoteIcon({ icon, notebook = false }: { icon?: string; notebook?: boolean }) {
  if (icon && icon !== "📄" && icon !== "📚") return <span aria-hidden="true" className="custom-note-icon">{icon}</span>;
  return notebook ? <FolderIcon /> : <PageIcon />;
}

export function NavigationToggle({ onClick }: { onClick: () => void }) {
  return <WorkspaceTooltip label="切换导航栏" position="bottom">
    <button className="icon-button navigation-toggle" aria-label="切换导航栏" onClick={onClick}><SidebarIcon /></button>
  </WorkspaceTooltip>;
}

export const STATUSES: NoteStatus[] = ["Inbox", "Draft", "Writing", "Done", "Archived"];
export const STATUS_LABEL: Record<NoteStatus, string> = { Inbox: "收件箱", Draft: "草稿", Writing: "撰写中", Done: "完成", Archived: "已归档" };
export const ACCESS_LABEL: Record<AccessLevel, string> = { Viewer: "可阅读", Commenter: "可评论", Editor: "可编辑", Owner: "可管理" };

export function formatDate(value?: string | null, withTime = false) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", withTime
    ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
    : { year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric", month: "short", day: "numeric" }).format(date);
}
export { inputDate } from "./workspace-date";

export function rank(access?: AccessLevel) { return ({ Viewer: 1, Commenter: 2, Editor: 3, Owner: 4 } as const)[access || "Viewer"]; }
export function can(note: Note, required: AccessLevel) { return rank(note.access) >= rank(required); }
