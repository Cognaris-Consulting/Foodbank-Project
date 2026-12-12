"use client";

import { useEffect, useRef, useState } from "react";
import { FileUp, Loader2, LockKeyhole } from "lucide-react";
import { ACCEPTED_FILE_TYPES } from "@/lib/data";
import { cn } from "@/lib/utils";

const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

/**
 * "Drop Excel or CSV here". Files can be dropped anywhere on the page; this bar lights up to
 * show where they are going. Clicking it opens the file picker. Nothing is uploaded.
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
          over ? "border-leaf bg-leaf/[0.07]" : "border-foreground/25 bg-card hover:border-foreground/45 hover:bg-muted/50",
        )}
      >
        {busy ? <Loader2 className="size-[18px] shrink-0 animate-spin text-muted-foreground" /> : <FileUp className={cn("size-[18px] shrink-0", over ? "text-leaf-ink" : "text-foreground/70")} />}
        <span className="min-w-0 flex-1 truncate text-sm">
          <span className="font-semibold">{busy ? "Reading the files" : over ? "Let go to load these files" : "Drop Excel or CSV here"}</span>
          {!busy && !over && <span className="text-muted-foreground"> or click to choose. Donor, gift and contact files together.</span>}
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
