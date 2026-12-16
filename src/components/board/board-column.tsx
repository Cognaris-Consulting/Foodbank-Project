"use client";

import { useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import { AnimatePresence, motion } from "motion/react";
import { CircleCheck, Search } from "lucide-react";
import { dollars } from "@/lib/logic";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { AnimatedNumber } from "./animated-number";
import { DonorCard } from "./donor-card";
import { STEP_THANKED, isDonatedStep, stepColor, stepLabel, type BoardColumn as Column } from "./pipeline";

const EASE = [0.22, 1, 0.36, 1] as const;
/** Cards drawn at a time. The column count and totals always cover every card, drawn or not. */
const PAGE = 50;

/** One plain line under each built-in column name, so nobody has to guess what it is for. */
const STEP_CAPTION: Record<string, string> = {
  "To contact": "Start here, from the top",
  Contacted: "You reached out. Waiting to hear back",
  Responded: "They answered. Follow up",
  Donated: "Gave after you reached out. Thank them",
  Thanked: "Gave, and has been thanked. Left alone for six months",
};

/** The column's own colour, with a soft halo. */
function StepDot({ color }: { color: string }) {
  return <span aria-hidden className="size-2.5 rounded-full" style={{ background: color, boxShadow: `0 0 0 3px color-mix(in oklab, ${color} 18%, transparent)` }} />;
}

function TotalRow({ label, value, title, good = false }: { label: string; value: number; title?: string; good?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3" title={title}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <AnimatedNumber value={value} format={dollars} className={cn("text-[13px] font-semibold tabular-nums", good && "text-leaf-ink")} />
    </div>
  );
}

function EmptyColumn({ first, donated, thanked, filtered, onClearFilters }: { first: boolean; donated: boolean; thanked: boolean; filtered: boolean; onClearFilters: () => void }) {
  if (filtered) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
        <Search className="size-5 text-muted-foreground/70" />
        <p className="text-sm font-medium">No donors match</p>
        {first && (
          <Button variant="outline" size="sm" onClick={onClearFilters}>
            Clear filters
          </Button>
        )}
      </div>
    );
  }
  if (first) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
        <CircleCheck className="size-5 text-leaf-ink" />
        <p className="text-sm font-medium">All caught up</p>
        <p className="text-xs text-muted-foreground">Everyone on the list has been contacted.</p>
      </div>
    );
  }
  return (
    <div className="m-1 rounded-lg border border-dashed border-foreground/15 px-4 py-8 text-center">
      <p className="text-sm font-medium text-foreground/70">Nothing here yet</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {thanked ? "Drag a donor here once they have been thanked." : donated ? "Fills in by itself when a later export shows a gift after a contact." : "Drag a card here, or open one and log what happened."}
      </p>
    </div>
  );
}

