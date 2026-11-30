export type NoteStatus = "Inbox" | "Draft" | "Writing" | "Done" | "Archived";
export type AccessLevel = "Viewer" | "Commenter" | "Editor" | "Owner";
export type ViewType = "list" | "table" | "board" | "calendar" | "gallery" | "timeline" | "chart";

export interface Attachment { id: number | string; title?: string; filename?: string; mimetype?: string; url?: string; size?: number; }
export interface PublicUser { id: number | string; nickname?: string; username?: string; email?: string; }
export interface NoteUserState { favorite?: boolean; expanded?: boolean; lastVisitedAt?: string; }
export interface SharingSummary {
  kind: "private" | "outgoing" | "incoming" | "none";
  sourceName?: string;
  collaborators?: Array<{ id: string | number; name: string }>;
  collaboratorCount?: number;
}

export interface NoteSummary {
  id: number | string; title: string; excerpt?: string; snippet?: string;
  sharing?: SharingSummary; attachmentCount?: number; relatedNoteCount?: number;
  status?: NoteStatus; tags?: string[]; icon?: string; cover?: string; notebookId?: number | string | null;
  parentId?: number | string | null; ownerId?: number | string; sort?: number; startDate?: string | null; endDate?: string | null;
  deletedAt?: string | null; revision: number; layout?: { fullWidth?: boolean; hideProperties?: boolean; editorStyle?: "default" | "markdown-focus" };
  type?: string; priority?: string | number; score?: string | number;
  access?: AccessLevel; userState?: NoteUserState | null; createdAt?: string; updatedAt?: string;
}
export interface Note extends NoteSummary {
  content?: string; contentBlocks?: unknown[] | string | null;
  summary?: NoteSummary; attachments?: Attachment[];
  createdBy?: PublicUser; updatedBy?: PublicUser; relatedNotes?: Note[];
  trashedIds?: Array<number | string>; restoredIds?: Array<number | string>;
}
// Writes can return a partial record. Keep the last authorized display fields if
// the action did not build a fresh server projection.
export function summaryForNote(note: Note, current?: NoteSummary): NoteSummary {
  return {
    ...(current || { id: note.id, title: "无标题" }),
    status: note.status ?? current?.status,
    notebookId: note.notebookId === undefined ? current?.notebookId : note.notebookId,
    parentId: note.parentId === undefined ? current?.parentId : note.parentId,
    sort: note.sort ?? current?.sort,
    revision: note.revision,
    access: note.access ?? current?.access,
    ...note.summary,
    userState: note.userState === undefined ? note.summary?.userState ?? current?.userState : note.userState,
  };
}
export interface Notebook { id: number | string; title: string; icon?: string; parentId?: number | string | null; ownerId?: number | string; sort?: number; access?: AccessLevel; deletedAt?: string | null; isDefault?: boolean; }
export interface NotebookTreeResult { notebookIds: Array<number | string>; noteIds: Array<number | string>; defaultNotebook?: Notebook; }
export interface SavedView { id: number | string; title: string; type: ViewType; notebookId?: number | string | null; config?: Record<string, unknown>; }
export interface NoteTemplate { id: number | string; title: string; icon?: string; description?: string; ownerId?: number | string; shared?: boolean; updatedAt?: string; }
export interface TemplateDraft { title: string; description?: string; content?: string; contentBlocks?: Note["contentBlocks"]; noteId?: Note["id"]; }
export interface TemplateDetail extends NoteTemplate { content: string; contentBlocks?: Note["contentBlocks"]; }
export interface NoteCollaborator { id: number | string; noteId: number | string; userId: number | string; permission: AccessLevel; user?: PublicUser; }
export interface NoteComment {
  id: number | string; noteId: number | string; parentId?: number | string | null; body: string;
  author?: { id: number | string; nickname?: string; username?: string }; authorId?: number | string;
  resolvedAt?: string | null; createdAt?: string; replies?: NoteComment[];
}
export interface NoteRevision {
  id: number | string; noteId: number | string; revision: number; reason: string; label?: string;
  automatic?: boolean; createdAt?: string; author?: { nickname?: string; username?: string };
}
export interface NoteReminder { id: number | string; noteId: number | string; title: string; dueAt: string; status: "pending" | "completed"; completedAt?: string | null; }
export interface NoteActivity { id: number | string; noteId: number | string; kind: string; title: string; details?: Record<string, unknown>; actor?: PublicUser; actorId?: number | string; createdAt?: string; }
export interface RecentUpload extends Attachment { noteId: number | string; noteTitle: string; access?: AccessLevel; createdAt?: string; }
export interface DashboardData { reminders: NoteReminder[]; activities: NoteActivity[]; recentUploads: RecentUpload[]; }
export interface WorkspaceData { notes: NoteSummary[]; notebooks: Notebook[]; views: SavedView[]; templates: NoteTemplate[]; }
export interface AdminMetric { name: string; count: number; }
export interface AdminOverview {
  metrics: { total: number; draft: number; pending: number; done: number; month: number };
  tags: AdminMetric[]; types: AdminMetric[]; statuses: AdminMetric[];
  activities: NoteActivity[]; users: PublicUser[]; views: SavedView[];
}
export interface AdminListResult { rows: Note[]; total: number; page: number; pageSize: number; totalPage: number; }
export interface AdminNoteDetail extends Note { activities: NoteActivity[]; revisions: NoteRevision[]; collaborators: NoteCollaborator[]; }
export interface AdminListParams {
  page?: number; pageSize?: number; q?: string; status?: string; tag?: string; type?: string; sort?: string; trash?: boolean;
  createdById?: string; updatedById?: string; createdFrom?: string; createdTo?: string; updatedFrom?: string; updatedTo?: string;
  relatedId?: string; hasAttachment?: "all" | "1" | "0";
}

