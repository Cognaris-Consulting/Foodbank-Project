import { FolderOpen, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

/** Shown while the files are being read: the board's own shape, so nothing jumps when it arrives. */
export function BoardSkeleton() {
  return (
    <div className="flex h-full gap-3" aria-busy aria-label="Loading the board">
      {[5, 3, 2, 2].map((cards, column) => (
        <div key={column} className="flex min-w-[288px] flex-1 flex-col rounded-xl bg-muted/70 p-2">
          <div className="flex items-center justify-between px-1.5 pt-1 pb-2.5">
            <Skeleton className="h-3.5 w-24 bg-foreground/10" />
            <Skeleton className="h-5 w-7 bg-foreground/10" />
          </div>
          <div className="flex flex-col gap-2">
            {Array.from({ length: cards }, (_, card) => (
              <div key={card} className="rounded-lg border border-border bg-card px-3 py-3">
                <div className="flex justify-between gap-6">
                  <Skeleton className="h-4 w-36" />
                  <Skeleton className="h-4 w-12" />
                </div>
                <Skeleton className="mt-2 h-3 w-28" />
                <Skeleton className="mt-3 h-3 w-full" />
                <Skeleton className="mt-1.5 h-3 w-2/3" />
                <Skeleton className="mt-3 h-5 w-20" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Shown when no export is loaded, or when loading failed. "Try again" asks the engine again from the start. */
export function BoardMessage({ kind, detail, onLoadSample, onRetry }: { kind: "empty" | "error"; detail?: string | null; onLoadSample: () => void; onRetry: () => void }) {
  const error = kind === "error";
  return (
    <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-foreground/20 bg-muted/40 p-8">
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        <span className="flex size-10 items-center justify-center rounded-full bg-card ring-1 ring-border">
          {error ? <TriangleAlert className="size-5 text-amber-700 dark:text-amber-300" /> : <FolderOpen className="size-5 text-foreground/70" />}
        </span>
        <h2 className="text-base font-semibold">{error ? "The list could not be shown" : "No donors loaded yet"}</h2>
        <p className="text-sm leading-6 text-muted-foreground">
          {error
            ? (detail ?? "Something went wrong while reading the export.")
            : "Drop your Raiser's Edge export anywhere on this page. The board fills in with who to contact first, and why."}
        </p>
        <Button variant="outline" size="lg" onClick={error ? onRetry : onLoadSample}>
          {error ? "Try again" : "Load the sample data"}
        </Button>
      </div>
    </div>
  );
}
