import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { Note, TemplateDetail } from "../src/api";

const sourceNote: Note = {
  id: "101", title: "实验来源", content: "原始实验正文。", contentBlocks: null, notebookId: "11", revision: 1,
  access: "Owner", ownerId: "1", status: "Draft",
};
const originalTemplate: TemplateDetail = {
  id: "601", title: "共享文档示例", description: "已有共享模板", content: "共享模板正文。", ownerId: "2", shared: true,
  updatedAt: "2026-11-27T03:00:00.000Z",
};

async function setup(page: Page) {
  const notes = new Map<string, Note>([[String(sourceNote.id), { ...sourceNote }]]);
  const templates = new Map<string, TemplateDetail>([[String(originalTemplate.id), { ...originalTemplate }]]);
  let nextId = 700;
  let clock = Date.parse("2026-11-30T06:00:00.000Z");
  let reminder: { noteId: string; dueAt: string; title: string } | undefined;
  const time = () => new Date(clock += 1000).toISOString();
  const summary = ({ content: _content, contentBlocks: _blocks, ...note }: Note | TemplateDetail) => note;
  const addNote = (patch: Partial<Note> = {}) => {
    const created = { id: String(++nextId), title: "新笔记", revision: 0, notebookId: "11", access: "Owner", ...patch } satisfies Note;
    notes.set(String(created.id), created);
    return created;
  };
  await page.addInitScript(() => localStorage.setItem("notes.workspace.token", "synthetic-browser-template-token"));
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const action = url.pathname.split("/api/")[1];
    const body = route.request().postDataJSON() || {};
    const noteId = url.searchParams.get("id") || body.id;
    let data: unknown = null;
    if (action === "auth:check") data = { id: "1", nickname: "验收成员", roles: [{ name: "member" }] };
    else if (action === "notesWorkspace:bootstrap") data = {
      notebooks: [{ id: "11", ownerId: "1", title: "实验笔记本", isDefault: true, access: "Owner" }],
      views: [], notes: [...notes.values()].map(summary), templates: [...templates.values()].map(summary),
    };
    else if (action === "notesWorkspace:dashboard") data = {
      reminders: reminder ? [{ ...reminder, id: "1", status: "pending" }] : [], recentUploads: [], activities: [],
    };
    else if (action === "notesWorkspace:visit" || action === "notesWorkspace:setState") data = { lastVisitedAt: time() };
    else if (action === "notesWorkspace:get") {
      const note = notes.get(String(noteId));
      if (note) data = { ...note, summary: summary(note) };
    }
    else if (action === "notesWorkspace:create") data = addNote(body);
    else if (action === "notesWorkspace:save") {
      const previous = notes.get(String(noteId));
      if (!previous) return route.fulfill({ status: 404, json: { errors: [{ message: "NOTE_NOT_FOUND" }] } });
      const note = { ...previous, ...body.patch, revision: previous.revision + 1 };
      notes.set(String(noteId), note);
      data = { note: { ...note, summary: summary(note) }, revision: note.revision };
    }
    else if (action === "notesWorkspace:createReminder") {
      reminder = body;
      data = { ...body, id: "1", status: "pending" };
    }
    else if (action === "notesWorkspace:getTemplate") data = templates.get(String(noteId));
    else if (action === "notesWorkspace:createTemplate" || action === "notesWorkspace:duplicateTemplate") {
      const original = body.noteId ? notes.get(String(body.noteId)) : templates.get(String(body.id));
      const template: TemplateDetail = {
        content: original?.content ?? "", contentBlocks: original?.contentBlocks,
        title: original?.title ? original.title + " 副本" : "无标题模板", ...body,
        id: String(++nextId), ownerId: "1", shared: false, updatedAt: time(),
      };
      templates.set(String(template.id), template);
      data = summary(template);
    }
    else if (action === "notesWorkspace:updateTemplate") {
      const previous = templates.get(String(body.id));
      if (!previous || previous.ownerId !== "1") return route.fulfill({ status: 404, json: { errors: [{ message: "TEMPLATE_NOT_FOUND" }] } });
      if (previous.updatedAt !== body.expectedUpdatedAt) return route.fulfill({ status: 409, json: { errors: [{ message: "TEMPLATE_CONFLICT" }] } });
      const template: TemplateDetail = { ...previous, ...body, updatedAt: time() };
      templates.set(String(template.id), template);
      data = summary(template);
    }
    else if (action === "notesWorkspace:deleteTemplate") {
      templates.delete(String(body.id));
      data = { id: body.id };
    }
    else if (action === "notesWorkspace:instantiateTemplate") {
      const template = templates.get(String(body.templateId));
      if (template) data = addNote({ content: template.content, contentBlocks: template.contentBlocks, title: body.title, notebookId: body.notebookId, parentId: body.parentId });
    }
    return route.fulfill({ json: { data } });
  });
  return { notes, templates, reminder: () => reminder };
}

const bodyEditor = (page: Page) => page.locator(".workspace-document:visible .bn-editor");
const actions = (page: Page) => page.getByRole("button", { name: "更多页面操作", exact: true });

