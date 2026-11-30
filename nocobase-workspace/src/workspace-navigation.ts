import { useEffect, type RefObject } from "react";
import type { Note, Notebook } from "./api";

export function orderWorkspaceTabs<T extends { pinned?: boolean }>(tabs: readonly T[]) {
  return [...tabs.filter(tab => tab.pinned), ...tabs.filter(tab => !tab.pinned)];
}

export function notebookNoteCounts(notes: readonly Note[], notebooks: readonly Notebook[]) {
  const parents = new Map(notebooks.map(book => [String(book.id), book.parentId]));
  const counts = new Map<string, number>();
  for (const note of notes) {
    if (note.deletedAt) continue;
    const seen = new Set<string>();
    let id = String(note.notebookId ?? "");
    while (id && parents.has(id) && !seen.has(id)) {
      seen.add(id);
      counts.set(id, (counts.get(id) ?? 0) + 1);
      id = String(parents.get(id) ?? "");
    }
  }
  return counts;
}

type ScrollPosition = { top: number; blockId?: string; offset?: number };
const blockSelector = '[data-node-type="blockContainer"][data-id]';

function readScrollPositions(key: string): Record<string, ScrollPosition> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) || "{}");
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored).flatMap(([id, value]) => {
      if (typeof value === "number" && Number.isFinite(value) && value > 0) return [[id, { top: value }]];
      if (!value || typeof value !== "object" || !Number.isFinite(value.top) || value.top <= 0) return [];
      const position: ScrollPosition = { top: value.top };
      if (typeof value.blockId === "string" && Number.isFinite(value.offset)) {
        position.blockId = value.blockId;
        position.offset = value.offset;
      }
      return [[id, position]];
    }));
  } catch {
    return {};
  }
}

function readDocumentPosition(root: HTMLElement): ScrollPosition {
  const position: ScrollPosition = { top: root.scrollTop };
  if (!position.top) return position;
  const rect = root.getBoundingClientRect();
  const block = document.elementFromPoint(rect.left + rect.width / 2, rect.top + 2)?.closest<HTMLElement>(blockSelector);
  if (!block?.dataset.id || !root.contains(block)) return position;
  return { ...position, blockId: block.dataset.id, offset: rect.top - block.getBoundingClientRect().top };
}

export function useDocumentScroll(rootRef: RefObject<HTMLElement>, userId: Note["id"], noteId: Note["id"], active: boolean) {
  useEffect(() => {
    const root = rootRef.current;
    if (!active || !root) return;
    const key = "notes.workspace.scroll." + userId;
    const id = String(noteId);
    const saved = readScrollPositions(key)[id];
    let timer = 0;
    let last = saved ?? { top: 0 };
    let changed = false;
    let restoreFrame = requestAnimationFrame(() => {
      if (saved) {
        const anchor = saved.blockId && root.querySelector<HTMLElement>(blockSelector + '[data-id="' + CSS.escape(saved.blockId) + '"]');
        const adjusted = anchor
          ? root.scrollTop + anchor.getBoundingClientRect().top - root.getBoundingClientRect().top + (saved.offset ?? 0)
          : saved.top;
        root.scrollTop = Math.max(0, Math.min(adjusted, root.scrollHeight - root.clientHeight));
      }
      last = readDocumentPosition(root);
      restoreFrame = 0;
    });

    const persist = () => {
      clearTimeout(timer);
      if (!changed) return;
      const positions = readScrollPositions(key);
      const remaining = Object.entries(positions).filter(([otherId]) => otherId !== id);
      // Store positions and block identifiers without storing document text.
      const recent = Object.fromEntries(remaining.slice(-47));
      if (last.top > 0) recent[id] = last;
      try { localStorage.setItem(key, JSON.stringify(recent)); } catch { /* Storage can be unavailable. */ }
      changed = false;
    };
    const onScroll = () => {
      if (restoreFrame || root.clientHeight === 0) return;
      last = readDocumentPosition(root);
      changed = true;
      clearTimeout(timer);
      timer = window.setTimeout(persist, 250);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", persist);
    return () => {
      cancelAnimationFrame(restoreFrame);
      root.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", persist);
      persist();
    };
  }, [rootRef, userId, noteId, active]);
}
