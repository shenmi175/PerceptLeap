import { expect, test, type Locator, type Page } from "@playwright/test";

const reviewer = { id: "clipping-tests", nickname: "界面验收", roles: [{ name: "admin" }] };
const pages = Array.from({ length: 12 }, (_, index) => ({
  id: String(index + 1), title: "布局样本 " + (index + 1), notebookId: "7", revision: 1, access: "Owner",
}));

async function mockWorkspace(page: Page) {
  await page.addInitScript(({ id, openTabs }) => {
    localStorage.setItem("notes.workspace.token", "synthetic-layout-fixture");
    localStorage.setItem("notes.workspace.ui.v1." + id, JSON.stringify({ theme: "dark", leftOpen: true }));
    localStorage.setItem("notes.workspace.ui.v1." + id + ".tabs", JSON.stringify(openTabs));
  }, { id: reviewer.id, openTabs: pages.map(({ id }) => ({ id })) });
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const action = url.pathname.slice(5);
    const note = pages.find(candidate => candidate.id === url.searchParams.get("id")) || pages[0];
    const details = { ...note, summary: note, content: "用于检查布局的合成正文。" };
    const responses: Record<string, unknown> = {
      "auth:check": reviewer,
      "notesWorkspace:bootstrap": { notes: pages, notebooks: [{ id: "7", title: "审查目录", access: "Owner" }], views: [], templates: [] },
      "notesWorkspace:dashboard": { reminders: [], recentUploads: [], activities: [] },
      "notesWorkspace:get": details,
      "notesWorkspace:visit": {},
      "notesWorkspace:adminOverview": {
        metrics: { total: 12, draft: 1, pending: 1, done: 2, month: 2 }, tags: [], types: [], statuses: [],
        activities: [], users: [reviewer], views: [],
      },
      "notesWorkspace:adminList": { rows: pages, total: 12, page: 1, pageSize: 12, totalPage: 1 },
    };
    return route.fulfill({ status: action in responses ? 200 : 404, json: { data: responses[action] ?? null } });
  });
}

async function fitsViewport(element: Locator) {
  return element.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return bounds.left >= -1 && bounds.top >= -1 && bounds.right <= innerWidth + 1 && bounds.bottom <= innerHeight + 1;
  });
}

async function pointerCanReach(element: Locator) {
  return element.evaluate(node => {
    const { left, top, width, height } = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });
}

test("tab actions stay reachable when an open workspace gets narrower or shorter", async ({ page }) => {
  await mockWorkspace(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/workspace/#note-12");
  const active = page.getByRole("tab", { name: "布局样本 12", exact: true });
  await expect(active).toHaveAttribute("aria-selected", "true");
  await active.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "标签页操作" });
  await expect(menu).toBeVisible();
  await page.setViewportSize({ width: 390, height: 160 });
  await expect.poll(() => fitsViewport(menu)).toBe(true);
  const last = menu.getByRole("menuitem", { name: "关闭其他标签页" });
  await page.keyboard.press("End");
  await expect(last).toBeFocused();
  await expect.poll(() => pointerCanReach(last)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(active).toBeFocused();
  await expect.poll(() => pointerCanReach(active)).toBe(true);
});

test("the account menu scrolls inside a short viewport and keeps both endpoints reachable", async ({ page }) => {
  await mockWorkspace(page);
  await page.setViewportSize({ width: 320, height: 185 });
  await page.goto("/workspace/");
  await page.getByRole("button", { name: "切换导航栏", exact: true }).click();
  await page.getByRole("button", { name: "账户菜单", exact: true }).click();
  const menu = page.locator(".workspace-account-menu");
  await expect.poll(() => fitsViewport(menu)).toBe(true);
  const first = menu.getByRole("button", { name: "浅色模式" });
  await expect.poll(() => pointerCanReach(first)).toBe(true);
  const last = menu.getByRole("button", { name: "退出登录" });
  await last.scrollIntoViewIfNeeded();
  await expect.poll(() => pointerCanReach(last)).toBe(true);
});

test("the phone admin view keeps filters, pagination and short create dialog usable", async ({ page }) => {
  await mockWorkspace(page);
  await page.setViewportSize({ width: 320, height: 340 });
  await page.goto("/workspace/admin/");
  await expect(page.getByText("全部笔记", { exact: true }).first()).toBeVisible();
  const advanced = page.locator(".admin-advanced");
  await expect(advanced).toBeHidden();
  await page.getByRole("button", { name: /更多筛选/ }).click();
  await expect(advanced).toBeVisible();
  await page.getByRole("button", { name: "关闭高级筛选" }).click();
  await expect(advanced).toBeHidden();
  const perPage = page.locator(".admin-pagination select");
  await perPage.scrollIntoViewIfNeeded();
  await expect.poll(() => pointerCanReach(perPage)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await page.setViewportSize({ width: 320, height: 230 });
  const create = page.getByRole("button", { name: "新建笔记", exact: true });
  await create.click();
  const dialog = page.getByRole("dialog", { name: "新建笔记", exact: true });
  await expect.poll(() => fitsViewport(dialog)).toBe(true);
  const submit = dialog.getByRole("button", { name: "创建", exact: true });
  await submit.scrollIntoViewIfNeeded();
  await expect.poll(() => pointerCanReach(submit)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(create).toBeFocused();
});
