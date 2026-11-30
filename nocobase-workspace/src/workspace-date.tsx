import { useId, useRef } from "react";
import { CloseIcon } from "./icons";
import "./workspace-date.css";

function twoDigits(value: number) { return String(value).padStart(2, "0"); }

export function localCalendarDate(date: Date = new Date()) {
  return `${String(date.getFullYear()).padStart(4, "0")}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
}

export function inputDate(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const iso = date.toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : localCalendarDate(date);
}

export function reminderIso(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) ||
    `${localCalendarDate(date)}T${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}` !== value) return undefined;
  return date.toISOString();
}

export function DateControl({ label, type = "date", value, disabled, onChange }: {
  label: string; type?: "date" | "datetime-local"; value: string; disabled?: boolean; onChange: (value: string) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return <div className={"workspace-date-field" + (type === "date" ? " property-row" : "")}>
    <label htmlFor={id}>{label}</label><div className="workspace-date-input">
      <input ref={input} id={id} type={type} lang="zh-CN" value={value} disabled={disabled} onChange={event => {
        if (!event.currentTarget.validity.badInput) onChange(event.currentTarget.value);
      }} />
      {value && !disabled && <button type="button" className="icon-button" title={"清除" + label} aria-label={"清除" + label}
        onClick={() => { onChange(""); input.current?.focus(); }}><CloseIcon /></button>}
    </div>
  </div>;
}
