import { useEffect, useMemo, useState, type FormEvent } from "react";
import { BlockNoteEditor } from "@blocknote/core";
import { zh } from "@blocknote/core/locales";
import { BlockNoteView } from "@blocknote/mantine";
import { ApiError, api, type Note, type Notebook, type NoteTemplate, type TemplateDetail, type TemplateDraft } from "./api";
import { CloseIcon, PlusIcon, TemplateIcon } from "./icons";
import { savedBlocks } from "./markdown-document";
import { NavigationToggle, NoteIcon, can, rank } from "./workspace-common";
import { WorkspaceDialog } from "./workspace-primitives";
import "./templates.css";

const PRESETS: TemplateDetail[] = [
  { id: "experiment", title: "实验记录", description: "记录假设、实验条件和结果。", content: "## 假设\n\n## 实验方案\n\n- 数据与环境\n- 变量与对照\n\n## 结果\n\n| 指标 | 基线 | 本次 |\n| --- | --- | --- |\n| 待填写 | — | — |\n\n## 结论和下一步\n" },
  { id: "training", title: "模型训练", description: "追踪数据版本、训练配置与评估指标。", content: "## 目标与基线\n\n## 数据和模型版本\n\n## 训练配置\n\n- 学习率\n- 批大小\n- 随机种子\n\n## 验证结果与检查点\n\n## 后续实验\n" },
  { id: "deployment", title: "部署文档", description: "整理先决条件、部署验证和回滚步骤。", content: "## 发布范围\n\n## 先决条件\n\n## 部署步骤\n\n1. 核对版本与依赖\n2. 执行部署\n3. 检查运行状态\n\n## 验收项\n\n## 回滚步骤\n" },
  { id: "study", title: "学习笔记", description: "梳理核心概念、示例和待验证的问题。", content: "## 学习目标\n\n## 核心概念\n\n## 示例与练习\n\n## 待验证的问题\n\n## 资料和复习计划\n" },
  { id: "incident", title: "问题排查", description: "记录故障现象、排查过程及复测。", content: "## 现象和影响\n\n## 复现条件\n\n## 排查过程\n\n| 时间 | 观察结果 | 下一步 |\n| --- | --- | --- |\n| 待填写 | — | — |\n\n## 原因、处理和复测\n" },
];

function failure(error: unknown, fallback: string) {
  if (error instanceof ApiError && error.status === 409) return "模板已在其他位置更新。请复制尚未保存的修改，关闭后重新打开。";
  if (error instanceof ApiError && error.status === 404) return "模板已删除或你没有访问权限。";
  return error instanceof Error ? error.message : fallback;
}

function TemplateTitle({ title, onClose, busy }: { title: string; onClose: () => void; busy?: boolean }) {
  return <header className="template-dialog-heading"><h2>{title}</h2>
    <button type="button" className="icon-button" aria-label="关闭" onClick={onClose} disabled={busy}><CloseIcon /></button>
  </header>;
}

function TemplateFields({ title, description, onTitle, onDescription }: {
  title: string; description: string; onTitle: (value: string) => void; onDescription: (value: string) => void;
}) {
  return <>
    <label>模板名称<input required maxLength={100} value={title} onChange={event => onTitle(event.target.value)} autoFocus /></label>
    <label>模板说明<textarea rows={2} maxLength={500} value={description} onChange={event => onDescription(event.target.value)} /></label>
  </>;
}

export function SaveNoteTemplateDialog({ title, noteId, onClose, onSave, beforeSave }: {
  title: string; noteId: Note["id"]; onClose: () => void; onSave: (result: NoteTemplate) => void; beforeSave: () => Promise<boolean>;
}) {
  const [name, setName] = useState(((title || "无标题") + "模板").slice(0, 100));
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function close() { if (!busy) onClose(); }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      if (!await beforeSave()) {
        setError("请先保存当前笔记，再生成模板。");
        return;
      }
      onSave(await api.createTemplate({ noteId, title: name.trim(), description }));
      onClose();
    } catch (reason) { setError(failure(reason, "保存模板失败")); }
    finally { setBusy(false); }
  }
  return <WorkspaceDialog label="保存为模板" onClose={close} className="template-dialog">
    <form className="template-dialog-content" onSubmit={submit}>
      <TemplateTitle title="保存为模板" onClose={close} busy={busy} />
      <TemplateFields title={name} description={description} onTitle={setName} onDescription={setDescription} />
      {error && <p role="alert" className="template-error">{error}</p>}
      <footer><button type="button" onClick={close} disabled={busy}>取消</button><button className="primary-button" disabled={busy || !name.trim()}>{busy ? "正在保存…" : "保存模板"}</button></footer>
    </form>
  </WorkspaceDialog>;
}

