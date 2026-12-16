"use client";

import { useCallback, useEffect, useRef, useState, type ComponentType, type RefObject, type CSSProperties, type ReactNode } from "react";
import { ArrowRight, CalendarClock, Check, ChevronDown, Clock, Copy, Gift, Mail, MessageCircle, Phone, TriangleAlert, Undo2, UserRound, X } from "lucide-react";
import { AnimatePresence, animate, motion, useReducedMotion } from "motion/react";
import type { Channel, IsoDate, LogResult, ModelReport, RankedDonor } from "@/types";
import { dollars } from "@/lib/logic";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { NOBODY, STEP_DONATED, STEP_THANKED, dayMonth, isDonatedStep, promiseDates, scoreBreakdown, stepColor, stepLabel, type BoardCard, type HistoryEntry, type ScorePart } from "./pipeline";
import { NO_GROUP_RATE, expectedDollarsText, groupRateText, inWords, modelBandText, modelVerdictText } from "./wording";
import { withDetail } from "./engine-answer";
import { LOG_OPTIONS, NEXT_STEP_ICON, logOption, type LogKey } from "./log-choices";

/** One click on "What happened?" (or on a card's small buttons). */
export interface LogChoice {
  key: LogKey;
  channel: Channel | null;
  result: LogResult | null;
  notes: string;
  /** "spoke by phone", for the toast. */
  label: string;
  /** With "Will give later": the day to follow up. */
  followUpOn?: IsoDate | null;
}

/** The choice for a log key, with notes. */
export function logChoice(key: LogKey, notes = "", followUpOn: IsoDate | null = null): LogChoice {
  const o = logOption(key);
  return { key, channel: o.channel, result: o.result, notes, label: o.logged, ...(followUpOn ? { followUpOn } : {}) };
}

const EASE = [0.22, 1, 0.36, 1] as const;

/** The profile uses one accent: the colour of the column the donor is in. Set as --ac on the pop-up. */
const tint = (percent: number) => `color-mix(in oklab, var(--ac) ${percent}%, transparent)`;

/** Sections rise in one after another when the profile opens. */
function Rise({ order, className, children }: { order: number; className?: string; children: ReactNode }) {
  return (
    <motion.section className={className} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE, delay: 0.04 + order * 0.05 }}>
      {children}
    </motion.section>
  );
}

/** A figure that counts up from zero when the profile opens. */
function CountUp({ value, format = String, delay = 0.2 }: { value: number; format?: (n: number) => string; delay?: number }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (reduce) return;
    const controls = animate(0, value, { duration: 0.8, delay, ease: EASE, onUpdate: setShown });
    return () => controls.stop();
  }, [value, delay, reduce]);
  return <>{format(Math.round(reduce ? value : shown))}</>;
}

/** Where the donor is along the pipeline: one bar per step, in that step's colour, filled up to the step they are in. */
function StepTrack({ steps, current }: { steps: string[]; current: string }) {
  const at = steps.indexOf(current);
  if (at < 0) return null;
  return (
    <ol aria-label={`Step ${at + 1} of ${steps.length}: ${stepLabel(current)}`} className="absolute inset-x-0 bottom-0 flex h-[3px] gap-px">
      {steps.map((step, i) => (
        <li key={step} title={stepLabel(step)} className="flex-1 bg-foreground/[0.08]">
          {i <= at && (
            <motion.span
              className="block h-full origin-left"
              style={{ background: stepColor(step) }}
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.4, ease: EASE, delay: 0.18 + i * 0.1 }}
            />
          )}
        </li>
      ))}
    </ol>
  );
}

function Heading({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h3 className="flex items-center gap-2 text-[13px] font-semibold tracking-[-0.005em]">
        <span aria-hidden className="h-3.5 w-1 rounded-full" style={{ background: "linear-gradient(180deg, color-mix(in oklab, var(--ac) 65%, white), var(--ac))" }} />
        {children}
      </h3>
      {aside}
    </div>
  );
}

