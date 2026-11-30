import { expect, test, type Page } from "@playwright/test";
import type { Note, Notebook } from "../src/api";

const currentTime = "2026-11-30T07:30:00Z";
const longTitle = "通过多种模型实验的部署、数据准备、验收流程与例外情况的完整记录";
const ordinary = "实验说明";
const authorized = "共享模型评估";
const notebooks: Notebook[] = [
  { id: "41", title: "实验手册", access: "Owner", isDefault: true },
  { id: "42", title: "评估数据", parentId: "41", access: "Owner" },
  { id: "43", title: "部署指南", access: "Owner" },
];

function makeNote(id: number, title: string, patch: Partial<Note> = {}): Note {
  return {
    id: String(id), title, notebookId: "41", revision: 1, updatedAt: currentTime,
    access: "Owner", sharing: { kind: "private" }, excerpt: "这是合成验收样本。",
    content: "这是合成验收样本。", ...patch,
  };
}

async function mockNavigation(page: Page, additionalNotes = 65) {
  const notes = [
    makeNote(1, longTitle, {
      contentBlocks: Array.from({ length: 110 }, (_, index) => ({
        id: "section-" + index, type: "paragraph", content: "文档可滚动部分 " + (index + 1),
      })),
    }),
    makeNote(2, ordinary, { userState: { lastVisitedAt: "2026-11-29T03:42:00Z" } }),
    makeNote(3, authorized, {
      notebookId: "42", access: "Editor", ownerId: "9",
      sharing: { kind: "incoming", sourceName: "实验协作者" }, userState: { lastVisitedAt: "2026-11-30T03:21:00Z" },
    }),
    makeNote(4, "我的共享实验", {
      notebookId: "42", sharing: { kind: "outgoing", collaborators: [{ id: "9", name: "实验协作者" }], collaboratorCount: 2 },
      userState: { favorite: true },
    }),
    makeNote(5, "管理员可见项目", { sharing: { kind: "none" } }),
    ...Array.from({ length: additionalNotes }, (_, index) => makeNote(100 + index, "环境验收记录 " + (index + 1), { notebookId: "42" })),
  ];
  const visits: string[] = [];
  const favoriteWrites: Array<{ id: string; favorite: boolean }> = [];
  await page.clock.setFixedTime(new Date(currentTime));
  await page.addInitScript(() => {
    localStorage.setItem("notes.workspace.token", "synthetic-navigation-token");
    const key = "notes.workspace.ui.v1.navigation-test";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ leftOpen: true, theme: "dark" }));
  });
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const action = url.pathname.split("/api/")[1];
    const summarize = ({ content: _body, contentBlocks: _blocks, ...note }: Note) => note;
    let data: unknown;
    if (action === "auth:check") data = { id: "navigation-test", username: "internal-account", roles: [{ name: "member" }] };
    else if (action === "notesWorkspace:bootstrap") data = { notes: notes.map(summarize), notebooks, views: [], templates: [] };
    else if (action === "notesWorkspace:dashboard") data = {
      reminders: [], recentUploads: [],
      activities: [
        { id: "a1", noteId: "2", title: ordinary, kind: "updated", actorId: "9", actor: { id: "9", nickname: "实验协作者" }, createdAt: currentTime },
        { id: "a2", noteId: "2", title: ordinary, kind: "updated", actorId: "9", actor: { id: "9", nickname: "实验协作者" }, createdAt: "2026-11-30T07:29:00Z" },
      ],
    };
    else if (action === "notesWorkspace:get") {
      const note = notes.find(item => String(item.id) === url.searchParams.get("id"));
      if (!note) return route.fulfill({ status: 404, json: { data: null } });
      data = { ...note, summary: summarize(note) };
    } else if (action === "notesWorkspace:visit" || action === "notesWorkspace:setState") {
      const { noteId, favorite, expanded } = route.request().postDataJSON();
      const note = notes.find(item => String(item.id) === String(noteId));
      if (!note) return route.fulfill({ status: 404, json: { data: null } });
      if (action === "notesWorkspace:visit") {
        visits.push(String(noteId));
        note.userState = { ...note.userState, lastVisitedAt: currentTime };
      } else {
        if (favorite !== undefined) favoriteWrites.push({ id: String(noteId), favorite });
        note.userState = { ...note.userState, ...(favorite !== undefined ? { favorite } : {}), ...(expanded !== undefined ? { expanded } : {}) };
      }
      data = note.userState;
    } else return route.fulfill({ status: 404, json: { data: null } });
    return route.fulfill({ json: { data } });
  });
  return { visits, favoriteWrites };
}

