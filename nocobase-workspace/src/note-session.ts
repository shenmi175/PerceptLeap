import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, NoteConflictError, type Note } from "./api";

export type SaveStatus = "saved" | "dirty" | "saving" | "error" | "conflict";

export interface NoteSession {
  hasWork: () => boolean;
  flush: () => Promise<boolean>;
  enqueue: (patch: Partial<Note>) => void;
  revision: () => number;
  confirmedNote: () => Note;
}

export function useNoteSession(note: Note, onSaved: (note: Note) => void, preparePatch?: (patch: Partial<Note>) => Partial<Note>) {
  const current = useRef(note);
  const pending = useRef<Partial<Note>>({});
  const inFlight = useRef<Promise<boolean> | null>(null);
  const conflictRef = useRef<NoteConflictError | null>(null);
  const timer = useRef<number>();
  const retryCount = useRef(0);
  const mounted = useRef(false);
  const prepare = useRef(preparePatch);
  prepare.current = preparePatch;
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [conflict, setConflict] = useState<NoteConflictError | null>(null);

  useEffect(() => {
    if (note.revision >= current.current.revision) current.current = note;
  }, [note]);

  const flush = useCallback(async function flushDraft(force = false): Promise<boolean> {
    clearTimeout(timer.current);
    if (inFlight.current) return inFlight.current;
    if (conflictRef.current && !force) return false;
    if (!Object.keys(pending.current).length) return true;

    const write = async () => {
      let expected = force ? conflictRef.current?.latestRevision : undefined;
      while (Object.keys(pending.current).length) {
        const patch = pending.current;
        pending.current = {};
        setStatus("saving");
        try {
          const payload = prepare.current?.(patch) ?? patch;
          const result = await api.saveNote(current.current.id, expected ?? current.current.revision, payload, { force });
          current.current = { ...current.current, ...payload, ...result.note, revision: result.revision };
          onSaved(current.current);
          expected = undefined;
          force = false;
          retryCount.current = 0;
          conflictRef.current = null;
          setConflict(null);
        } catch (error) {
          pending.current = { ...patch, ...pending.current };
          if (error instanceof NoteConflictError) {
            conflictRef.current = error;
            setConflict(error);
            setStatus("conflict");
          } else {
            setStatus(conflictRef.current ? "conflict" : "error");
            const retryable = !(error instanceof ApiError) || error.status >= 500 || error.status === 429;
            if (!conflictRef.current && retryable && mounted.current && retryCount.current < 2) {
              retryCount.current += 1;
              timer.current = window.setTimeout(() => void flushDraft(), 1000 * 2 ** retryCount.current);
            }
          }
          return false;
        }
      }
      setStatus("saved");
      return true;
    };

    const operation = write();
    inFlight.current = operation;
    try {
      return await operation;
    } finally {
      inFlight.current = null;
    }
  }, [onSaved]);

  const enqueue = useCallback((patch: Partial<Note>) => {
    pending.current = { ...pending.current, ...patch };
    if (conflictRef.current || inFlight.current) return;
    setStatus("dirty");
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 750);
  }, [flush]);

  const hasWork = useCallback(() => Boolean(inFlight.current || Object.keys(pending.current).length), []);
  const draft = useCallback(() => pending.current, []);

  const reset = useCallback((next: Note) => {
    clearTimeout(timer.current);
    pending.current = {};
    current.current = next;
    conflictRef.current = null;
    retryCount.current = 0;
    setConflict(null);
    setStatus("saved");
    onSaved(next);
  }, [onSaved]);

  useEffect(() => {
    mounted.current = true;
    const resume = () => { retryCount.current = 0; void flush(); };
    window.addEventListener("online", resume);
    if (Object.keys(pending.current).length && !inFlight.current && !conflictRef.current) {
      timer.current = window.setTimeout(() => void flush(), 750);
    }
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
      window.removeEventListener("online", resume);
    };
  }, [flush]);

  return { current, status, conflict, enqueue, flush, reset, hasWork, draft };
}
