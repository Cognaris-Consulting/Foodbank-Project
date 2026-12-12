"use client";

import { useState, type FormEvent } from "react";
import { useDroppable } from "@dnd-kit/core";
import { AnimatePresence, motion } from "motion/react";
import { CircleCheck, Plus, Search } from "lucide-react";
import { dollars } from "@/lib/logic";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AnimatedNumber } from "./animated-number";
import { DonorCard } from "./donor-card";
import { isDonatedStep, type BoardColumn as Column } from "./pipeline";

const EASE = [0.22, 1, 0.36, 1] as const;
/** Cards drawn at a time. The column count and totals always cover every card, drawn or not. */
const PAGE = 50;

/** One plain line under each built-in column name, so nobody has to guess what it is for. */
const STEP_CAPTION: Record<string, string> = {
  "To contact": "Start here, from the top",
  Contacted: "You reached out. Waiting to hear back",
  Responded: "They answered. Follow up",
  Donated: "Gave after you reached out. Thank them",
  Thanked: "Gave, and has been thanked",
};

/** A dot that darkens step by step, and turns green at Donated, so progress reads at a glance. */
function StepDot({ index, donated }: { index: number; donated: boolean }) {
  const shade = ["bg-foreground/20", "bg-foreground/40", "bg-foreground/60", "bg-foreground/80"][Math.min(index, 3)];
  return <span aria-hidden className={cn("size-2 rounded-full", donated ? "bg-leaf" : shade)} />;
}

function TotalRow({ label, value, title, good = false }: { label: string; value: number; title?: string; good?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3" title={title}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <AnimatedNumber value={value} format={dollars} className={cn("text-[13px] font-semibold tabular-nums", good && "text-leaf-ink")} />
    </div>
  );
}

function EmptyColumn({ first, donated, filtered, onClearFilters }: { first: boolean; donated: boolean; filtered: boolean; onClearFilters: () => void }) {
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
        {donated ? "Fills in by itself when a newer export shows a gift after you reached out." : "Open a donor and say what happened. The card moves here by itself."}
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

  // The line sits under the last top-ranked card, and only when it separates something.
  const above = cards.filter((c) => c.rank !== null && c.rank <= topCount).length;
  const showLine = first && above > 0 && above < cards.length;

  return (
    <section
      ref={setNodeRef}
      aria-label={`${column.step}: ${cards.length} ${cards.length === 1 ? "donor" : "donors"}`}
      className={cn(
        "flex min-h-0 flex-col rounded-xl bg-muted/70 ring-1 ring-transparent transition-[background-color,box-shadow] duration-150",
        // The list to work from gets the most room; the others only track progress.
        first ? "min-w-[400px] flex-[1.7]" : "min-w-[264px] flex-1",
        canDrop && "ring-foreground/10",
        canDrop && isOver && "bg-leaf/[0.07] ring-leaf/50",
      )}
    >
      <header className="flex items-center gap-2 px-3.5 pt-3 pb-2.5">
        <StepDot index={index} donated={donated} />
        <h2 className="text-xs font-semibold tracking-[0.07em] text-foreground/75 uppercase">{column.step}</h2>
        <AnimatedNumber value={cards.length} className="ml-auto rounded-md bg-card px-1.5 py-0.5 text-xs font-semibold text-foreground/80 tabular-nums ring-1 ring-border" />
      </header>
      {STEP_CAPTION[column.step] && <p className="-mt-1.5 px-3.5 pb-2 text-xs text-muted-foreground">{STEP_CAPTION[column.step]}</p>}

      {/* Cards glide to their new place. */}
      <motion.div layoutScroll className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
        {cards.length === 0 ? (
          <EmptyColumn first={first} donated={donated} filtered={filtered} onClearFilters={onClearFilters} />
        ) : (
          <ul className="flex flex-col gap-1.5">
            <AnimatePresence initial={false} mode="popLayout">
              {drawn.flatMap((card, i) => {
                const item = (
                  <motion.li
                    key={card.key}
                    layout="position"
                    initial={{ opacity: 0, y: -8, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.12 } }}
                    transition={{ duration: 0.32, ease: EASE }}
                  >
                    <DonorCard card={card} topCount={topCount} onOpen={onOpen} />
                  </motion.li>
                );
                if (!showLine || i !== above - 1) return [item];
                return [
                  item,
                  <motion.li key="top-line" layout="position" transition={{ duration: 0.32, ease: EASE }} className="flex items-center gap-2 px-1 py-0.5" aria-label={`The top ${topCount} are above this line`}>
                    <span className="text-[10.5px] font-semibold tracking-[0.08em] text-brand-ink uppercase">Do these {topCount} first</span>
                    <span className="h-px flex-1 bg-brand" />
                  </motion.li>,
                ];
              })}
            </AnimatePresence>
          </ul>
        )}
        {cards.length > drawn.length && (
          <Button variant="outline" size="sm" className="mt-2 w-full bg-card" onClick={() => setShown(shown + PAGE)}>
            Show {Math.min(PAGE, cards.length - drawn.length)} more
            <span className="text-muted-foreground tabular-nums">({(cards.length - drawn.length).toLocaleString("en-US")} not shown)</span>
          </Button>
        )}
      </motion.div>

      <footer className="flex flex-col gap-1 border-t border-foreground/[0.07] px-3.5 py-2.5">
        {donated ? (
          <TotalRow label="Given after you reached out" value={totals.givenSinceContact} good title="Dollars these donors gave after the first contact" />
        ) : (
          <>
            <TotalRow label="These donors give in a usual year" value={totals.yearlyValue} title="What the donors in this column give in a usual year, added up" />
            {first && totals.giftsToThank > 0 && <TotalRow label="Gifts waiting for a thank-you" value={totals.giftsToThank} />}
          </>
        )}
      </footer>
    </section>
  );
}

/** The slim column at the end: staff add their own step, such as "Meeting booked". */
export function AddStepColumn({ onAdd }: { onAdd: (name: string) => boolean }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [taken, setTaken] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    if (onAdd(name)) {
      setName("");
      setEditing(false);
      setTaken(false);
    } else setTaken(true);
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        aria-label="Add step"
        title="Add a step, such as Meeting booked"
        // A slim plus on smaller laptops, so the four built-in steps fit side by side without scrolling.
        className="flex h-24 w-9 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-foreground/20 text-muted-foreground transition-colors outline-none hover:border-foreground/40 hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/60 min-[1408px]:w-40"
      >
        <Plus className="size-4" />
        <span className="hidden text-xs font-semibold tracking-[0.07em] uppercase min-[1408px]:block">Add step</span>
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="flex h-fit w-56 shrink-0 flex-col gap-2 rounded-xl border border-dashed border-foreground/25 bg-muted/50 p-3">
      <label htmlFor="new-step" className="text-xs font-semibold tracking-[0.07em] text-foreground/75 uppercase">
        New step
      </label>
      <Input
        id="new-step"
        autoFocus
        value={name}
        maxLength={28}
        placeholder="Meeting booked"
        aria-invalid={taken}
        className="bg-card"
        onChange={(event) => {
          setName(event.target.value);
          setTaken(false);
        }}
        onKeyDown={(event) => event.key === "Escape" && setEditing(false)}
      />
      {taken && <p className="text-xs text-destructive">That step is already on the board.</p>}
      <p className="text-xs text-muted-foreground">It goes just before Donated.</p>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!name.trim()}>
          Add
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