test.use({ viewport: { width: 1440, height: 750 }, timezoneId: "Asia/Shanghai" });

test("recent, favorites, and shared use activity and authorization appropriate to their scope", async ({ page }) => {
  const { visits, favoriteWrites } = await mockNavigation(page);
  await page.goto("/workspace/");
  const common = page.getByRole("navigation", { name: "常用入口" });
  await common.getByRole("button", { name: "最近访问" }).click();
  const activeList = page.locator(".library-page");
  await expect(activeList.getByRole("heading", { name: "昨天" })).toBeVisible();
  await expect(activeList.getByRole("heading", { name: "今天" })).toBeVisible();
  await expect(activeList.locator("time").first()).toHaveText("11:21");
  await expect(activeList.getByRole("button", { name: "新建页面" })).toHaveCount(0);
  await expect(activeList.getByRole("button", { name: "更多视图" })).toHaveCount(0);
  await activeList.getByRole("button", { name: ordinary, exact: true }).click();
  await expect(page.getByRole("textbox", { name: "页面标题" })).toHaveValue(ordinary);
  await expect.poll(() => visits).toEqual(["2"]);
  await common.getByRole("button", { name: "最近访问" }).click();
  await expect(activeList.getByRole("heading", { name: "昨天" })).toHaveCount(0);
  await expect(activeList.locator("time").first()).toHaveText("15:30");

  await common.getByRole("button", { name: "收藏" }).click();
  await activeList.getByRole("button", { name: "添加收藏" }).click();
  const picker = page.getByRole("dialog", { name: "添加收藏" });
  await picker.getByRole("searchbox").fill(ordinary);
  await picker.getByRole("button", { name: ordinary, exact: true }).click();
  await expect(picker).toHaveCount(0);
  await activeList.getByRole("combobox", { name: "收藏排序" }).selectOption("visited");
  await expect(activeList.locator(".library-list-open").first()).toHaveAccessibleName(ordinary);
  await activeList.getByRole("button", { name: "取消收藏：" + ordinary }).click();
  await expect(activeList.getByRole("button", { name: ordinary, exact: true })).toHaveCount(0);
  expect(favoriteWrites).toEqual([{ id: "2", favorite: true }, { id: "2", favorite: false }]);

  const range = page.getByRole("navigation", { name: "工作区范围" });
  await range.getByRole("button", { name: "共享" }).click();
  await expect(activeList.getByText("共享者 实验协作者 · 可编辑")).toBeVisible();
  await activeList.getByRole("button", { name: "我共享的", exact: true }).click();
  await expect(activeList.getByText("2 位协作者 · 实验协作者 · 可管理")).toBeVisible();
  await expect(activeList.getByRole("button", { name: authorized, exact: true })).toHaveCount(0);
  await range.getByRole("button", { name: "私人" }).click();
  await expect(activeList.getByRole("button", { name: ordinary, exact: true })).toBeVisible();
  await expect(activeList.getByRole("button", { name: "管理员可见项目", exact: true })).toHaveCount(0);
  await expect(activeList.getByRole("button", { name: "我的共享实验", exact: true })).toHaveCount(0);
});