const initials = (name: string) =>
  name
    .replace(/&.*/, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");

/** Each piece of the formula as a bar. */
function PartBars({ parts }: { parts: ScorePart[] }) {
  return (
      <ul className="mt-3.5 grid gap-3">
        {parts.map((part, i) => (
          <li key={part.label} className="grid grid-cols-[6.5rem_1fr_4.75rem] items-center gap-x-3">
            <span className="text-[13px] font-medium">{part.label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-foreground/[0.07]">
              <motion.span
                className="block h-full rounded-full"
                style={{ background: "linear-gradient(90deg, color-mix(in oklab, var(--ac) 50%, var(--card)), var(--ac))" }}
                initial={{ width: 0 }}
                animate={{ width: `${part.value}%` }}
                transition={{ duration: 0.7, delay: 0.25 + 0.08 * i, ease: EASE }}
              />
            </span>
            <span className="text-right text-[13px] font-semibold whitespace-nowrap tabular-nums">{part.text}</span>
            {part.note && <span className="col-span-3 mt-0.5 text-xs text-muted-foreground">{part.note}</span>}
          </li>
        ))}
      </ul>
  );
}

/** The big figure in the corner of the ranking panel. It springs in, and the figure counts up. */
function ScoreBadge({ label, children }: { label: string; children: ReactNode }) {
  return (
    <motion.div
      initial={{ scale: 0.7, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: "spring", stiffness: 360, damping: 18, delay: 0.22 }}
      className="flex shrink-0 flex-col items-center rounded-xl px-3 py-1.5 shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--ac)_22%,transparent)]"
      style={{ background: `linear-gradient(150deg, ${tint(18)}, ${tint(8)})` }}
    >
      <span className="text-xl leading-6 font-semibold tabular-nums" style={{ color: "color-mix(in oklab, var(--ac) 70%, var(--foreground))" }}>
        {children}
      </span>
      <span className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">{label}</span>
    </motion.div>
  );
}

/** The formula, taken apart: each piece as a bar, so it is plain why one donor sits above another.
 *  When To contact is ordered by expected dollars, that is what set the rank, so the panel says so first. */
function RankWhy({ ranked, rank, byExpected = false }: { ranked: RankedDonor; rank: number | null; byExpected?: boolean }) {
  const { score, formula, parts } = scoreBreakdown(ranked);
  if (byExpected && rank !== null) {
    // The back end's likely gift is the median one-time gift; the browser's own formula uses yearly value instead.
    const hasLikelyGift = ranked.likelyGift !== undefined && ranked.likelyGift !== null;
    const gift = hasLikelyGift ? ranked.likelyGift! : ranked.yearlyValue;
    const giftLabel = hasLikelyGift ? "likely gift" : "yearly value";
    return (
      <div className="rounded-2xl border border-[color-mix(in_oklab,var(--ac)_22%,var(--border))] p-4" style={{ background: `linear-gradient(160deg, ${tint(8)}, transparent 60%)` }}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <Heading>{`#${rank} by expected dollars`}</Heading>
            <p className="mt-1 text-xs text-muted-foreground">Ordered by expected dollars: how often donors like this gave × {giftLabel}, highest first. Unknown goes last.</p>
          </div>
          <ScoreBadge label="expected">
            {/* Unknown stays a word; a known figure counts up, rounded the same way as everywhere else. */}
            {ranked.expectedValue === null || !Number.isFinite(ranked.expectedValue) ? expectedDollarsText(ranked.expectedValue) : <CountUp value={ranked.expectedValue} format={expectedDollarsText} delay={0.3} />}
          </ScoreBadge>
        </div>
        <p className="mt-3.5 text-[13px] tabular-nums">
          {ranked.chance ? (
            <>
              <span className="font-semibold">{capitalised(ranked.chance.inWords ?? inWords(ranked.chance.percent))}</span> donors like this gave × <span className="font-semibold">{dollars(gift)}</span> {giftLabel} ≈{" "}
              <span className="font-semibold">{expectedDollarsText(ranked.expectedValue)}</span>
            </>
          ) : (
            <>Expected dollars are unknown: {NO_GROUP_RATE.toLowerCase()} to count how donors like this gave. They go to the end of the list.</>
          )}
        </p>
        <p className="mt-3.5 text-xs text-muted-foreground">
          Formula score {score} ({formula}), shown for comparison. It does not set this order.
        </p>
        <PartBars parts={parts} />
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-[color-mix(in_oklab,var(--ac)_22%,var(--border))] p-4" style={{ background: `linear-gradient(160deg, ${tint(8)}, transparent 60%)` }}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <Heading>{rank !== null ? `Why they rank #${rank}` : "How they score"}</Heading>
          <p className="mt-1 text-xs text-muted-foreground">{formula}. A longer bar pushes them up the list.</p>
        </div>
        <ScoreBadge label="score">
          <CountUp value={score} delay={0.3} />
        </ScoreBadge>
      </div>
      <PartBars parts={parts} />
    </div>
  );
}

const capitalised = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text);

/** What the prediction model says: its band and how it did when tested. Never a percentage. Shown for interest. */
function ModelNote({ ranked, report }: { ranked: RankedDonor; report: ModelReport | null }) {
  if (!report) return null;
  const band = ranked.model ? modelBandText(ranked.model.band) : null;
  return (
    <div className="mt-3 rounded-lg border border-border px-3 py-2 text-[13px]">
      <p className="font-medium text-foreground/80">
        Prediction model{band ? <span className="ml-2 font-normal text-muted-foreground">{band.label} group</span> : null}
      </p>
      <p className="mt-1 text-xs leading-4 text-muted-foreground">
        {band ? `${band.sentence} ` : report.available ? "The model has no history to go on for this donor. " : ""}
        {modelVerdictText(report)} It is shown for interest and does not set the order.
      </p>
    </div>
  );
}

/** One figure at the top of the profile. `dollarsUp` is the amount to count up to, for a value that is one dollar figure. */
function Fact({ label, value, note, strong = false, order, dollarsUp }: { label: string; value: string; note?: string; strong?: boolean; order: number; dollarsUp?: number | null }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      whileHover={{ y: -2 }}
      transition={{ duration: 0.4, ease: EASE, delay: order * 0.06 }}
      className="min-w-0 rounded-xl px-3 py-2.5 shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--ac)_12%,transparent)] transition-shadow duration-200 hover:shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--ac)_32%,transparent),0_10px_22px_-14px_var(--ac)]"
      style={{ background: strong ? `linear-gradient(150deg, ${tint(17)}, ${tint(7)})` : undefined }}
      data-plain={!strong || undefined}
    >
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-base leading-5 font-semibold tracking-[-0.01em] tabular-nums">{dollarsUp == null ? value : <CountUp value={dollarsUp} format={dollars} delay={0.1 + order * 0.06} />}</dd>
      {note && <dd className="mt-1 text-[11px] leading-[15px] text-muted-foreground">{note}</dd>}
    </motion.div>
  );
}

/** The phone number or email as a link, with a copy button. When the export has only the flag, says so. */
function Reach({ icon: Icon, what, value, href, known }: { icon: ComponentType<{ className?: string }>; what: "Phone" | "Email"; value: string | null; href: string; known: boolean | null }) {
  if (value) {
    const copy = () =>
      navigator.clipboard.writeText(value).then(
        () => toast.success(`${what} copied`),
        () => toast.error(`The ${what.toLowerCase()} could not be copied`),
      );
    return (
      <span className="inline-flex items-center gap-1 text-[13px] text-foreground">
        <Icon className="size-3.5 text-foreground/70" />
        <a href={href} className="font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-foreground/60">
          {value}
        </a>
        <button
          type="button"
          aria-label={`Copy the ${what.toLowerCase()}`}
          title="Copy"
          onClick={copy}
          className="flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/60"
        >
          <Copy className="size-3.5" />
        </button>
      </span>
    );
  }
  if (known === null) return null;
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-full px-2 text-xs font-medium", known ? "bg-leaf/10 text-leaf-ink" : "bg-muted text-muted-foreground")}>
      <Icon className="size-3" />
      {known ? `${what} on file, not in this export` : `No ${what.toLowerCase()}`}
      {known ? <Check className="size-3" /> : <X className="size-3" />}
    </span>
  );
}