function templateEditor(detail?: Pick<TemplateDetail, "content" | "contentBlocks">, ariaLabel = "模板正文") {
  const blocks = savedBlocks(detail?.contentBlocks, detail?.content);
  const editor = BlockNoteEditor.create({
    initialContent: blocks,
    dictionary: zh,
    tables: { headers: true },
    resolveFileUrl: async () => "about:blank",
    domAttributes: { editor: { "aria-label": ariaLabel } },
  });
  if (!blocks && detail?.content.trim()) {
    const parsed = editor.tryParseMarkdownToBlocks(detail.content);
    if (parsed.length) editor.replaceBlocks(editor.document, parsed);
  }
  return editor;
}

function TemplateBody({ detail, theme }: { detail: TemplateDetail; theme: "light" | "dark" }) {
  const editor = useMemo(() => templateEditor(detail, "模板预览正文"), [detail]);
  if (!detail.content?.trim() && !detail.contentBlocks) return <p className="template-empty">这是一个空白模板。</p>;
  return <div className="template-rich-editor is-preview" onClick={event => {
    if (event.target instanceof Element && event.target.closest("a")) event.preventDefault();
  }}><BlockNoteView editor={editor} theme={theme} editable={false} sideMenu={false} slashMenu={false} filePanel={false} /></div>;
}

function TemplateForm({ detail, theme, onSave, onClose }: {
  detail?: TemplateDetail; theme: "light" | "dark"; onSave: (draft: TemplateDraft) => Promise<void>; onClose: () => void;
}) {
  const [title, setTitle] = useState(detail?.title ?? "");
  const [description, setDescription] = useState(detail?.description ?? "");
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editor = useMemo(() => templateEditor(detail), [detail]);
  const label = detail ? "编辑模板" : "新建模板";
  function close() {
    if (busy) return;
    if (changed || title !== (detail?.title ?? "") || description !== (detail?.description ?? "")) {
      if (!window.confirm("放弃未保存的模板修改？")) return;
    }
    onClose();
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const body = changed ? { content: editor.blocksToMarkdownLossy(editor.document), contentBlocks: editor.document } : {};
      await onSave({ title: title.trim(), description, ...body });
      onClose();
    } catch (reason) { setError(failure(reason, "保存模板失败")); }
    finally { setBusy(false); }
  }
  return <WorkspaceDialog label={label} onClose={close} className="template-dialog template-dialog-wide">
    <form className="template-dialog-content" onSubmit={submit}>
      <TemplateTitle title={label} onClose={close} busy={busy} />
      <TemplateFields title={title} description={description} onTitle={setTitle} onDescription={setDescription} />
      <div className="template-field">模板正文</div>
      <div className="template-rich-editor"><BlockNoteView editor={editor} theme={theme} editable={!busy} onChange={() => setChanged(true)} filePanel={false} /></div>
      {error && <p role="alert" className="template-error">{error}</p>}
      <footer><button type="button" onClick={close} disabled={busy}>取消</button><button className="primary-button" disabled={busy || !title.trim()}>{busy ? "正在保存…" : "保存模板"}</button></footer>
    </form>
  </WorkspaceDialog>;
}

type Destination = Pick<Note, "title" | "notebookId" | "parentId">;