test("workbench pins survive reopening and sidebar chrome stays fixed around the tree", async ({ page }) => {
  await mockNavigation(page);
  await page.goto("/workspace/");
  await expect(page.getByRole("heading", { name: "你好，成员" })).toBeVisible();
  const activity = page.locator("#workbench-activities");
  await expect(activity.locator("li")).toHaveCount(1);
  await expect(page.locator(".workbench-resume li")).toHaveCount(3);
  const sidebar = page.getByRole("complementary", { name: "知识库导航" });
  const tree = sidebar.locator(".workspace-sidebar-scroll");
  await expect(tree.locator(".notebook-title").filter({ hasText: "实验手册" }).locator("small")).toHaveText("70");
  const nav = sidebar.getByRole("navigation", { name: "常用入口" });
  const account = sidebar.getByRole("button", { name: "账户菜单" });
  const navBefore = await nav.boundingBox();
  const accountBefore = await account.boundingBox();
  await tree.evaluate(node => { node.scrollTop = 1100; });
  expect(await tree.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  expect((await nav.boundingBox())?.y).toBe(navBefore?.y);
  expect((await account.boundingBox())?.y).toBe(accountBefore?.y);
  await page.getByRole("button", { name: "管理固定" }).click();
  const pins = page.getByRole("dialog", { name: "固定常用知识库" });
  await pins.getByRole("checkbox", { name: "部署指南" }).check();
  await pins.getByRole("button", { name: "完成" }).click();
  await page.reload();
  await expect(page.locator(".workbench-books li").first()).toContainText("部署指南");
  await expect(page.locator(".workbench-books li").first()).toContainText("已固定");
  await sidebar.getByRole("button", { name: "折叠 实验手册", exact: true }).click();
  await page.reload();
  await expect(sidebar.getByRole("button", { name: "展开 实验手册", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 600 });
  await page.getByRole("button", { name: "切换导航栏", exact: true }).click();
  await expect(account).toBeVisible();
  expect(await tree.evaluate(node => node.clientHeight)).toBeGreaterThan(100);
});

test("long tabs use available space, follow pinned order, and restore document scroll", async ({ page }) => {
  await mockNavigation(page);
  await page.goto("/workspace/#note-1");
  const tabStrip = page.getByRole("tablist", { name: "已打开的文档" });
  const longTab = tabStrip.getByRole("tab", { name: longTitle });
  await expect(longTab).toHaveAttribute("aria-selected", "true");
  const title = longTab.locator(".pl-tab-title");
  expect(await title.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  const documentScroll = page.locator("#workspace-document-1 .document-scroll");
  await documentScroll.evaluate(node => { node.scrollTop = 1350; });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("notes.workspace.scroll.navigation-test") || "{}")["1"]?.top)).toBe(1350);
  await page.reload();
  await expect(longTab).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => documentScroll.evaluate(node => node.scrollTop)).toBe(1350);
  const firstBlockInView = () => documentScroll.evaluate(node => {
    const start = node.getBoundingClientRect().top;
    return [...node.querySelectorAll('[data-node-type="blockContainer"]')]
      .find(block => block.getBoundingClientRect().bottom > start + 1)?.getAttribute("data-id");
  });
  const lastBlock = await firstBlockInView();

  const tree = page.locator(".note-tree");
  await tree.getByRole("button", { name: ordinary, exact: true }).click();
  await expect(tabStrip.getByRole("tab", { name: ordinary })).toHaveAttribute("aria-selected", "true");
  await tree.getByRole("button", { name: authorized, exact: true }).click();
  await expect(tabStrip.getByRole("tab", { name: authorized })).toHaveAttribute("aria-selected", "true");
  await tabStrip.getByRole("tab", { name: authorized }).press("Shift+F10");
  await page.getByRole("menuitem", { name: "固定标签页", exact: true }).click();
  await expect(tabStrip.getByRole("tab").first()).toHaveAccessibleName(authorized);
  await longTab.press("Shift+F10");
  await page.getByRole("menuitem", { name: "右移标签页", exact: true }).click();
  await expect(tabStrip.getByRole("tab").last()).toHaveAccessibleName(longTitle);
  await tabStrip.getByRole("tab", { name: authorized }).press("Shift+F10");
  await page.getByRole("menuitem", { name: "关闭标签页", exact: true }).click();
  await expect(tabStrip.getByRole("tab", { name: ordinary })).toHaveAttribute("aria-selected", "true");
  await tree.getByRole("button", { name: "我的共享实验", exact: true }).click();
  await expect(tabStrip.getByRole("tab", { name: "我的共享实验" })).toHaveAttribute("aria-selected", "true");
  await tree.getByRole("button", { name: "环境验收记录 1", exact: true }).click();
  await expect(tabStrip.getByRole("tab", { name: "环境验收记录 1" })).toHaveAttribute("aria-selected", "true");
  await page.setViewportSize({ width: 390, height: 600 });
  expect(await tabStrip.evaluate(node => node.scrollWidth - node.clientWidth)).toBeGreaterThan(0);
  await longTab.click();
  await expect(longTab).toHaveAttribute("aria-selected", "true");
  await expect.poll(firstBlockInView).toBe(lastBlock);
});


