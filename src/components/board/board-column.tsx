"use client";

import { useState, type CSSProperties } from "react";
import { useDroppable } from "@dnd-kit/core";
import { AnimatePresence, motion } from "motion/react";
import { ArrowDown, CircleCheck, HeartHandshake, Search } from "lucide-react";
import { dollars } from "@/lib/logic";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { AnimatedNumber } from "./animated-number";
import { DonorCard } from "./donor-card";
import { STEP_DONATED, STEP_THANKED, isDonatedStep, stepColor, stepLabel, type BoardCard, type BoardColumn as Column } from "./pipeline";
import type { LogKey } from "./log-choices";

const EASE = [0.22, 1, 0.36, 1] as const;
/** Cards drawn at a time. The column count and totals always cover every card, drawn or not. */
const PAGE = 50;

/** One plain line under each built-in column name, so nobody has to guess what it is for. */
const STEP_CAPTION: Record<string, string> = {
  "To contact": "Start here, from the top",
  Contacted: "You reached out. Waiting to hear back",
  Responded: "They answered. Follow up",
  Donated: "New gifts, and gifts after you reached out. Thank them",
  Thanked: "Gave, and has been thanked. Left alone for six months",
};

/** The column's own colour, with a soft halo. */
function StepDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="size-2.5 shrink-0 rounded-full"
      style={{
        background: `linear-gradient(135deg, color-mix(in oklab, ${color} 72%, white), ${color})`,
        boxShadow: `0 0 0 3px color-mix(in oklab, ${color} 20%, transparent), 0 0 6px color-mix(in oklab, ${color} 40%, transparent)`,
      }}
    />
  );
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
    <div className="m-1 rounded-xl border border-dashed border-[color-mix(in_oklab,var(--step)_38%,transparent)] bg-[color-mix(in_oklab,var(--step)_5%,transparent)] px-4 py-8 text-center">
      <p className="text-sm font-medium text-foreground/70">Nothing here yet</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {thanked ? "Drag a donor here once they have been thanked." : donated ? "Fills in by itself when a later export shows a gift after a contact." : "Drag a card here, or open one and log what happened."}
      </p>
    </div>
  );
}

/** How many cards in a column still wait for a thank-you (Donated only). */
export function toThankCount(column: Pick<Column, "step" | "cards">): number {
  return column.step === STEP_DONATED ? column.cards.filter((c) => c.awaitingThanks).length : 0;
}

/** The measure the longest score bar in a column stands for: the top card's score, or its expected dollars. */
export function columnTopScore(column: Column): number {
  const byExpected = column.order === "expected_value";
  return column.cards.reduce((best, c) => Math.max(best, c.rank !== null && c.ranked ? (byExpected ? (c.expectedValue ?? 0) : Math.round(c.ranked.priority)) : 0), 0);
}