function UseTemplateDialog({ detail, notebooks, notes, onUse, onClose }: {
  detail: TemplateDetail; notebooks: Notebook[]; notes: Note[]; onUse: (destination: Destination) => Promise<void>; onClose: () => void;
}) {
  const editableBooks = notebooks.filter(book => rank(book.access) >= rank("Editor"));
  const [bookId, setBookId] = useState(() => String(editableBooks.find(book => book.isDefault)?.id ?? ""));
  const [parentId, setParentId] = useState("");
  const [title, setTitle] = useState(detail.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const parents = notes.filter(note => bookId && String(note.notebookId) === bookId && can(note, "Editor"));
  function close() { if (!busy) onClose(); }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    setError("");
    try { await onUse({ title: title.trim(), notebookId: bookId || undefined, parentId: parentId || null }); }
    catch (reason) { setError(failure(reason, "使用模板失败")); }
    finally { setBusy(false); }
  }
  return <WorkspaceDialog label="从模板创建笔记" onClose={close} className="template-dialog">
    <form className="template-dialog-content" onSubmit={submit}>
      <TemplateTitle title="从模板创建笔记" onClose={close} busy={busy} />
      <label>笔记名称<input required maxLength={100} value={title} onChange={event => setTitle(event.target.value)} autoFocus /></label>
      <label>笔记本<select value={bookId} onChange={event => { setBookId(event.target.value); setParentId(""); }}>
        <option value="">默认笔记本</option>{editableBooks.map(book => <option key={book.id} value={String(book.id)}>{book.title}</option>)}
      </select></label>
      {parents.length > 0 && <label>父页面<select value={parentId} onChange={event => setParentId(event.target.value)}>
        <option value="">笔记本根目录</option>{parents.map(note => <option key={note.id} value={String(note.id)}>{note.title}</option>)}
      </select></label>}
      {error && <p role="alert" className="template-error">{error}</p>}
      <footer><button type="button" onClick={close} disabled={busy}>返回</button><button className="primary-button" disabled={busy || !title.trim()}>{busy ? "正在创建…" : "创建笔记"}</button></footer>
    </form>
  </WorkspaceDialog>;
}

type TemplateChoice = { template: NoteTemplate; preset: boolean };
type TemplateDialogState = { mode: "create" } | ({ mode: "preview" } & TemplateChoice) |
  { mode: "edit" | "delete" | "use"; detail: TemplateDetail; preset?: boolean };

function PreviewDialog({ choice, userId, theme, onEdit, onDelete, onUse, onSaved, onClose }: {
  choice: TemplateChoice; userId: NoteTemplate["ownerId"]; theme: "light" | "dark";
  onEdit: (detail: TemplateDetail) => void; onDelete: (detail: TemplateDetail) => void; onUse: (detail: TemplateDetail) => void;
  onSaved: (template: NoteTemplate) => void; onClose: () => void;
}) {
  const [detail, setDetail] = useState<TemplateDetail | null>(choice.preset ? choice.template as TemplateDetail : null);
  const [failureMessage, setFailureMessage] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (choice.preset) return;
    let mounted = true;
    void api.getTemplate(choice.template.id).then(result => { if (mounted) setDetail(result); }, reason => {
      if (mounted) setFailureMessage(failure(reason, "无法读取模板"));
    });
    return () => { mounted = false; };
  }, [attempt, choice.preset, choice.template.id]);
  const owner = detail && !choice.preset && String(detail.ownerId) === String(userId);
  function close() { if (!busy) onClose(); }
  async function duplicate() {
    if (!detail || busy) return;
    setBusy(true);
    setFailureMessage("");
    try {
      const saved = choice.preset ? await api.createTemplate({ title: detail.title, description: detail.description, content: detail.content }) : await api.duplicateTemplate(detail.id);
      onSaved(saved);
      onClose();
    } catch (reason) { setFailureMessage(failure(reason, "复制模板失败")); }
    finally { setBusy(false); }
  }
  return <WorkspaceDialog label="模板预览" className="template-dialog template-dialog-wide" onClose={close}>
    <div className="template-dialog-content">
      <TemplateTitle title={choice.template.title} onClose={close} busy={busy} />
      {choice.template.description && <p className="template-empty">{choice.template.description}</p>}
      {!detail && !failureMessage && <p role="status" className="template-empty">正在加载模板…</p>}
      {failureMessage && <p role="alert" className="template-error">{failureMessage}</p>}
      {detail && <TemplateBody detail={detail} theme={theme} />}
      <footer>
        {owner && <button type="button" className="danger-subtle" disabled={busy} onClick={() => onDelete(detail)}>删除模板</button>}
        {owner && <button type="button" disabled={busy} onClick={() => onEdit(detail)}>编辑模板</button>}
        {detail && <button type="button" disabled={busy} onClick={() => void duplicate()}>{busy ? "正在复制…" : "复制模板"}</button>}
        {detail && <button type="button" className="primary-button" disabled={busy} onClick={() => onUse(detail)}>使用模板</button>}
        {!detail && failureMessage && <button type="button" onClick={() => { setFailureMessage(""); setAttempt(current => current + 1); }}>重试</button>}
      </footer>
    </div>
  </WorkspaceDialog>;
}