export function BoardColumn({
  column,
  index,
  topCount,
  filtered,
  dragging,
  onOpen,
  onClearFilters,
}: {
  column: Column;
  index: number;
  topCount: number;
  filtered: boolean;
  /** The step the card being dragged came from, or null when nothing is being dragged. */
  dragging: string | null;
  onOpen: (key: string) => void;
  onClearFilters: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `step:${column.step}`, data: { step: column.step } });
  const first = index === 0;
  const donated = isDonatedStep(column.step);
  const canDrop = dragging !== null && dragging !== column.step;
  const { cards, totals } = column;
  const [shown, setShown] = useState(PAGE);
  const drawn = cards.slice(0, shown);
  const color = stepColor(column.step);
  const byExpected = column.order === "expected_value";
  // The bar is measured against the top card in the order shown: the formula's score, or expected dollars.
  const topScore = cards.reduce((best, c) => Math.max(best, c.rank !== null && c.ranked ? (byExpected ? (c.expectedValue ?? 0) : Math.round(c.ranked.priority)) : 0), 0);
  const caption = first && byExpected ? "Ordered by expected dollars, from the top" : STEP_CAPTION[column.step];

  // The line sits under the last top-ranked card, and only when it separates something.
  const above = cards.filter((c) => c.rank !== null && c.rank <= topCount).length;
  const showLine = first && above > 0 && above < cards.length;

  return (
    <section
      ref={setNodeRef}
      aria-label={`${column.step}: ${cards.length} ${cards.length === 1 ? "donor" : "donors"}`}
      // While a card is in the air, every column it can land in shows its colour; the one under the pointer glows.
      style={{
        background: canDrop ? `color-mix(in oklab, ${color} ${isOver ? 13 : 4}%, var(--muted))` : undefined,
        boxShadow: canDrop ? `inset 0 0 0 ${isOver ? 2 : 1}px color-mix(in oklab, ${color} ${isOver ? 75 : 28}%, transparent)${isOver ? `, 0 12px 30px -14px ${color}` : ""}` : undefined,
      }}
      className={cn("flex min-h-0 min-w-0 flex-1 basis-0 flex-col rounded-2xl bg-card/60 dark:bg-white/[0.035] transition-[background-color,box-shadow,transform] duration-200 ease-out", canDrop && isOver && "scale-[1.008]")}
    >
      <header className="flex items-center gap-2 px-3.5 pt-3 pb-2.5">
        <StepDot color={color} />
        <h2 className="truncate text-[13px] font-semibold tracking-[-0.005em] text-foreground/85">{stepLabel(column.step)}</h2>
        <AnimatedNumber value={cards.length} className="ml-auto rounded-full bg-card px-2 py-0.5 text-xs font-semibold text-foreground/80 tabular-nums shadow-[0_1px_2px_rgb(0_0_0/0.06)]" />
      </header>
      {caption && <p className="-mt-1.5 truncate px-3.5 pb-2 text-xs text-muted-foreground" title={byExpected && first ? "How often donors like this gave, times the likely gift, highest first. Unknown goes last. Change it in Settings, under What matters most?" : caption}>{caption}</p>}

      {/* Cards glide to their new place. */}
      <motion.div layoutScroll className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
        {cards.length === 0 ? (
          <EmptyColumn first={first} donated={donated} thanked={column.step === STEP_THANKED} filtered={filtered} onClearFilters={onClearFilters} />
        ) : (
          <ul className="flex flex-col gap-2">
            <AnimatePresence mode="popLayout">
              {drawn.flatMap((card, i) => {
                const item = (
                  <motion.li
                    key={card.key}
                    layout="position"
                    initial={{ opacity: 0, y: 14, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.42, ease: EASE, delay: Math.min(i, 9) * 0.035 } }}
                    exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.14 } }}
                    transition={{ type: "spring", stiffness: 420, damping: 36 }}
                  >
                    <DonorCard card={card} topCount={topCount} topScore={topScore} onOpen={onOpen} />
                  </motion.li>
                );
                if (!showLine || i !== above - 1) return [item];
                return [
                  item,
                  <motion.li key="top-line" layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-2 px-1 py-0.5" aria-label={`The top ${topCount} are above this line`}>
                    <span className="text-[10.5px] font-semibold tracking-[0.08em] text-foreground/60 uppercase">Top {topCount} above</span>
                    <span className="h-px flex-1 bg-foreground/25" />
                  </motion.li>,
                ];
              })}
            </AnimatePresence>
          </ul>
        )}
        {cards.length > drawn.length && (
          <button
            type="button"
            onClick={() => setShown(shown + PAGE)}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-border/80 bg-card px-3 py-2 text-[13px] font-semibold shadow-[0_1px_2px_rgb(0_0_0/0.04)] outline-none transition-[border-color,box-shadow,transform] duration-200 ease-out hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-[0_8px_20px_-8px_rgb(0_0_0/0.18)] focus-visible:ring-2 focus-visible:ring-foreground/60"
          >
            Show {Math.min(PAGE, cards.length - drawn.length)} more
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">{(cards.length - drawn.length).toLocaleString("en-US")} not shown</span>
          </button>
        )}
      </motion.div>

      <footer className="flex flex-col gap-1 border-t border-foreground/[0.07] px-3.5 py-2.5">
        {donated ? (
          <TotalRow label="Given after you reached out" value={totals.givenSinceContact} good title="Dollars these donors gave after the first contact" />
        ) : (
          <>
            <TotalRow label="These donors give in a usual year" value={totals.yearlyValue} title="What the donors in this column give in a usual year, added up" />
          </>
        )}
      </footer>
    </section>
  );
}
