import { useEffect, useRef, type ReactNode, type RefObject } from "react";

export function WorkspaceDialog({ label, children, onClose, className = "" }: {
  label: string;
  children: ReactNode;
  onClose?: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected && !document.querySelector("dialog[open]")) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);
  return <dialog
    ref={ref}
    aria-label={label}
    className={`workspace-dialog ${className}`}
    onCancel={(event) => { event.preventDefault(); onClose?.(); }}
    onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose?.();
    }}
  >{children}</dialog>;
}

export function useMenuDismiss(ref: RefObject<HTMLElement>, open: boolean, onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) closeRef.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      closeRef.current();
      if (ref.current?.contains(document.activeElement)) {
        event.preventDefault();
        event.stopPropagation();
        ref.current.querySelector<HTMLElement>("[aria-expanded]")?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, ref]);
}
