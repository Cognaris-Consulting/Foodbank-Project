"use client";

import { useEffect, useRef, useState } from "react";
import { FileUp, Loader2, LockKeyhole } from "lucide-react";
import { ACCEPTED_FILE_TYPES } from "@/lib/data";
import { cn } from "@/lib/utils";

const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

/** A plain button that opens the file picker, for the top of the page. */
export function LoadFilesButton({ busy, onFiles }: { busy: boolean; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
        title="Choose your Raiser's Edge export: one file with a row per gift, as Excel (.xlsx or .xls) or CSV. It is read on this laptop; nothing is uploaded."
        className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border whitespace-nowrap border-border bg-card px-3 text-[13px] font-medium text-foreground transition-colors outline-none hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-foreground/60 disabled:opacity-60"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <FileUp className="size-4" />}
        {busy ? "Reading…" : "Load a new export"}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPTED_FILE_TYPES}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
    </>
  );
}

/**
 * "Drop your Raiser's Edge export here". It can be dropped anywhere on the page; this bar lights up to show
 * where it is going. Clicking it opens the file picker. Several files can still be dropped at once. Nothing is uploaded.
 */
export function DropZone({ busy, onFiles }: { busy: boolean; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const send = useRef(onFiles);
  useEffect(() => {
    send.current = onFiles;
  }, [onFiles]);

  useEffect(() => {
    const enter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth.current += 1;
      setOver(true);
    };
    const leave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setOver(false);
    };
    const allow = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth.current = 0;
      setOver(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length > 0) send.current(files);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", allow);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", allow);
      window.removeEventListener("drop", drop);
    };
  }, []);

  return (
    <div className="min-w-0 flex-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
        className={cn(
          "flex h-[52px] w-full items-center gap-3 rounded-lg border border-dashed px-4 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-foreground/60",
          over ? "border-leaf bg-leaf/[0.07]" : "border-foreground/25 bg-card hover:border-[#3b6fe0]/60 hover:bg-[#3b6fe0]/[0.04]",
        )}
      >
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors", over ? "bg-leaf/15" : "bg-[#3b6fe0]/10")}>
          {busy ? <Loader2 className="size-[18px] animate-spin text-muted-foreground" /> : <FileUp className={cn("size-[18px]", over ? "text-leaf-ink" : "text-[#3b6fe0] dark:text-[#8fb0ff]")} />}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm">
          <span className="font-semibold">{busy ? "Reading your export" : over ? "Let go to load your export" : "Drop your Raiser's Edge export here"}</span>
          {!busy && !over && <span className="text-muted-foreground"> or click to choose it. One file with a row per gift, as Excel (.xlsx or .xls) or CSV.</span>}
        </span>
        <span className="hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground lg:flex">
          <LockKeyhole className="size-3.5" />
          Stays on this laptop. Nothing is uploaded.
        </span>
      </button>
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPTED_FILE_TYPES}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
    </div>
  );
}