export function BoardColumn({
  column,
  index,
  topCount,
  filtered,
  dragging,
  heldKey,
  landedKey,
  asOf,
  onOpen,
  onQuickLog,
  onClearFilters,
}: {
  column: Column;
  index: number;
  topCount: number;
  filtered: boolean;
  /** The step the card being dragged came from, or null when nothing is being dragged. */
  dragging: string | null;
  /** The card that is in the air, or still flying to its place after being let go. It stays faded until it gets there. */
  heldKey: string | null;
  /** The card that has just been dropped into a new column. */
  landedKey: string | null;
  /** Today, for the dates on the cards. */
  asOf?: string;
  onOpen: (key: string) => void;
  /** One-click logging from a card's face. */
  onQuickLog?: (card: BoardCard, key: LogKey) => void;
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
  const topScore = columnTopScore(column);
  const caption = first && byExpected ? "Ordered by expected dollars, from the top" : STEP_CAPTION[column.step];
  const toThank = toThankCount(column);

  // The line sits under the last top-ranked card, and only when it separates something.
  const above = cards.filter((c) => c.rank !== null && c.rank <= topCount).length;
  const showLine = first && above > 0 && above < cards.length;

  return (
    <section
      ref={setNodeRef}
      data-step={column.step}
      aria-label={`${stepLabel(column.step)}: ${cards.length} ${cards.length === 1 ? "donor" : "donors"}${toThankCount(column) > 0 ? `, ${toThankCount(column)} waiting for a thank-you` : ""}`}
      // While a card is in the air, every column it can land in shows its colour; the one under the pointer glows.
      style={
        {
          "--step": color,
          background: canDrop
            ? `color-mix(in oklab, ${color} ${isOver ? 13 : 4}%, var(--muted))`
            : `linear-gradient(180deg, color-mix(in oklab, ${color} 11%, var(--col)) 0px, color-mix(in oklab, ${color} 4%, var(--col)) 200px)`,
          boxShadow: canDrop ? `inset 0 0 0 ${isOver ? 2 : 1}px color-mix(in oklab, ${color} ${isOver ? 75 : 28}%, transparent)${isOver ? `, 0 12px 30px -14px ${color}` : ""}` : undefined,
        } as CSSProperties
      }
      className={cn(
        "relative flex min-h-0 min-w-0 flex-1 basis-0 flex-col overflow-hidden rounded-2xl [--col:color-mix(in_oklab,var(--card)_60%,var(--background))] dark:[--col:color-mix(in_oklab,white_4%,var(--background))]",
        "shadow-[0_0_0_1px_color-mix(in_oklab,var(--step)_16%,transparent),0_1px_2px_rgb(0_0_0/0.04)] dark:shadow-[0_0_0_1px_color-mix(in_oklab,var(--step)_26%,transparent)]",
        "transition-[background-color,box-shadow,transform] duration-200 ease-out",
        canDrop && isOver && "scale-[1.008]",
      )}
    >
      {/* The column's colour along its top edge. */}
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[3px]" style={{ background: color }} />
      <header className="@container flex items-center gap-2 px-3.5 pt-3.5 pb-2.5">
        <StepDot color={color} />
        <h2 className="truncate text-[13.5px] font-semibold tracking-[-0.01em] text-foreground">{stepLabel(column.step)}</h2>
        {toThank > 0 && (
          <span
            className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_oklab,var(--step)_12%,var(--card))] px-2 py-0.5 text-[11px] font-semibold text-[color-mix(in_oklab,var(--step)_62%,var(--foreground))]"
            title={`${toThank} ${toThank === 1 ? "donor is" : "donors are"} waiting for a thank-you`}
          >
            <HeartHandshake aria-hidden className="size-3" />
            <span className="tabular-nums">{toThank}</span>
            {/* On a narrow column the words give their room to the column's name. The count and the tooltip stay, and a
                screen reader still reads the words. */}
            <span className="sr-only @[15.5rem]:not-sr-only">to thank</span>
          </span>
        )}
        <AnimatedNumber value={cards.length} className={cn(toThank > 0 ? "" : "ml-auto", " rounded-full bg-[color-mix(in_oklab,var(--step)_15%,var(--card))] px-2 py-0.5 text-xs font-semibold text-[color-mix(in_oklab,var(--step)_58%,var(--foreground))] tabular-nums shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--step)_22%,transparent)]")} />
      </header>
      {caption && <p className="-mt-1.5 truncate px-3.5 pb-2 text-xs text-muted-foreground" title={byExpected && first ? "How often donors like this gave, times the likely gift, highest first. Unknown goes last. Change it in Settings, under What matters most?" : caption}>{caption}</p>}

      {/* Cards glide to their new place. */}
      <motion.div layoutScroll className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
        {/* A place opens at the top of the column the card is over. The cards below make room. */}
        {canDrop && isOver && cards.length > 0 && (
          <motion.div
            aria-hidden
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 52, opacity: 1 }}
            transition={{ type: "spring", stiffness: 520, damping: 30 }}
            className="sticky top-0 z-10 overflow-hidden"
          >
            <div className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-dashed border-[color-mix(in_oklab,var(--step)_60%,transparent)] bg-[color-mix(in_oklab,var(--step)_13%,var(--card))] text-[13px] font-semibold text-[color-mix(in_oklab,var(--step)_62%,var(--foreground))]">
              <motion.span animate={{ y: [0, 3, 0] }} transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut" }}>
                <ArrowDown className="size-3.5" strokeWidth={2.5} />
              </motion.span>
              Let go to move here
            </div>
          </motion.div>
        )}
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
                    // A card that was dragged here is flown in by its copy, so it skips the usual way in.
                    initial={card.key === heldKey ? false : { opacity: 0, y: 14, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.42, ease: EASE, delay: Math.min(i, 9) * 0.035 } }}
                    exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.14 } }}
                    transition={{ type: "spring", stiffness: 420, damping: 36 }}
                  >
                    <DonorCard card={card} topCount={topCount} topScore={topScore} dim={card.key === heldKey} landed={card.key === landedKey} asOf={asOf} onOpen={onOpen} onQuickLog={onQuickLog} />
                  </motion.li>
                );
                if (!showLine || i !== above - 1) return [item];
                return [
                  item,
                  <motion.li key="top-line" layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-2 px-1 py-0.5" aria-label={`The top ${topCount} are above this line`}>
                    <span className="text-[10.5px] font-semibold tracking-[0.08em] text-foreground/60 uppercase">Top {topCount} above</span>
                    <span className="h-px flex-1 bg-[linear-gradient(90deg,color-mix(in_oklab,var(--step)_70%,transparent),transparent)]" />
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
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-border/80 bg-card px-3 py-2 text-[13px] font-semibold shadow-[0_1px_2px_rgb(0_0_0/0.04)] outline-none transition-[border-color,box-shadow,transform] duration-200 ease-out hover:-translate-y-0.5 hover:border-[color-mix(in_oklab,var(--step)_45%,var(--border))] hover:shadow-[0_10px_24px_-10px_color-mix(in_oklab,var(--step)_55%,transparent)] focus-visible:ring-2 focus-visible:ring-foreground/60"
          >
            Show {Math.min(PAGE, cards.length - drawn.length)} more
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">{(cards.length - drawn.length).toLocaleString("en-US")} not shown</span>
          </button>
        )}
      </motion.div>

      <footer className="flex flex-col gap-1 border-t border-[color-mix(in_oklab,var(--step)_18%,var(--border))] px-3.5 py-2.5">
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