interface ApiEnvelope<T> { data: T; meta?: { count?: number; total?: number; page?: number; pageSize?: number; totalPage?: number }; errors?: Array<{ message?: string; code?: string }>; code?: string; }
export interface SessionUser { id: number | string; nickname?: string; username?: string; email?: string; roles?: Array<{ name?: string }>; }

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly payload?: unknown) { super(message); }
}
export class NoteConflictError extends ApiError {
  constructor(readonly latestNote: Note, readonly latestRevision: number) {
    super("页面已被其他人更新", 409, "NOTE_CONFLICT", { latestNote, latestRevision });
  }
}

const TOKEN_KEY = "notes.workspace.token";
function getErrorMessage(payload: unknown, fallback: string) {
  if (!payload || typeof payload !== "object") return fallback;
  const value = payload as { errors?: Array<{ message?: string }>; error?: { message?: string }; message?: string; code?: string };
  return value.errors?.[0]?.message || value.error?.message || value.message || value.code || fallback;
}
function unwrap<T>(payload: ApiEnvelope<T> | T): T {
  if (payload && typeof payload === "object" && "data" in payload) return (payload as ApiEnvelope<T>).data;
  return payload as T;
}

class ApiClient {
  token = localStorage.getItem(TOKEN_KEY) || "";
  private reauthentication: Promise<void> | null = null;
  private resumeAuthentication?: () => void;
  resumeSession() { this.resumeAuthentication?.(); this.reauthentication = null; this.resumeAuthentication = undefined; }
  private resolvedFileUrls = new Map<string, Promise<string>>();
  private clearResolvedFileUrls() {
    for (const pending of this.resolvedFileUrls.values()) {
      void pending.then((url) => URL.revokeObjectURL(url)).catch(() => undefined);
    }
    this.resolvedFileUrls.clear();
  }
  setToken(token: string) {
    if (token !== this.token) this.clearResolvedFileUrls();
    this.token = token;
    if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY);
  }
  releaseNoteFiles(noteId: Note["id"]) {
    for (const [key, pending] of this.resolvedFileUrls) {
      if (new URL(key, location.origin).searchParams.get("noteId") !== String(noteId)) continue;
      this.resolvedFileUrls.delete(key);
      void pending.then((url) => URL.revokeObjectURL(url)).catch(() => undefined);
    }
  }
  private headers(init?: HeadersInit) {
    const headers = new Headers(init);
    const offsetMinutes = -new Date().getTimezoneOffset();
    const sign = offsetMinutes >= 0 ? "+" : "-";
    const absolute = Math.abs(offsetMinutes);
    const timezone = `${sign}${String(Math.floor(absolute / 60)).padStart(2, "0")}:${String(absolute % 60).padStart(2, "0")}`;
    headers.set("X-Timezone", timezone);
    headers.set("X-Locale", navigator.language || "zh-CN");
    if (this.token && !headers.has("Authorization")) headers.set("Authorization", `Bearer ${this.token}`);
    return headers;
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<ApiEnvelope<T>> {
    const headers = this.headers(init.headers);
    if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
    const response = await fetch(`/api/${path}`, { ...init, headers, credentials: "same-origin" });
    let payload: unknown = null;
    try { payload = await response.json(); } catch { /* empty success body */ }
    const body = (payload || { data: null }) as ApiEnvelope<T> & { latestNote?: Note; latestRevision?: number };
    const conflict = (body.data || body) as unknown as { code?: string; latestNote?: Note; latestRevision?: number };
    if (response.status === 409 && conflict.code === "NOTE_CONFLICT" && conflict.latestNote) throw new NoteConflictError(conflict.latestNote, Number(conflict.latestRevision));
    if (!response.ok) {
      if (response.status === 401 && !path.startsWith("auth:")) {
        // Preserve pending requests and the mounted editor while signing in again.
        if (!this.reauthentication) {
          if (headers.get("Authorization") === `Bearer ${this.token}`) this.setToken("");
          this.reauthentication = new Promise<void>((resolve) => { this.resumeAuthentication = resolve; });
          window.dispatchEvent(new Event("notes:session-expired"));
        }
        await this.reauthentication;
        return this.request<T>(path, init);
      }
      throw new ApiError(getErrorMessage(payload, `请求失败（${response.status}）`), response.status, body.code, payload);
    }
    return body;
  }

  private async action<T>(action: string, values?: Record<string, unknown>, query?: Record<string, string>) {
    const params = new URLSearchParams(query); const suffix = params.size ? `?${params}` : "";
    const response = await this.request<T>(`notesWorkspace:${action}${suffix}`, values ? { method: "POST", body: JSON.stringify(values) } : undefined);
    return unwrap(response);
  }

  async signIn(account: string, password: string, expectedUserId?: SessionUser["id"]) {
    const response = await this.request<{ token: string; user: SessionUser }>("auth:signIn", { method: "POST", headers: { "X-Authenticator": "basic" }, body: JSON.stringify({ account, password }) });
    const token = response.data.token;
    const verified = await this.request<SessionUser>("auth:check?appends=roles", { headers: { Authorization: `Bearer ${token}` } });
    if (expectedUserId !== undefined && String(verified.data.id) !== String(expectedUserId)) {
      throw new Error("请使用原账号登录，以保留当前笔记的编辑内容");
    }
    this.setToken(token);
    return verified.data;
  }
  async currentUser() { return (await this.request<SessionUser>("auth:check?appends=roles")).data; }
  async signOut() { try { await this.request<null>("auth:signOut", { method: "POST", body: "{}" }); } finally { this.setToken(""); } }

  bootstrap() { return this.action<WorkspaceData>("bootstrap"); }
  dashboard() { return this.action<DashboardData>("dashboard"); }
  adminOverview() { return this.action<AdminOverview>("adminOverview"); }
  async adminList(params: AdminListParams): Promise<AdminListResult> {
    const query = Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined && value !== "" && value !== "all").map(([key, value]) => [key, String(value === true ? 1 : value)]));
    const response = await this.request<NoteSummary[] | AdminListResult>("notesWorkspace:adminList", {
      method: "POST", body: JSON.stringify(query),
    });
    if (response.data && !Array.isArray(response.data)) return response.data;
    const meta = response.meta || {};
    const rows = response.data || [];
    return {
      rows,
      total: Number(meta.total ?? meta.count ?? rows.length),
      page: Number(meta.page ?? params.page ?? 1),
      pageSize: Number(meta.pageSize ?? params.pageSize ?? 10),
      totalPage: Number(meta.totalPage ?? 1),
    };
  }
  adminGet(id: Note["id"]) { return this.action<AdminNoteDetail>("adminGet", undefined, { id: String(id) }); }
  adminBulk(ids: Array<Note["id"]>, action: "status" | "addTag" | "trash" | "restore", values: { status?: NoteStatus; tag?: string } = {}) { return this.action<{ updated: number }>("adminBulk", { ids, action, ...values }); }
  search(q: string) { return this.action<NoteSummary[]>("search", { q }); }
  visitNote(noteId: Note["id"]) { return this.action<NoteUserState>("visit", { noteId }); }
  listMembers(q = "") { return this.action<PublicUser[]>("listMembers", undefined, q ? { q } : undefined); }
  createNotebook(title: string, parentId: Notebook["id"] | null = null) { return this.action<Notebook>("createNotebook", { title, parentId }); }
  updateNotebook(id: Notebook["id"], patch: Pick<Partial<Notebook>, "title" | "icon" | "sort">) { return this.action<Notebook>("updateNotebook", { id, ...patch }); }
  moveNotebook(id: Notebook["id"], parentId: Notebook["id"] | null, sort = 0) { return this.action<Notebook>("moveNotebook", { id, parentId, sort }); }
  trashNotebook(id: Notebook["id"]) { return this.action<NotebookTreeResult>("trashNotebook", { id }); }
  listNotebookTrash() { return this.action<Notebook[]>("listNotebookTrash"); }
  restoreNotebook(id: Notebook["id"]) { return this.action<NotebookTreeResult>("restoreNotebook", { id }); }
  getNote(id: Note["id"]) { return this.action<Note>("get", undefined, { id: String(id) }); }
  createNote(values: Partial<Note> = {}) { return this.action<Note>("create", values as Record<string, unknown>); }
  saveNote(id: Note["id"], expectedRevision: number, patch: Partial<Note>, options: { force?: boolean; reason?: string } = {}) {
    return this.action<{ note: Note; revision: number }>("save", { id, expectedRevision, patch, ...options });
  }
  moveNote(id: Note["id"], parentId: Note["id"] | null, notebookId: Notebook["id"], sort = 0) { return this.action<Note>("move", { id, parentId, notebookId, sort }); }
  setNoteState(noteId: Note["id"], patch: NoteUserState) { return this.action<NoteUserState>("setState", { noteId, ...patch }); }
  setRelatedNotes(noteId: Note["id"], ids: Array<Note["id"]>) { return this.action<Note>("setRelatedNotes", { noteId, ids }); }
  saveView(values: Omit<SavedView, "id"> & { id?: SavedView["id"] }) { return this.action<SavedView>("saveView", values as Record<string, unknown>); }
  deleteView(id: SavedView["id"]) { return this.action<{ id: SavedView["id"] }>("deleteView", { id }); }
  createTemplate(draft: TemplateDraft) { return this.action<NoteTemplate>("createTemplate", { ...draft }); }
  getTemplate(id: NoteTemplate["id"]) { return this.action<TemplateDetail>("getTemplate", undefined, { id: String(id) }); }
  updateTemplate(id: NoteTemplate["id"], expectedUpdatedAt: string | undefined, draft: TemplateDraft) {
    return this.action<NoteTemplate>("updateTemplate", { id, expectedUpdatedAt, ...draft });
  }
  duplicateTemplate(id: NoteTemplate["id"]) { return this.action<NoteTemplate>("duplicateTemplate", { id }); }
  instantiateTemplate(templateId: NoteTemplate["id"], values: Partial<Note> = {}) { return this.action<Note>("instantiateTemplate", { templateId, ...values }); }
  deleteTemplate(id: NoteTemplate["id"]) { return this.action<{ id: NoteTemplate["id"] }>("deleteTemplate", { id }); }
  trashNote(id: Note["id"]) { return this.action<Note>("trash", { id }); }
  listTrash() { return this.action<Note[]>("listTrash"); }
  restoreNote(id: Note["id"]) { return this.action<Note>("restore", { id }); }
  destroyNote(id: Note["id"], confirm: string) {
    // NocoBase's global destroy middleware requires the same record key in
    // the query even though the custom action also validates the body/title.
    return this.action<{ id: Note["id"] }>("destroy", { id, confirm }, { filterByTk: String(id) });
  }
  shareNote(noteId: Note["id"], userId: string | number, permission: AccessLevel) { return this.action<NoteCollaborator>("share", { noteId, userId, permission }); }
  listCollaborators(noteId: Note["id"]) { return this.action<NoteCollaborator[]>("listCollaborators", undefined, { noteId: String(noteId) }); }
  unshareNote(noteId: Note["id"], userId: string | number) { return this.action<{ id: NoteCollaborator["id"] }>("unshare", { noteId, userId }); }
  listComments(noteId: Note["id"]) { return this.action<NoteComment[]>("listComments", undefined, { noteId: String(noteId) }); }
  addComment(noteId: Note["id"], body: string, parentId?: NoteComment["id"], mentions: Array<PublicUser["id"]> = []) { return this.action<NoteComment>("comment", { noteId, body, parentId, mentions }); }
  resolveComment(id: NoteComment["id"], resolved: boolean) { return this.action<NoteComment>("resolveComment", { id, resolved }); }
  createReminder(noteId: Note["id"], dueAt: string, title?: string) { return this.action<NoteReminder>("createReminder", { noteId, dueAt, title }); }
  updateReminder(id: NoteReminder["id"], patch: { completed?: boolean; dueAt?: string; title?: string }) { return this.action<NoteReminder>("updateReminder", { id, ...patch }); }
  deleteReminder(id: NoteReminder["id"]) { return this.action<{ id: NoteReminder["id"] }>("deleteReminder", { id }); }
  listRevisions(noteId: Note["id"]) { return this.action<NoteRevision[]>("listRevisions", undefined, { noteId: String(noteId) }); }
  createRevision(noteId: Note["id"], label: string) { return this.action("createRevision", { noteId, label }); }
  restoreRevision(id: NoteRevision["id"]) { return this.action<Note>("restoreRevision", { id }); }
  async uploadAttachment(noteId: Note["id"], file: File) {
    if (file.size > 100 * 1024 * 1024) throw new ApiError("附件不能超过 100 MB", 422, "FILE_TOO_LARGE");
    const form = new FormData(); form.append("file", file);
    const uploaded = (await this.request<Attachment>("attachments:create", { method: "POST", body: form })).data;
    return this.action<Attachment>("attach", { noteId, attachmentId: uploaded.id });
  }
  syncAttachments(noteId: Note["id"], attachmentIds: Array<Attachment["id"]>) {
    return this.action<Attachment[]>("syncAttachments", { noteId, attachmentIds });
  }
  async resolveFileUrl(url: string) {
    if (!url.startsWith('/api/notesWorkspace:download')) return url;
    const cached = this.resolvedFileUrls.get(url);
    if (cached) return cached;
    const pending = fetch(url, { credentials: "same-origin", headers: this.headers() }).then(async (response) => {
      if (!response.ok) {
        if ([403, 404].includes(response.status)) {
          const noteId = new URL(url, location.origin).searchParams.get("noteId");
          if (noteId) this.releaseNoteFiles(noteId);
        }
        throw new ApiError(`附件预览失败（${response.status}）`, response.status);
      }
      return URL.createObjectURL(await response.blob());
    }).catch((error) => {
      this.resolvedFileUrls.delete(url);
      throw error;
    });
    this.resolvedFileUrls.set(url, pending);
    return pending;
  }
  async downloadAttachment(noteId: Note["id"], attachment: Attachment, download = true) {
    const params = new URLSearchParams({ noteId: String(noteId), id: String(attachment.id), download: download ? "1" : "0" });
    const response = await fetch(`/api/notesWorkspace:download?${params}`, { credentials: "same-origin", headers: this.headers() });
    if (!response.ok) throw new ApiError(`附件下载失败（${response.status}）`, response.status);
    const blob = await response.blob(); const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
    anchor.href = url; anchor.download = attachment.filename || attachment.title || "download"; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  async askAI(
    instruction: string,
    options: { model?: string; webSearch?: boolean } = {},
    onChunk?: (text: string) => void,
    onStatus?: (text: string) => void,
  ) {
    const employee = import.meta.env.VITE_NOTES_AI_EMPLOYEE || "notes-assistant";
    const llmService = import.meta.env.VITE_NOTES_LLM_SERVICE || "notes-deepseek";
    const model = options.model || "deepseek-v4-flash";
    const webSearch = options.webSearch === true;
    const created = await this.request<{ sessionId: string }>("aiConversations:create", {
      method: "POST",
      body: JSON.stringify({ aiEmployee: { username: employee }, scope: "notes-workspace:v2", modelSettings: { llmService, model } }),
    });
    const { sessionId } = created.data;
    if (!sessionId) throw new ApiError("AI 服务需要刷新后使用", 503);
    const response = await fetch("/api/aiConversations:sendMessages", {
      method: "POST", credentials: "same-origin", cache: "no-store",
      headers: this.headers({ "Content-Type": "application/json", Accept: "text/event-stream" }),
      body: JSON.stringify({ aiEmployee: employee, sessionId, instruction, model: { llmService, model }, webSearch }),
    });
    if (!response.ok || !response.body) throw new ApiError(`AI 请求失败（${response.status}）`, response.status);
    const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let output = "";
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      buffer += decoder.decode(value, { stream: true }); const lines = buffer.split(/\r?\n/); buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const event = JSON.parse(line.replace(/^data:\s*/, ""));
          if (event.type === "error") throw new Error(typeof event.body === "string" ? event.body : String(event.body?.message || "AI 返回错误"));
          if (event.type === "web_search") {
            const queries = Array.isArray(event.body) ? event.body.map((item: { query?: string }) => item?.query).filter(Boolean) : [];
            onStatus?.(queries.length ? `正在联网搜索：${queries.join("、")}` : "正在联网搜索…");
          }
          if (event.type === "content" && typeof event.body === "string") { output += event.body; onChunk?.(output); }
        } catch (error) { if (error instanceof SyntaxError) continue; throw error; }
      }
    }
    return output;
  }
}
export const api = new ApiClient();