/** Who the donor is assigned to, and a small menu to change it: the names already in use, a typed name, or nobody.
 *  Saved on this laptop only. When it differs from the export, "set here" says the CRM still needs updating. */
function Assignee({ card, assignees, onAssign }: { card: BoardCard; assignees: string[]; onAssign: (constituentId: string, name: string | null, exportOwner: string | null) => void }) {
  const [typing, setTyping] = useState(false);
  const [name, setName] = useState("");
  const names = card.owner && !assignees.includes(card.owner) ? [...assignees, card.owner].sort((a, b) => a.localeCompare(b)) : assignees;
  const assign = (next: string | null) => onAssign(card.constituentId, next, card.exportOwner);
  const pill = "inline-flex h-6 max-w-56 items-center gap-1 rounded-full border border-border bg-card px-2 text-xs font-medium text-foreground/80 transition-colors outline-none hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-foreground/60";

  if (typing) {
    return (
      <form
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          assign(name);
          setName("");
          setTyping(false);
        }}
      >
        <input
          autoFocus
          value={name}
          maxLength={40}
          aria-label="Assign to"
          placeholder="Name, such as Maria T."
          onChange={(event) => setName(event.target.value)}
          className="h-6 w-44 rounded-full border border-border bg-card px-2.5 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-foreground/60"
        />
        <Button type="submit" variant="outline" size="sm" className="h-6" disabled={!name.trim()}>
          Assign
        </Button>
        <button type="button" aria-label="Cancel" onClick={() => setTyping(false)} className="flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/60">
          <X className="size-3.5" />
        </button>
      </form>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5">
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={`Assigned to ${card.owner ?? "nobody"}. Change`} title="Who this donor is assigned to. Change it here; it is saved on this laptop only." className={pill}>
          <UserRound className="size-3 shrink-0" />
          <span className="truncate">{card.owner ?? "Assign to someone"}</span>
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          <DropdownMenuRadioGroup value={card.owner ?? NOBODY} onValueChange={(next) => assign(next === NOBODY ? null : String(next))}>
            {names.map((n) => (
              <DropdownMenuRadioItem key={n} value={n} closeOnClick>
                <span className="min-w-0 flex-1 truncate">{n}</span>
              </DropdownMenuRadioItem>
            ))}
            <DropdownMenuItem onClick={() => setTyping(true)}>Type a name…</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuRadioItem value={NOBODY} closeOnClick>
              Nobody
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          {card.ownerSetHere && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => assign(card.exportOwner)}>
                <span className="min-w-0 flex-1 truncate">As in the export: {card.exportOwner ?? "nobody"}</span>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {card.ownerSetHere && (
        <span className="rounded border border-dashed border-foreground/30 px-1 text-[10px] text-muted-foreground" title={`Set in this tool. The export says ${card.exportOwner ?? "nobody"}: update the CRM to match.`}>
          set here
        </span>
      )}
    </span>
  );
}

function HistoryRow({ entry, asOf, last, order }: { entry: HistoryEntry; asOf: string; last: boolean; order: number }) {
  const mine = entry.source === "tool";
  return (
    <motion.li
      initial={{ opacity: 0, x: -8 }}
      whileInView={{ opacity: 1, x: 0 }}
      viewport={{ once: true }}
      transition={{ duration: 0.35, ease: EASE, delay: order * 0.05 }}
      className="relative grid grid-cols-[0.75rem_4rem_1fr] gap-x-3 pb-3 text-[13px] leading-5 last:pb-0"
    >
      {!last && <span aria-hidden className="absolute top-3 bottom-0 left-[5px] w-px bg-border" />}
      <motion.span
        aria-hidden
        initial={{ scale: 0 }}
        whileInView={{ scale: 1 }}
        viewport={{ once: true }}
        transition={{ type: "spring", stiffness: 420, damping: 16, delay: 0.08 + order * 0.05 }}
        className="relative mt-[5px] size-[11px] rounded-full border-2 bg-card"
        style={{ borderColor: mine ? "var(--ac)" : "var(--border)", boxShadow: mine ? `0 0 0 3px ${tint(16)}` : undefined }}
      />
      <span className="text-muted-foreground tabular-nums">{dayMonth(entry.date, asOf)}</span>
      <span className="min-w-0">
        <span className="font-medium">{entry.verb}</span>
        {entry.detail && <span className="text-foreground/75"> · {entry.detail}</span>}
        {entry.by && <span className="text-muted-foreground"> · {entry.by}</span>}
        {entry.notes && <span className="mt-1 block rounded-lg bg-muted/60 px-2.5 py-1.5 text-foreground/80">{entry.notes}</span>}
      </span>
    </motion.li>
  );
}

