import type { PartialBlock } from "@blocknote/core";
import fixtureImage from "./fixture-image.png";

export const probeBlocks: PartialBlock[] = [
  {
    id: "probe-heading",
    type: "heading",
    content: "移动端编辑验证",
    props: { level: 1 },
  },
  {
    id: "probe-intro",
    type: "paragraph",
    content: [
      { type: "text", text: "在这里输入中文，测试组合输入和选区。", styles: {} },
      {
        type: "link",
        href: "https://example.com/reference",
        content: [{ type: "text", text: "参考链接", styles: {} }],
      },
    ],
  },
  {
    id: "probe-check",
    type: "checkListItem",
    props: { checked: true },
    content: "验证待办状态和嵌套列表",
    children: [{ id: "probe-child", type: "bulletListItem", content: "保留子块 ID" }],
  },
  {
    id: "probe-code",
    type: "codeBlock",
    props: { language: "typescript" },
    content: "const message = '保留代码块与语言';\nconsole.log(message);",
  },
  {
    id: "probe-table",
    type: "table",
    content: {
      type: "tableContent",
      columnWidths: [160, 170, 175, 180],
      rows: [
        { cells: ["验证场景", "当前状态", "输入方式", "备注"] },
        { cells: ["表格编辑", "待确认", "触摸与软键盘", "左右滑动查看宽表"] },
        { cells: ["内容往返", "待确认", "本地草稿", "保留原始列宽和单元格"] },
      ],
    },
  },
  {
    id: "probe-file",
    type: "file",
    props: {
      name: "PerceptLeap/项目资料/归档/移动端编辑器/发布验证/移动客户端兼容性与输入法测试记录-2026年11月.pdf",
      url: "/api/notesWorkspace:download?noteId=fixture&id=1&download=0",
    },
  },
  {
    id: "probe-image",
    type: "image",
    props: {
      name: "fixture-image.png",
      url: fixtureImage,
      caption: "本地测试图片",
      previewWidth: 260,
    },
  },
];

export function longDocument(): PartialBlock[] {
  const paragraphs: PartialBlock[] = Array.from({ length: 300 }, (_, index) => ({
    id: "probe-line-" + (index + 1),
    type: "paragraph",
    content: "第 " + (index + 1) + " 段。检查长文档滑动、光标定位和内容更新。",
  }));
  return [...probeBlocks, ...paragraphs];
}