test("large folders and lists load batches while selected pages and totals stay correct", async ({ page }) => {
  await mockNavigation(page, 180);
  await page.goto("/workspace/");
  await page.getByRole("navigation", { name: "常用入口" }).getByRole("button", { name: "全部页面" }).click();
  const library = page.locator(".library-page");
  await expect(library.getByText("185 个页面", { exact: true })).toBeVisible();
  await expect(library.locator(".library-list-row")).toHaveCount(80);
  await library.getByRole("button", { name: /显示更多/ }).click();
  await expect(library.locator(".library-list-row")).toHaveCount(160);
  await library.getByRole("searchbox", { name: "筛选页面" }).fill("记录 180");
  await expect(library.locator(".library-list-row")).toHaveCount(1);
  await library.getByRole("button", { name: "环境验收记录 180", exact: true }).click();
  await expect(page.locator(".title-input:visible")).toHaveValue("环境验收记录 180");
  const tree = page.locator(".note-tree");
  await expect(tree.locator('.tree-page[aria-current="page"]')).toHaveText("环境验收记录 180");
  expect(await tree.locator(".tree-page").count()).toBeLessThan(100);
  await tree.getByRole("button", { name: /显示更多笔记/ }).click();
  expect(await tree.locator(".tree-page").count()).toBeGreaterThan(150);
});

test("directory menus remain usable at the scroll boundary on desktop and mobile", async ({ page }) => {
  await mockNavigation(page);
  await page.goto("/workspace/");
  const sidebar = page.getByRole("complementary", { name: "知识库导航" });
  const region = sidebar.locator(".workspace-sidebar-scroll");
  const label = "环境验收记录 25";
  const note = sidebar.getByRole("button", { name: label, exact: true });
  const trigger = sidebar.getByRole("button", { name: "更多：" + label });
  const menu = page.getByRole("menu", { name: label + "的操作", exact: true });

  for (const viewport of [{ width: 1440, height: 680 }, { width: 390, height: 590 }]) {
    await page.setViewportSize(viewport);
    if (viewport.width < 1100) await page.getByRole("button", { name: "切换导航栏", exact: true }).click();
    await note.evaluate(async (element) => {
      const region = element.closest(".workspace-sidebar-scroll")!;
      region.scrollTop += element.getBoundingClientRect().bottom - region.getBoundingClientRect().bottom + 5;
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    });
    await trigger.click();
    await expect(menu).toBeVisible();
    await expect.poll(() => menu.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.width >= 140 && bounds.left >= 0 && bounds.right <= innerWidth &&
        bounds.top >= 0 && bounds.bottom <= innerHeight &&
        Array.from(element.querySelectorAll("[role=menuitem]")).every((item) => {
          const rect = item.getBoundingClientRect();
          return item.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
        });
    })).toBe(true);
    await expect(menu.getByRole("menuitem", { name: "重命名" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "新建子页面" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();

    await note.focus();
    await note.press("Shift+F10");
    await expect(menu).toBeVisible();
    await region.evaluate(element => { element.scrollTop += 80; });
    await expect(menu).toBeHidden();
  }
});

test("short sidebars keep both the directory and the account reachable", async ({ page }) => {
  await mockNavigation(page);
  await page.goto("/workspace/");
  const sidebar = page.getByRole("complementary", { name: "知识库导航" });
  for (const viewport of [{ width: 1440, height: 290 }, { width: 320, height: 185 }]) {
    await page.setViewportSize(viewport);
    if (viewport.width < 1100) await page.getByRole("button", { name: "切换导航栏", exact: true }).click();

    expect(await sidebar.locator(".workspace-sidebar-scroll").evaluate(element => element.clientHeight)).toBeGreaterThanOrEqual(90);
    const note = sidebar.getByRole("button", { name: "环境验收记录 25", exact: true });
    await note.scrollIntoViewIfNeeded();
    await expect(note).toBeInViewport({ ratio: 1 });
    const account = sidebar.getByRole("button", { name: "账户菜单", exact: true });
    await account.scrollIntoViewIfNeeded();
    await expect(account).toBeInViewport({ ratio: 1 });
  }
});