/** The suggested next step with why, and "For the call": what to bring up. At the top of the profile. */
function NextStepPanel({ ranked, donated }: { ranked: RankedDonor; donated: boolean }) {
  const next = donated ? null : (ranked.nextStepDetail ?? null);
  const points = (ranked.talkingPoints ?? []).filter((p) => p.trim());
  if (!next && points.length === 0) return null;
  const Icon = next ? NEXT_STEP_ICON[next.action] : null;
  return (
    <div className="rounded-2xl border border-[color-mix(in_oklab,var(--ac)_24%,var(--border))] p-4" style={{ background: `linear-gradient(160deg, ${tint(10)}, transparent 65%)` }}>
      {next && Icon && (
        <div className="flex items-start gap-3">
          <motion.span
            aria-hidden
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 380, damping: 20, delay: 0.12 }}
            className="flex size-9 shrink-0 items-center justify-center rounded-xl text-white shadow-[0_8px_16px_-8px_var(--ac)]"
            style={{ background: "linear-gradient(140deg, color-mix(in oklab, var(--ac) 75%, white), var(--ac))" }}
          >
            <Icon className="size-4" />
          </motion.span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Next step</p>
            <p className="text-[15px] leading-6 font-semibold tracking-[-0.01em]">{next.text}</p>
            {next.why && <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{next.why}</p>}
          </div>
        </div>
      )}
      {points.length > 0 && (
        <div className={cn(next && "mt-3.5 border-t border-[color-mix(in_oklab,var(--ac)_16%,var(--border))] pt-3")}>
          <Heading>For the call</Heading>
          <ul className="mt-2 grid gap-1.5">
            {points.map((point, i) => (
              <motion.li
                key={point}
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.3, ease: EASE, delay: 0.15 + i * 0.05 }}
                className="flex items-start gap-2 text-[13px] leading-5"
              >
                <MessageCircle aria-hidden className="mt-[3px] size-3.5 shrink-0" style={{ color: "color-mix(in oklab, var(--ac) 70%, var(--foreground))" }} />
                {point}
              </motion.li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** "Will give later": when to follow up. Three quick dates, or a date picked by hand. */
function PromisePicker({ today, onPick, onCancel }: { today: IsoDate; onPick: (date: IsoDate) => void; onCancel: () => void }) {
  const [picked, setPicked] = useState("");
  const choices = promiseDates(today);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(picked) && picked > today;
  const chip =
    "flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium outline-none transition-[border-color,box-shadow,translate] duration-200 hover:-translate-y-px hover:border-[color-mix(in_oklab,var(--ac)_55%,var(--border))] hover:shadow-[0_8px_16px_-10px_var(--ac)] focus-visible:ring-2 focus-visible:ring-foreground/60";
  return (
    <motion.div
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ duration: 0.25, ease: EASE }}
      className="overflow-hidden"
    >
      <div role="group" aria-label="When to follow up" className="mt-2 rounded-xl p-3 shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--ac)_20%,transparent)]" style={{ background: tint(6) }}>
        <p className="text-[13px] font-medium">They will give later. When should we follow up?</p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {choices.map((c) => (
            <button key={c.key} type="button" className={chip} onClick={() => onPick(c.date)}>
              {c.label}
              <span className="text-muted-foreground tabular-nums">{dayMonth(c.date, today)}</span>
            </button>
          ))}
          <span className="flex items-center gap-1.5">
            <label htmlFor="promise-date" className="text-xs text-muted-foreground">
              or pick a date
            </label>
            <input
              id="promise-date"
              type="date"
              min={today}
              value={picked}
              onChange={(event) => setPicked(event.target.value)}
              className="h-8 rounded-full border border-border bg-card px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-foreground/60"
            />
            <Button type="button" variant="outline" size="sm" disabled={!valid} onClick={() => valid && onPick(picked)}>
              Log
            </Button>
          </span>
          <button type="button" onClick={onCancel} className="ml-auto text-xs text-muted-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-foreground/60">
            Cancel
          </button>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">The card waits in Responded and comes back to the top of To contact on that day if no gift has come.</p>
      </div>
    </motion.div>
  );
}

function CardDialogBody({
  card,
  steps,
  asOf,
  allLabels,
  onToggleLabel,
  assignees,
  onAssign,
  onLog,
  onEditNotes,
  onUndo,
  loadDetail,
  onMove,
  onClose,
  scroller,
  modelReport,
  noRateWhy,
}: {
  /** Fetches the opened donor's full detail (facts, factors, scoring items). The lists carry short rows. */
  loadDetail?: (constituentId: string) => Promise<RankedDonor | null>;
  /** Changes the notes of an entry already logged. */
  onEditNotes: (activityId: string, notes: string) => void;
  onUndo: (activityId: string) => void;
  /** What the prediction model reported, for its band and verdict. null when the engine is not running. */
  modelReport: ModelReport | null;
  /** Why there is no group rate for anyone, when the back end says. */
  noRateWhy: string | null;
  /** The scrolling part. It takes the focus when the profile opens, so it always opens at the top. */
  scroller: RefObject<HTMLDivElement | null>;
  card: BoardCard;
  steps: string[];
  asOf: string;
  allLabels: string[];
  onToggleLabel: (constituentId: string, label: string) => void;
  assignees: string[];
  onAssign: (constituentId: string, name: string | null, exportOwner: string | null) => void;
  /** Logs at once. Returns the new entry's ID, so the notes box can add to it. */
  onLog: (card: BoardCard, choice: LogChoice) => string | null;
  onMove: (card: BoardCard, step: string) => void;
  onClose: () => void;
}) {
  const [notes, setNotes] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [promiseOpen, setPromiseOpen] = useState(false);
  // The entry just logged here. The notes box then edits it, so a note never makes a second entry.
  const [logged, setLogged] = useState<{ id: string; key: LogKey; label: string } | null>(null);
  // Undone (from the toast or here): the box goes back to notes for the next log.
  const active = logged && card.history.some((e) => e.activityId === logged.id) ? logged : null;
  const donated = isDonatedStep(card.step);

  // The lists carry short rows: the facts, factors and scoring items come when the card is opened.
  const [detail, setDetail] = useState<RankedDonor | null>(null);
  const needsDetail = card.ranked?.detailOmitted === true;
  useEffect(() => {
    if (!needsDetail || !loadDetail) return;
    let live = true;
    loadDetail(card.constituentId).then((row) => {
      if (live) setDetail(row);
    });
    return () => {
      live = false;
    };
  }, [card.constituentId, needsDetail, loadDetail]);
  const ranked = card.ranked ? withDetail(card.ranked, detail) : null;

  // Notes typed after a log are saved to that entry once typing pauses, and when the profile closes.
  const pendingNote = useRef<{ id: string; notes: string } | null>(null);
  const editNotes = useRef(onEditNotes);
  useEffect(() => {
    editNotes.current = onEditNotes;
  }, [onEditNotes]);
  const flushNote = useCallback(() => {
    const pending = pendingNote.current;
    pendingNote.current = null;
    if (pending) editNotes.current(pending.id, pending.notes);
  }, []);
  useEffect(() => {
    if (!active) return;
    pendingNote.current = { id: active.id, notes };
    const timer = setTimeout(flushNote, 600);
    return () => clearTimeout(timer);
  }, [notes, active, flushNote]);
  useEffect(() => flushNote, [flushNote]);

  const log = (key: LogKey, followUpOn: IsoDate | null = null) => {
    flushNote();
    // Notes typed before the first click go with it; after that, each click is a new entry with a fresh notes box.
    const id = onLog(card, logChoice(key, active ? "" : notes, followUpOn));
    setPromiseOpen(false);
    if (!id) return;
    if (active) setNotes("");
    setLogged({ id, key, label: logOption(key).logged });
  };

  const factors = ranked?.factors ?? [];
  const history = card.history.slice(0, 8);

  return (
    <>
      <header className="relative px-6 pt-6 pb-[19px]" style={{ background: `linear-gradient(135deg, ${tint(18)}, ${tint(5)} 55%, transparent)` }}>
        {/* The column's colour along the top edge, as on the board. */}
        <span aria-hidden className="absolute inset-x-0 top-0 h-[3px]" style={{ background: "var(--ac)" }} />
        <StepTrack steps={steps} current={card.step} />
        <div className="flex items-center gap-4 pr-8">
          <motion.div
            aria-hidden
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 380, damping: 22 }}
            className="flex size-12 shrink-0 items-center justify-center rounded-2xl text-base font-semibold text-white shadow-[0_0_0_4px_color-mix(in_oklab,var(--ac)_18%,transparent),0_10px_20px_-8px_var(--ac)]"
            style={{ background: "linear-gradient(140deg, color-mix(in oklab, var(--ac) 75%, white), var(--ac))" }}
          >
            {initials(card.name)}
          </motion.div>
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-xl leading-7 font-semibold tracking-[-0.015em]">{card.name}</DialogTitle>
            <DialogDescription render={<div />} className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px]">
              <span className="font-mono text-xs">{card.constituentId}</span>
              <span aria-hidden>·</span>
              <span>{card.type}</span>
              <span aria-hidden>·</span>
              <Assignee card={card} assignees={assignees} onAssign={onAssign} />
            </DialogDescription>
          </div>
        </div>
        <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold" style={{ background: tint(16), color: "color-mix(in oklab, var(--ac) 65%, var(--foreground))" }}>
            <span aria-hidden className="size-1.5 rounded-full" style={{ background: "var(--ac)" }} />
            {stepLabel(card.step)}
          </span>
          {card.rank !== null && (
            <span
              className="inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold text-white shadow-[0_4px_10px_-4px_var(--ac)]"
              style={{ background: "linear-gradient(135deg, var(--ac), color-mix(in oklab, var(--ac) 70%, black))" }}
            >
              Rank #{card.rank}
            </span>
          )}
          {card.promise && (
            <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-[color-mix(in_oklab,#8257e5_13%,var(--card))] px-2.5 text-xs font-medium text-[color-mix(in_oklab,#8257e5_70%,var(--foreground))]">
              <CalendarClock className="size-3" />
              {card.promise.due ? `Promised on ${dayMonth(card.promise.promisedOn, asOf)}: no gift yet` : `Will give: follow up ${dayMonth(card.promise.followUpOn, asOf)}`}
            </span>
          )}
          {card.newGift && (
            <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-leaf/10 px-2.5 text-xs font-medium text-leaf-ink">
              <Gift className="size-3" />
              New gift {dollars(card.newGift.amount)} on {dayMonth(card.newGift.date, asOf)}
              {card.newGift.forCeo && " · thank-you call from the CEO"}
            </span>
          )}
          {card.overdue && (
            <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-brand/10 px-2.5 text-xs font-medium text-brand-ink">
              <Clock className="size-3" />
              {card.overdue.label}
            </span>
          )}
          <Reach icon={Phone} what="Phone" value={card.phone} href={`tel:${(card.phone ?? "").replace(/[^\d+]/g, "")}`} known={card.hasPhone} />
          <Reach icon={Mail} what="Email" value={card.email} href={`mailto:${card.email ?? ""}`} known={card.hasEmail} />
        </div>
      </header>

      <div ref={scroller} tabIndex={-1} className="relative flex max-h-[calc(100dvh-16.5rem)] flex-col gap-6 overflow-y-auto px-6 py-5 outline-none">
        {ranked && (ranked.nextStepDetail || (ranked.talkingPoints ?? []).length > 0) && (
          <Rise order={0}>
            <NextStepPanel ranked={ranked} donated={donated} />
          </Rise>
        )}
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 [&>[data-plain]]:bg-muted/50">
          <Fact order={0} strong label="Yearly value" value={card.yearlyValue === null ? "Unknown" : dollars(card.yearlyValue)} dollarsUp={card.yearlyValue} note="Average per fiscal year" />
          {donated ? (
            <Fact order={1} label="Given since contact" value={dollars(card.givenSinceContact)} dollarsUp={card.givenSinceContact} note="After the first contact" />
          ) : (
            <Fact
              order={1}
              label="Donors like this"
              value={card.chance ? capitalised(card.chance.inWords ?? inWords(card.chance.percent)) : NO_GROUP_RATE}
              note={
                card.chance
                  ? `${groupRateText(card.chance)}. A count of what happened, not a prediction about this donor.`
                  : (noRateWhy ?? "Too few similar donors to count from.")
              }
            />
          )}
          {ranked?.suggestedAsk && <Fact order={2} label="Past gifts suggest asking" value={`${dollars(ranked.suggestedAsk.low)} to ${dollars(ranked.suggestedAsk.high)}`} note={ranked.suggestedAsk.basis} />}
          {ranked?.lastGiftDate && ranked.lastGiftAmount !== null && <Fact order={3} label="Last gift" value={dollars(ranked.lastGiftAmount)} dollarsUp={ranked.lastGiftAmount} note={dayMonth(ranked.lastGiftDate, asOf)} />}
        </dl>

        {donated && (
          <Rise order={1} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-leaf/10 px-4 py-3">
            <p className="min-w-0 flex-1 text-[13px] leading-5 text-leaf-ink">
              {card.step === STEP_THANKED
                ? "They gave and have been thanked. They are left alone for six months after the gift. Then the card leaves this column by itself and they go back on the list."
                : "They gave after you reached out. Thank them: log a call, email or card below, or mark them as thanked."}
            </p>
            <div className="flex shrink-0 gap-2">
              {card.step === STEP_DONATED && steps.includes(STEP_THANKED) && (
                <Button size="lg" onClick={() => onMove(card, STEP_THANKED)}>
                  Mark as thanked
                </Button>
              )}
              <Button variant="outline" size="lg" className="bg-card" onClick={() => onMove(card, steps[0])}>
                Put back on the list now
              </Button>
            </div>
          </Rise>
        )}

        {ranked && !donated && (
          <Rise order={1}>
            <RankWhy ranked={ranked} rank={card.rank} byExpected={card.orderedBy === "expected_value"} />
          </Rise>
        )}

        {ranked && (
          <Rise order={2}>
            <Heading>Why this donor</Heading>
            <p className="mt-2 text-sm leading-[22px]">{ranked.reason}</p>
            {card.checkStatus && (
              <p className="mt-2 flex items-start gap-2 rounded-md bg-amber-100 dark:bg-amber-400/15 px-2.5 py-2 text-[13px] leading-5 text-amber-900 dark:text-amber-200">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                The monthly status and the gift records disagree. Check the donor&apos;s record before you call.
              </p>
            )}
            {ranked?.categories && (
              <details className="mt-3 rounded-xl border border-border px-3 py-2 text-[13px] transition-colors hover:border-[color-mix(in_oklab,var(--ac)_35%,var(--border))]">
                <summary className="cursor-pointer font-medium text-foreground/80 outline-none select-none focus-visible:ring-2 focus-visible:ring-foreground/60">
                  How this donor was ranked
                  {ranked.likelihood !== undefined && ranked.size !== undefined && (
                    <span className="ml-2 font-normal text-muted-foreground">
                      Giving signals: {ranked.likelihood} of 100 · Gift size: {ranked.size} of 100
                    </span>
                  )}
                </summary>
                <p className="mt-2 text-xs leading-4 text-muted-foreground">
                  Each line is scored 0 to 100 from the export. Giving signals is a score, not a percentage. &quot;Unknown&quot; is left out and never counts against a donor. Lines marked invented come from a made-up capacity file used for the demo.
                </p>
              <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
                {(Object.values(ranked.categories) as NonNullable<typeof ranked.categories>[keyof NonNullable<typeof ranked.categories>][]).map((category) => (
                  <div key={category.label} className="rounded-lg border border-border px-3 py-2">
                    <p className="flex items-baseline justify-between text-[13px] font-semibold">
                      {category.label}
                      <span className="tabular-nums">{category.score === null ? "unknown" : category.score}</span>
                    </p>
                    <ul className="mt-1 grid gap-0.5">
                      {category.items.map((item) => (
                        <li key={item.label} className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground" title={item.note}>
                          <span className="truncate">
                            {item.label}
                            {item.invented && <span className="ml-1 rounded border border-dashed border-foreground/30 px-1 text-[10px]">invented</span>}
                          </span>
                          <span className="shrink-0 tabular-nums">{item.score === null ? "unknown" : item.score}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              </details>
            )}
            {!donated && <ModelNote ranked={ranked} report={modelReport} />}
            {ranked.facts && ranked.facts.length > 0 && (
              <details className="mt-3 rounded-xl border border-border px-3 py-2 text-[13px] transition-colors hover:border-[color-mix(in_oklab,var(--ac)_35%,var(--border))]" open>
                <summary className="cursor-pointer font-medium text-foreground/80 outline-none select-none focus-visible:ring-2 focus-visible:ring-foreground/60">
                  More about this donor
                  <span className="ml-2 font-normal text-muted-foreground">{ranked.facts.length} facts from the files you loaded</span>
                </summary>
                <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
                  {ranked.facts.map((fact) => (
                    <div key={fact.label} className="flex items-baseline justify-between gap-3 border-b border-border/60 py-1 text-xs">
                      <dt className="shrink-0 text-muted-foreground">{fact.label}</dt>
                      <dd className="min-w-0 text-right font-medium text-foreground/90">{fact.value}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
            {factors.length > 0 && (
              <ul className="mt-2.5 flex flex-wrap gap-1.5">
                {factors.map((factor, i) => (
                  <motion.li
                    key={factor.label}
                    initial={{ opacity: 0, scale: 0.8 }}
                    whileInView={{ opacity: 1, scale: 1 }}
                    viewport={{ once: true }}
                    transition={{ type: "spring", stiffness: 420, damping: 22, delay: i * 0.04 }}
                    className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-foreground/85 shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--ac)_16%,transparent)]"
                    style={{ background: tint(10) }}
                  >
                    {factor.label}
                    {factor.invented && <span className="rounded border border-dashed border-foreground/30 px-1 text-[10px] text-muted-foreground">invented for the demo</span>}
                  </motion.li>
                ))}
              </ul>
            )}
          </Rise>
        )}

        <Rise order={3}>
          <Heading aside={<span className="text-xs text-muted-foreground">One click logs it, dated today</span>}>What happened?</Heading>
          <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3" role="group" aria-label="What happened? One click logs it">
            {LOG_OPTIONS.map((o) => {
              const done = active?.key === o.key;
              const open = o.key === "promised" && promiseOpen;
              const lit = done || open;
              return (
                <motion.button
                  key={o.key}
                  type="button"
                  aria-expanded={o.key === "promised" ? promiseOpen : undefined}
                  aria-label={o.key === "promised" ? "Will give later: choose when to follow up" : `Log: ${o.logged}`}
                  onClick={() => (o.key === "promised" ? setPromiseOpen(!promiseOpen) : log(o.key))}
                  whileTap={{ scale: 0.96 }}
                  style={lit ? { background: "var(--ac)", borderColor: "var(--ac)", boxShadow: "0 8px 18px -10px var(--ac)" } : undefined}
                  className={cn(
                    "flex h-12 items-center gap-2.5 rounded-xl border px-2.5 text-[13px] font-medium transition-[background-color,border-color,color,box-shadow,translate] duration-200 outline-none hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-foreground/60 focus-visible:ring-offset-1",
                    lit ? "text-white" : "border-border bg-card hover:border-[color-mix(in_oklab,var(--ac)_50%,var(--border))] hover:shadow-[0_10px_22px_-12px_var(--ac)]",
                  )}
                >
                  <motion.span
                    animate={done ? { scale: [1, 1.28, 1], rotate: [0, -12, 0] } : { scale: 1, rotate: 0 }}
                    transition={{ duration: 0.4, ease: EASE }}
                    className="flex size-7 shrink-0 items-center justify-center rounded-lg"
                    style={{ background: lit ? "rgb(255 255 255 / 0.2)" : tint(11), color: lit ? "white" : "color-mix(in oklab, var(--ac) 70%, var(--foreground))" }}
                  >
                    {done ? <Check className="size-3.5" /> : <o.icon className="size-3.5" />}
                  </motion.span>
                  <span className="truncate">{o.label}</span>
                </motion.button>
              );
            })}
          </div>
          <AnimatePresence initial={false}>{promiseOpen && <PromisePicker today={asOf} onPick={(date) => log("promised", date)} onCancel={() => setPromiseOpen(false)} />}</AnimatePresence>
          <label htmlFor="notes" className="sr-only">
            {active ? `Notes on the entry just logged: ${active.label}` : "Notes for the next thing you log"}
          </label>
          {/* 2000 characters at most: the limit the saved log keeps. */}
          <Textarea
            id="notes"
            value={notes}
            maxLength={2000}
            onChange={(event) => setNotes(event.target.value.slice(0, 2000))}
            onBlur={() => flushNote()}
            placeholder={active ? "Add a note to what you just logged. What did they say?" : "Notes (optional). Type first, or after you click: they go with what you log."}
            className="mt-2 min-h-[72px] rounded-xl bg-card focus-visible:border-[color-mix(in_oklab,var(--ac)_60%,var(--border))] focus-visible:ring-[color-mix(in_oklab,var(--ac)_25%,transparent)]"
          />
        </Rise>

        <Rise order={5}>
          <Heading>Labels</Heading>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {allLabels.map((label) => {
              const on = card.labels.includes(label);
              return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onToggleLabel(card.constituentId, label)}
                  className={cn(
                    "h-7 rounded-full border px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-foreground/60",
                    on ? "border-sky-300 dark:border-sky-400/40 bg-sky-100 dark:bg-sky-400/15 text-sky-900 dark:text-sky-200" : "border-border bg-card text-foreground/70 hover:border-foreground/40",
                  )}
                >
                  {label}
                </button>
              );
            })}
            <form
              className="flex items-center gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                if (!newLabel.trim()) return;
                onToggleLabel(card.constituentId, newLabel);
                setNewLabel("");
              }}
            >
              <input
                value={newLabel}
                maxLength={30}
                aria-label="New label"
                placeholder="New label, such as Board contact"
                onChange={(event) => setNewLabel(event.target.value)}
                className="h-7 w-56 rounded-full border border-border bg-card px-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-foreground/60"
              />
              <Button type="submit" variant="outline" size="sm" disabled={!newLabel.trim()}>
                Add
              </Button>
            </form>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">Your own labels, for anything you want to remember or filter by. They are saved on this laptop and never change the ranking.</p>
        </Rise>

        <Rise order={6}>
          <Heading>Move to</Heading>
          <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Move to another step">
            {steps.map((step, i) => (
              <span key={step} className="flex items-center gap-1.5">
                {i > 0 && <ArrowRight aria-hidden className="size-3 text-muted-foreground/60" />}
                <button
                  type="button"
                  aria-pressed={card.step === step}
                  disabled={card.step === step}
                  onClick={() => onMove(card, step)}
                  style={{ "--to": stepColor(step), ...(card.step === step ? { background: tint(14), borderColor: "var(--ac)" } : null) } as CSSProperties}
                  className={cn(
                    "flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-[background-color,border-color,box-shadow,translate] duration-200 outline-none focus-visible:ring-2 focus-visible:ring-foreground/60",
                    card.step === step
                      ? "text-foreground"
                      : "border-border bg-card text-foreground/80 hover:-translate-y-px hover:border-[color-mix(in_oklab,var(--to)_65%,var(--border))] hover:bg-[color-mix(in_oklab,var(--to)_9%,var(--card))] hover:shadow-[0_8px_16px_-10px_var(--to)]",
                  )}
                >
                  <span aria-hidden className="size-1.5 rounded-full" style={{ background: stepColor(step) }} />
                  {stepLabel(step)}
                </button>
              </span>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">Saying what happened moves the card for you. Use these only to move it by hand. Moving a donor back to the first step starts them afresh.</p>
        </Rise>

        {history.length > 0 && (
          <Rise order={7}>
            <Heading>History</Heading>
            <ul className="mt-3 flex flex-col">
              {history.map((entry, i) => (
                <HistoryRow key={entry.key} entry={entry} asOf={asOf} last={i === history.length - 1} order={i} />
              ))}
            </ul>
            {card.history.length > history.length && <p className="mt-1.5 text-xs text-muted-foreground">And {card.history.length - history.length} earlier.</p>}
          </Rise>
        )}
      </div>

      <footer className="flex items-center justify-between gap-3 border-t border-[color-mix(in_oklab,var(--ac)_16%,var(--border))] px-6 py-3.5" style={{ background: `linear-gradient(0deg, ${tint(7)}, ${tint(2)}), color-mix(in oklab, var(--muted) 40%, transparent)` }}>
        <motion.p key={active?.id ?? "nothing"} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: EASE }} role="status" className="min-w-0 truncate text-xs text-muted-foreground">
          {active ? (
            <>
              Logged <span className="font-medium text-foreground">{active.label}</span> today ({dayMonth(asOf, asOf)}). Notes you type are added to it.
            </>
          ) : (
            "Click what happened: it is logged at once. Nothing is sent to the donor."
          )}
        </motion.p>
        <div className="flex shrink-0 gap-2">
          {active && (
            <Button
              variant="outline"
              size="lg"
              onClick={() => {
                pendingNote.current = null;
                onUndo(active.id);
                setLogged(null);
              }}
            >
              <Undo2 />
              Undo
            </Button>
          )}
          <Button size="lg" style={{ background: "var(--ac)", color: "white", boxShadow: "0 10px 22px -10px var(--ac)" }} className="transition-[background-color,box-shadow,transform] active:scale-95" onClick={onClose}>
            Done
          </Button>
        </div>
      </footer>
    </>
  );
}

/** Opens when a card is clicked: the donor, the next step, what to say, the one-click log buttons, and notes. */
export function CardDialog({
  card,
  steps,
  asOf,
  allLabels,
  onToggleLabel,
  assignees,
  onAssign,
  onLog,
  onEditNotes,
  onUndo,
  loadDetail,
  onMove,
  onClose,
  modelReport = null,
  noRateWhy = null,
}: {
  onEditNotes: (activityId: string, notes: string) => void;
  onUndo: (activityId: string) => void;
  loadDetail?: (constituentId: string) => Promise<RankedDonor | null>;
  modelReport?: ModelReport | null;
  noRateWhy?: string | null;
  card: BoardCard | null;
  steps: string[];
  asOf: string;
  allLabels: string[];
  onToggleLabel: (constituentId: string, label: string) => void;
  assignees: string[];
  onAssign: (constituentId: string, name: string | null, exportOwner: string | null) => void;
  onLog: (card: BoardCard, choice: LogChoice) => string | null;
  onMove: (card: BoardCard, step: string) => void;
  onClose: () => void;
}) {
  // Keep showing the last donor while the pop-up fades out.
  const [kept, setKept] = useState<BoardCard | null>(card);
  if (card && card !== kept) setKept(card);
  const shown = card ?? kept;
  const scroller = useRef<HTMLDivElement>(null);

  return (
    <Dialog open={card !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="gap-0 overflow-hidden rounded-2xl p-0 shadow-[0_0_0_1px_color-mix(in_oklab,var(--ac)_24%,transparent),0_36px_80px_-28px_color-mix(in_oklab,var(--ac)_55%,transparent),0_14px_36px_-18px_rgb(0_0_0/0.35)] ring-0 data-open:duration-300 data-open:ease-[cubic-bezier(0.3,1.35,0.6,1)] data-open:zoom-in-90 data-open:slide-in-from-bottom-3 sm:max-w-[680px]" initialFocus={scroller} style={{ "--ac": shown ? stepColor(shown.step) : "#3b6fe0" } as CSSProperties}>
        {shown && <CardDialogBody key={shown.key} card={shown} steps={steps} asOf={asOf} allLabels={allLabels} onToggleLabel={onToggleLabel} assignees={assignees} onAssign={onAssign} onLog={onLog} onEditNotes={onEditNotes} onUndo={onUndo} loadDetail={loadDetail} onMove={onMove} onClose={onClose} scroller={scroller} modelReport={modelReport} noRateWhy={noRateWhy} />}
      </DialogContent>
    </Dialog>
  );
}
