"use client";

import { useEffect, useRef, useState } from "react";
import type { Choice } from "@/profile-sections";

interface Props {
  id: string;
  options: readonly Choice[];
  value: readonly string[];
  placeholder: string;
  max: number;
  /** Shows the picks as a list that can be reordered, most wanted first. */
  ranked?: boolean;
  invalid?: boolean;
  describedBy?: string;
  onEdit?: () => void;
}

/** A dropdown that takes several answers. The page sends ids, in the order they were picked. */
export function ChoiceField({ id, options, value, placeholder, max, ranked, invalid, describedBy, onEdit }: Props) {
  const [picked, setPicked] = useState<readonly string[]>(value);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => !root.current?.contains(event.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  const change = (next: readonly string[]) => {
    setPicked(next);
    onEdit?.();
  };
  const toggle = (option: string) => change(picked.includes(option) ? picked.filter((p) => p !== option) : [...picked, option]);
  const moveUp = (index: number) => change(picked.with(index - 1, picked[index]!).with(index, picked[index - 1]!));

  const labelOf = (option: string) => options.find((o) => o.id === option)?.label ?? option;
  const groups = [...new Set(options.map((o) => o.group))];
  const isFull = picked.length >= max;

  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        setOpen(false);
        button.current?.focus();
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      {picked.map((option) => (
        <input key={option} type="hidden" name={id} value={option} />
      ))}
      <button
        ref={button}
        id={id}
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        onClick={() => setOpen(!open)}
        className="input flex items-center justify-between gap-3 text-left"
      >
        <span className={picked.length && !ranked ? "" : "text-muted"}>
          {picked.length && !ranked ? picked.map(labelOf).join(", ") : placeholder}
        </span>
        <svg aria-hidden viewBox="0 0 12 12" className={`text-muted size-3 shrink-0 ${open ? "rotate-180" : ""}`}>
          <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && (
        <div id={`${id}-options`} className="panel absolute inset-x-0 z-20 mt-1 max-h-80 overflow-y-auto p-2 shadow-lg">
          {isFull && <p className="text-muted px-2 pt-1 pb-2 text-sm">That&apos;s the most you can pick. Untick one to swap it.</p>}
          {groups.map((group) => (
            <fieldset key={group ?? ""} className="mb-1">
              {group && <legend className="text-muted px-2 pt-2 pb-1 text-sm">{group}</legend>}
              {options
                .filter((o) => o.group === group)
                .map((o) => (
                  <label key={o.id} className="hover:bg-sunken flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2">
                    <input
                      type="checkbox"
                      checked={picked.includes(o.id)}
                      disabled={isFull && !picked.includes(o.id)}
                      onChange={() => toggle(o.id)}
                      className="accent-ink size-4"
                    />
                    {o.label}
                  </label>
                ))}
            </fieldset>
          ))}
        </div>
      )}

      {ranked && picked.length > 0 && (
        <ol className="border-rule divide-rule mt-2 divide-y rounded-lg border">
          {picked.map((option, index) => (
            <li key={option} className="flex min-h-11 items-center gap-1 pl-3">
              <span className="text-muted w-5 text-sm tabular-nums">{index + 1}</span>
              <span className="min-w-0 flex-1">{labelOf(option)}</span>
              {index > 0 && (
                <button type="button" className="text-muted hover:text-ink min-h-11 px-2 text-sm" onClick={() => moveUp(index)}>
                  Move up<span className="sr-only"> {labelOf(option)}</span>
                </button>
              )}
              <button type="button" className="text-muted hover:text-ink min-h-11 px-3 text-sm" onClick={() => toggle(option)}>
                Remove<span className="sr-only"> {labelOf(option)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