test("template lifecycle preserves rich content and explicit destination", async ({ page }) => {
  const state = await setup(page);
  await page.goto("/workspace/#templates");
  await expect(page.getByRole("heading", { name: "技术笔记模板" })).toBeVisible();
  await page.getByRole("button", { name: "新建模板", exact: true }).click();
  const create = page.getByRole("dialog", { name: "新建模板" });
  await create.getByLabel("模板名称").fill("回归实验模板");
  await create.locator(".bn-editor").fill("用于回归实验的模板内容。");
  await create.getByRole("button", { name: "保存模板", exact: true }).click();
  await page.getByRole("button", { name: "预览模板：回归实验模板", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "模板预览" });
  await expect(preview.locator(".bn-editor")).toContainText("用于回归实验的模板内容。");
  await preview.getByRole("button", { name: "编辑模板" }).click();
  const edit = page.getByRole("dialog", { name: "编辑模板" });
  await edit.getByLabel("模板说明").fill("已通过模板说明编辑");
  await edit.getByRole("button", { name: "保存模板", exact: true }).click();
  await expect(preview.getByText("已通过模板说明编辑")).toBeVisible();
  await expect(preview.locator(".bn-editor")).toContainText("用于回归实验的模板内容。");
  await preview.getByRole("button", { name: "复制模板" }).click();
  await page.getByRole("button", { name: "预览模板：回归实验模板 副本", exact: true }).click();
  await preview.getByRole("button", { name: "使用模板" }).click();
  const use = page.getByRole("dialog", { name: "从模板创建笔记" });
  await use.getByLabel("笔记名称").fill("从模板创建的笔记");
  await use.getByRole("combobox", { name: "父页面", exact: true }).selectOption("101");
  await use.getByRole("button", { name: "创建笔记", exact: true }).click();
  await expect(bodyEditor(page)).toContainText("用于回归实验的模板内容。");
  expect([...state.notes.values()].find(note => note.title === "从模板创建的笔记")?.parentId).toBe("101");

  await page.getByRole("button", { name: "模板", exact: true }).click();
  await page.getByRole("button", { name: "预览模板：回归实验模板 副本", exact: true }).click();
  await preview.getByRole("button", { name: "删除模板" }).click();
  await page.getByRole("dialog", { name: "确认删除模板" }).getByRole("button", { name: "删除模板" }).click();
  await expect(page.getByRole("button", { name: "预览模板：回归实验模板 副本", exact: true })).toHaveCount(0);
  expect([...state.notes.values()].some(note => note.title === "从模板创建的笔记")).toBe(true);
});

test("existing shared templates stay usable and note drafts are flushed before copying", async ({ page }) => {
  const state = await setup(page);
  await page.goto("/workspace/#note-101");
  await expect(bodyEditor(page)).toContainText("原始实验正文。");
  await bodyEditor(page).fill("从尚未保存的笔记生成模板。");
  await actions(page).click();
  await page.getByRole("button", { name: "保存为模板", exact: true }).click();
  const fromNote = page.getByRole("dialog", { name: "保存为模板" });
  await fromNote.getByLabel("模板名称").fill("实验副本模板");
  await fromNote.getByRole("button", { name: "保存模板", exact: true }).click();
  await expect(fromNote).toBeHidden();
  expect([...state.templates.values()].find(template => template.title === "实验副本模板")?.content).toContain("从尚未保存的笔记生成模板。");

  await page.getByRole("button", { name: "模板", exact: true }).click();
  await page.getByRole("button", { name: "预览模板：共享文档示例", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "模板预览" });
  await expect(preview.getByRole("button", { name: "使用模板" })).toBeVisible();
  await expect(preview.getByRole("button", { name: "编辑模板" })).toHaveCount(0);
  await expect(preview.getByRole("button", { name: "删除模板" })).toHaveCount(0);
});

test("Markdown imports and exports plain content and the date fields retain calendar semantics", async ({ page }) => {
  const state = await setup(page);
  const input = "## 数据对照\n\n一段纯 Markdown 内容。\n\n- 第一项\n- 第二项\n";
  await page.goto("/workspace/");
  await page.getByRole("button", { name: "更多创建操作", exact: true }).click();
  const chooseFile = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "导入 Markdown", exact: true }).click();
  await (await chooseFile).setFiles({ name: "脱敏实验.md", mimeType: "text/markdown", buffer: Buffer.from(input) });
  await expect(bodyEditor(page)).toContainText("一段纯 Markdown 内容。");
  await actions(page).click();
  const exporting = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出 Markdown", exact: true }).click();
  const downloaded = await exporting;
  expect(downloaded.suggestedFilename()).toBe("脱敏实验.md");
  expect(await readFile((await downloaded.path())!, "utf8")).toBe(input);

  await page.getByRole("button", { name: "页面属性", exact: true }).click();
  await page.getByLabel("开始日期", { exact: true }).fill("2026-12-01");
  const note = [...state.notes.values()].find(candidate => candidate.title === "脱敏实验");
  await expect.poll(() => state.notes.get(String(note?.id))?.startDate).toBe("2026-12-01");
  await page.getByRole("button", { name: "清除开始日期" }).click();
  await expect.poll(() => state.notes.get(String(note?.id))?.startDate).toBeNull();
  await page.getByLabel("提醒时间", { exact: true }).fill("2026-12-02T08:30");
  await page.getByRole("button", { name: "添加", exact: true }).click();
  await expect.poll(() => Boolean(state.reminder()?.dueAt)).toBe(true);
});