function DeleteTemplateDialog({ detail, onDeleted, onClose }: {
  detail: TemplateDetail; onDeleted: (id: NoteTemplate["id"]) => void; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function close() { if (!busy) onClose(); }
  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await api.deleteTemplate(detail.id); onDeleted(detail.id); }
    catch (reason) { setError(failure(reason, "删除模板失败")); }
    finally { setBusy(false); }
  }
  return <WorkspaceDialog label="确认删除模板" onClose={close} className="template-dialog">
    <div className="template-dialog-content">
      <TemplateTitle title="确认删除模板" onClose={close} busy={busy} />
      <p>删除「{detail.title}」？从此模板创建的笔记会保留。</p>
      {error && <p role="alert" className="template-error">{error}</p>}
      <footer><button type="button" autoFocus onClick={close} disabled={busy}>取消</button>
        <button type="button" className="danger-subtle" onClick={() => void remove()} disabled={busy}>{busy ? "正在删除…" : "删除模板"}</button></footer>
    </div>
  </WorkspaceDialog>;
}

export function TemplatePage({ templates, userId, theme, notebooks, notes, onToggleSidebar, onSave, onDelete, onCreateNote }: {
  templates: NoteTemplate[]; userId: NoteTemplate["ownerId"]; theme: "light" | "dark";
  notebooks: Notebook[]; notes: Note[]; onToggleSidebar: () => void;
  onSave: (template: NoteTemplate) => void; onDelete: (id: NoteTemplate["id"]) => void; onCreateNote: (note: Note) => void;
}) {
  const [dialog, setDialog] = useState<TemplateDialogState | null>(null);
  function close() { setDialog(null); }
  function select(template: NoteTemplate, preset = false) { setDialog({ mode: "preview", template, preset }); }
  const cards = (items: NoteTemplate[], preset = false) => <ul className="template-cards">
    {items.map(template => <li key={template.id}><button type="button" aria-label={`预览模板：${template.title}`} onClick={() => select(template, preset)}>
      {template.icon ? <NoteIcon icon={template.icon} /> : <TemplateIcon />}
      <span><strong title={template.title}>{template.title}</strong>{template.description && <small>{template.description}</small>}</span>
      {template.shared && <small className="template-visibility">共享</small>}
    </button></li>)}
  </ul>;
  return <section className="page-shell template-screen">
    <header className="topbar"><NavigationToggle onClick={onToggleSidebar} /><strong>模板</strong></header>
    <main className="template-page">
      <div className="template-page-heading"><h1><TemplateIcon />模板</h1><button type="button" className="primary-button" onClick={() => setDialog({ mode: "create" })}><PlusIcon />新建模板</button></div>
      <section aria-label="已保存的模板"><h2>已保存的模板</h2>
        {templates.length ? cards(templates) : <p className="template-empty">新建模板，或从笔记的「更多页面操作」中保存模板。</p>}
      </section>
      <section aria-label="技术笔记模板"><h2>技术笔记模板</h2>{cards(PRESETS, true)}</section>
    </main>
    {dialog?.mode === "create" && <TemplateForm theme={theme} onClose={close} onSave={async draft => onSave(await api.createTemplate(draft))} />}
    {dialog?.mode === "preview" && <PreviewDialog choice={{ ...dialog, template: templates.find(template => String(template.id) === String(dialog.template.id)) ?? dialog.template }}
      userId={userId} theme={theme} onSaved={onSave} onClose={close}
      onEdit={detail => setDialog({ mode: "edit", detail })} onDelete={detail => setDialog({ mode: "delete", detail })}
      onUse={detail => setDialog({ mode: "use", detail, preset: dialog.preset })} />}
    {dialog?.mode === "edit" && <TemplateForm detail={dialog.detail} theme={theme} onClose={() => select(dialog.detail)}
      onSave={async draft => onSave(await api.updateTemplate(dialog.detail.id, dialog.detail.updatedAt, draft))} />}
    {dialog?.mode === "delete" && <DeleteTemplateDialog detail={dialog.detail} onClose={() => select(dialog.detail)}
      onDeleted={id => { onDelete(id); close(); }} />}
    {dialog?.mode === "use" && <UseTemplateDialog detail={dialog.detail} notes={notes} notebooks={notebooks}
      onClose={() => select(dialog.detail, dialog.preset)} onUse={async destination => {
        const note = dialog.preset
          ? await api.createNote({ ...destination, content: dialog.detail.content, contentBlocks: null })
          : await api.instantiateTemplate(dialog.detail.id, destination);
        close();
        onCreateNote(note);
      }} />}
  </section>;
}
