"use client";

import { memo, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { useDraggable } from "@dnd-kit/core";
import { motion } from "motion/react";
import { CalendarClock, Clock, Gift, Mail, Phone, Send, TriangleAlert, UserRound, Users } from "lucide-react";
import { dollars } from "@/lib/logic";
import { cn } from "@/lib/utils";
import { STEP_DONATED, STEP_THANKED, TOUCH_LABEL, dayMonth, isDonatedStep, scoreBreakdown, stepColor, type BoardCard, type TouchKind } from "./pipeline";
import { NEXT_STEP_ICON, QUICK_KEYS, QUICK_LABEL, logOption, type LogKey } from "./log-choices";
import { expectedDollarsText, groupRateText } from "./wording";

type IconType = ComponentType<{ className?: string; strokeWidth?: number }>;

const TOUCH_ICON: Record<TouchKind, IconType> = { called: Phone, emailed: Mail, mailed: Send, met: Users };

const TAG_TONE = {
  /** What has already been tried. */
  done: "bg-muted text-muted-foreground",
  good: "bg-leaf/10 text-leaf-ink",
  warn: "bg-amber-100 dark:bg-amber-400/15 text-amber-900 dark:text-amber-200",
  /** A label staff made. */
  label: "bg-sky-100 dark:bg-sky-400/15 text-sky-900 dark:text-sky-200",
  late: "bg-brand/10 text-brand-ink",
  /** A promise: in the Responded column's colour, where promises wait. */
  promise: "bg-[color-mix(in_oklab,#8257e5_13%,var(--card))] text-[color-mix(in_oklab,#8257e5_70%,var(--foreground))]",
} as const;

export function Tag({ tone, icon: Icon, title, className, children }: { tone: keyof typeof TAG_TONE; icon?: IconType; title?: string; className?: string; children: ReactNode }) {
  return (
    <span title={title} className={cn("inline-flex h-[22px] shrink-0 items-center gap-1 rounded-full px-2 text-[11px] leading-none font-medium whitespace-nowrap", TAG_TONE[tone], className)}>
      {Icon && <Icon className="size-3" strokeWidth={2.25} />}
      {children}
    </span>
  );
}

/** The figure in the card's top corner: what they give in a usual year. */
function Amount({ card }: { card: BoardCard }) {
  if (card.yearlyValue === null) return null;
  return (
    <span className="shrink-0 text-sm font-semibold tabular-nums" title="What they give in a usual year: the average per fiscal year in the years they gave">
      {dollars(card.yearlyValue)}
      <span className="ml-0.5 text-[11px] font-normal text-muted-foreground">/yr</span>
    </span>
  );
}

/** The formula's score as a bar, with the pieces behind it, so the order of the list explains itself. */
function ScoreMeter({ card, topScore, still }: { card: BoardCard; topScore: number; still: boolean }) {
  if (!card.ranked || card.rank === null) return null;
  const { score, parts, formula } = scoreBreakdown(card.ranked);
  // Ordered by expected dollars: the bar and the figure show expected dollars, the formula's pieces stay below.
  const byExpected = card.orderedBy === "expected_value";
  const measure = byExpected ? (card.expectedValue ?? 0) : score;
  const width = topScore > 0 && measure > 0 ? Math.max(6, Math.round((measure / topScore) * 100)) : 0;
  const title = byExpected
    ? `Expected ${expectedDollarsText(card.expectedValue)}: how often donors like this gave, times the likely gift. Formula score ${score} (${formula}). Open the card to see why.`
    : `Score ${score}: ${formula}. ${parts.map((p) => `${p.label} ${p.text}`).join(", ")}. Open the card to see why.`;
  return (
    <div className="mt-2" title={title}>
      <div className="flex items-center gap-2">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-foreground/[0.07]">
          <motion.div
            className="h-full rounded-full"
            style={{ background: `linear-gradient(90deg, color-mix(in oklab, ${stepColor(card.step)} 55%, var(--card)), ${stepColor(card.step)})` }}
            initial={still ? false : { width: 0 }}
            animate={{ width: `${width}%` }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          />
        </div>
        {byExpected ? (
          <span className="text-right text-xs font-semibold whitespace-nowrap tabular-nums">Expected {expectedDollarsText(card.expectedValue)}</span>
        ) : (
          <span className="w-7 text-right text-xs font-semibold tabular-nums">{score}</span>
        )}
      </div>
      <p className="mt-1 truncate text-[11px] text-muted-foreground">
        {parts.slice(0, 4).filter((p) => p.text !== "none").map((p, i) => (
          <span key={p.label}>
            {i > 0 && <span aria-hidden> · </span>}
            {p.label} <span className="font-medium text-foreground/75 tabular-nums">{p.text.replace(" of 100", "")}</span>
          </span>
        ))}
      </p>
    </div>
  );
}

/** A flat red tint that deepens the longer the card has waited. */
function overdueStyle(heat: number): CSSProperties {
  return {
    backgroundColor: `color-mix(in oklab, #f8001b ${Math.round(5 + heat * 13)}%, var(--card))`,
    borderColor: `rgb(248 0 27 / ${0.2 + heat * 0.4})`,
  };
}

/**
 * What a card looks like. Used on the board and for the copy that follows the pointer while dragging.
 * `lifted` gives it the shadow of a card in the air. `still` draws the score bar at full length straight away.
 */
export function CardFace({ card, topCount, topScore = 0, lifted = false, still = false, asOf, quickLogRoom = false }: { card: BoardCard; topCount: number; topScore?: number; lifted?: boolean; still?: boolean; asOf?: string; /** Leaves a strip free at the bottom for the quick-log buttons, so they never sit on top of the words. */ quickLogRoom?: boolean }) {
  const donated = isDonatedStep(card.step);
  const top = card.rank !== null && card.rank <= topCount;
  // Dates on the card show the year only when it is not this year.
  const day = (date: string) => dayMonth(date, asOf ?? date);
  const next = !donated ? (card.ranked?.nextStepDetail ?? null) : null;
  const NextIcon = next ? NEXT_STEP_ICON[next.action] : null;
  return (
    <div
      style={{ "--step": stepColor(card.step), ...(card.overdue ? overdueStyle(card.overdue.heat) : null) } as CSSProperties}
      className={cn(
        "rounded-xl border border-border/80 bg-card px-3 pt-2.5 text-left shadow-[0_1px_2px_rgb(0_0_0/0.05)] transition-[border-color,box-shadow,transform] duration-200 ease-out",
        quickLogRoom ? "pb-10" : "pb-3",
        "group-hover/donor:-translate-y-0.5 group-hover/donor:border-[color-mix(in_oklab,var(--step)_45%,var(--border))] group-hover/donor:shadow-[0_12px_26px_-10px_color-mix(in_oklab,var(--step)_55%,transparent),0_2px_6px_-2px_rgb(0_0_0/0.08)]",
        lifted && "border-[color-mix(in_oklab,var(--step)_50%,var(--border))] shadow-[0_24px_48px_-12px_color-mix(in_oklab,var(--step)_45%,transparent),0_10px_24px_-10px_rgb(0_0_0/0.3)]",
      )}
    >
      <div className="flex items-center gap-2">
        {card.rank !== null && (
          <span
            className={cn(
              "flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1 text-[11px] font-semibold tabular-nums",
              top ? "text-white" : "bg-muted text-muted-foreground",
            )}
            style={
              top
                ? {
                    background: "linear-gradient(135deg, var(--step), color-mix(in oklab, var(--step) 70%, black))",
                    boxShadow: "0 2px 8px -2px color-mix(in oklab, var(--step) 70%, transparent)",
                  }
                : undefined
            }
            aria-label={`Rank ${card.rank}`}
          >
            {card.rank}
          </span>
        )}
        <p className="min-w-0 flex-1 truncate text-sm leading-5 font-semibold" title={`${card.name} · ${card.constituentId} · ${card.type}`}>
          {card.name}
        </p>
        <Amount card={card} />
      </div>
      <p className={cn("mt-1.5 line-clamp-2 text-[13px] leading-[18px]", donated ? "font-medium text-leaf-ink" : "text-foreground/75")}>{card.statusLine}</p>
      {next && NextIcon && (
        // The suggested next step, in the column's colour, so the caller knows what to do before opening the card.
        <p className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[12px] leading-4 font-medium text-[color-mix(in_oklab,var(--step)_62%,var(--foreground))]" title={`Next step: ${next.text}.${next.why ? ` ${next.why}` : ""}`}>
          <span aria-hidden className="flex size-4 shrink-0 items-center justify-center rounded-[5px] bg-[color-mix(in_oklab,var(--step)_14%,var(--card))]">
            <NextIcon className="size-2.5" />
          </span>
          <span className="truncate">{next.text}</span>
        </p>
      )}
      <ScoreMeter card={card} topScore={topScore} still={still} />
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {card.promise?.due && (
          <Tag tone="promise" icon={CalendarClock} title={`They said on ${day(card.promise.promisedOn)} they would give, and no gift has come. Follow up now.`}>
            Promised on {day(card.promise.promisedOn)}
          </Tag>
        )}
        {card.promise && !card.promise.due && (
          <Tag tone="promise" icon={CalendarClock} title={`They said on ${day(card.promise.promisedOn)} they would give. The card goes back to the top of To contact on ${day(card.promise.followUpOn)} if no gift has come.`}>
            Will give: follow up {day(card.promise.followUpOn)}
          </Tag>
        )}
        {card.newGift && (
          <Tag tone="good" icon={Gift} title={card.newGift.count === 1 ? "A gift that arrived since the last export was loaded. Thank them." : `${card.newGift.count} gifts that arrived since the last export was loaded. Thank them.`}>
            New gift {dollars(card.newGift.amount)} on {day(card.newGift.date)}
          </Tag>
        )}
        {card.bigGift && (
          <Tag tone="good" icon={Phone} title="A gift at or above the thank-you call amount in Settings">
            Thank-you call from the CEO
          </Tag>
        )}
        {card.overdue && (
          <Tag tone="late" icon={Clock} title={card.overdue.label}>
            {card.overdue.days}d
          </Tag>
        )}
        {card.touches.map((touch) => (
          <Tag key={touch} tone="done" icon={TOUCH_ICON[touch]}>
            {TOUCH_LABEL[touch]}
          </Tag>
        ))}
        {card.checkStatus && (
          <Tag tone="warn" icon={TriangleAlert}>
            Check
          </Tag>
        )}
        {card.labels.map((label) => (
          <Tag key={label} tone="label">
            {label}
          </Tag>
        ))}
        {card.owner && (
          // Takes only the room left on the line (up to 8.5rem) and shortens the name to fit, so it never adds a line to
          // the card. With almost no room left it shows just the icon; the name stays in the tooltip and the aria-label.
          <span className="@container flex max-w-[8.5rem] min-w-0 grow basis-0">
            <Tag tone="done" icon={UserRound} title={`Assigned to ${card.owner}${card.ownerSetHere ? " (set here, not yet in the CRM)" : ""}`} className="max-w-full min-w-0 shrink px-1.5 @[3.5rem]:px-2">
              <span className="hidden truncate leading-[14px] @[3.5rem]:block">{card.owner}</span>
            </Tag>
          </span>
        )}
      </div>
      {/* What donors like this one did: a group rate with its window and its count, never a chance for this donor. */}
      {card.ranked && !donated && (
        <p className="mt-2 line-clamp-2 text-[11px] leading-[15px] text-muted-foreground" title={card.chance ? `Similar means: ${card.chance.basis}. A count of what happened, not a promise about this donor.` : "There is not yet enough gift history to count how donors like this one gave."}>
          {card.chance ? groupRateText(card.chance) : `Donors like this: ${groupRateText(null).toLowerCase()}`}
        </p>
      )}
    </div>
  );
}

/** The three commonest results as small buttons in a strip of their own at the bottom of the card (the card leaves
 *  room for it, so they never cover the words). Quiet until the card is hovered or focused. Outside the draggable
 *  part, so pressing one never starts a drag. The strip measures itself, so the buttons always stay inside the card:
 *  icon and word when there is room, the word alone on a narrower card, the icon alone on a very narrow one (the
 *  word stays in the tooltip and the aria-label). */
function QuickLog({ card, onQuickLog }: { card: BoardCard; onQuickLog: (card: BoardCard, key: LogKey) => void }) {
  const donated = card.step === STEP_DONATED;
  return (
    <div
      role="group"
      aria-label={`Log a call to ${card.name}`}
      className={cn(
        "@container absolute inset-x-2 bottom-1.5 z-10 flex justify-end gap-1 border-t border-border/60 pt-1 opacity-55",
        "transition-[opacity,transform,border-color] duration-200 ease-out",
        // The card lifts a little on hover; the strip lifts with it.
        "group-hover/donor:-translate-y-0.5 group-hover/donor:border-[color-mix(in_oklab,var(--step)_30%,var(--border))] group-hover/donor:opacity-100 group-focus-within/donor:opacity-100",
      )}
    >
      {QUICK_KEYS.map((key) => {
        const option = logOption(key);
        const Icon = option.icon;
        return (
          <button
            key={key}
            type="button"
            aria-label={`Log for ${card.name}: ${option.logged}${donated && key === "spoke" ? ", which marks them thanked" : ""}`}
            title={donated && key === "spoke" ? "Spoke: logs the call and marks them thanked" : `Log: ${option.logged}, dated today`}
            onClick={(event) => {
              event.stopPropagation();
              onQuickLog(card, key);
            }}
            onKeyDown={(event) => event.stopPropagation()}
            className="flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] whitespace-nowrap font-semibold text-foreground/80 outline-none transition-colors hover:bg-[color-mix(in_oklab,var(--step)_14%,var(--card))] hover:text-[color-mix(in_oklab,var(--step)_70%,var(--foreground))] focus-visible:ring-2 focus-visible:ring-foreground/60"
          >
            <Icon aria-hidden className="size-3 @[11.75rem]:hidden @[14.75rem]:block" />
            <span className="hidden @[11.75rem]:inline">{QUICK_LABEL[key]}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A card on the board: click (or Enter) opens it, dragging moves it to another step. */
export const DonorCard = memo(function DonorCard({
  card,
  topCount,
  topScore,
  dim = false,
  landed = false,
  asOf,
  onOpen,
  onQuickLog,
}: {
  card: BoardCard;
  topCount: number;
  topScore: number;
  /** Faded: its copy is in the air, or still on the way to this place. */
  dim?: boolean;
  /** Just dropped into this column: a ring in the column's colour pulses once around it. */
  landed?: boolean;
  /** Today, for the dates on the card. */
  asOf?: string;
  onOpen: (key: string) => void;
  /** One-click logging from the card face. Not offered in "Donated, thanked". */
  onQuickLog?: (card: BoardCard, key: LogKey) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.key, data: { constituentId: card.constituentId, step: card.step } });
  const quick = onQuickLog && card.step !== STEP_THANKED && !isDragging && !dim;
  const tags = [
    card.promise?.due ? `Promised on ${card.promise.promisedOn}.` : card.promise ? `Will give, follow up ${card.promise.followUpOn}.` : "",
    card.newGift ? `New gift ${dollars(card.newGift.amount)} on ${card.newGift.date}.` : "",
    card.ranked?.nextStepDetail && !isDonatedStep(card.step) ? `Next step: ${card.ranked.nextStepDetail.text}.` : "",
  ].filter(Boolean).join(" ");
  return (
    <div className="group/donor relative" style={{ "--step": stepColor(card.step) } as CSSProperties}>
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      data-card={card.key}
      role="button"
      tabIndex={0}
      aria-label={`${card.name}, ${card.constituentId}. ${card.statusLine}. ${tags}${card.bigGift ? " Thank-you call from the CEO." : ""} ${card.overdue ? card.overdue.label + ". " : ""}${card.owner ? `Assigned to ${card.owner}. ` : ""}Open to log what happened.`}
      onClick={() => onOpen(card.key)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(card.key);
        }
      }}
      className={cn(
        "relative cursor-pointer touch-manipulation rounded-xl outline-none transition-opacity duration-200 select-none focus-visible:ring-2 focus-visible:ring-foreground/60 focus-visible:ring-offset-2 focus-visible:ring-offset-muted",
        (isDragging || dim) && "opacity-30",
      )}
    >
      <CardFace card={card} topCount={topCount} topScore={topScore} asOf={asOf} quickLogRoom={Boolean(quick)} />
      {landed && (
        <motion.span
          aria-hidden
          initial={{ opacity: 0.95, scale: 1 }}
          animate={{ opacity: 0, scale: 1.045 }}
          transition={{ duration: 0.65, ease: "easeOut" }}
          style={{ "--step": stepColor(card.step) } as CSSProperties}
          className="pointer-events-none absolute inset-0 rounded-xl shadow-[0_0_0_2px_var(--step),0_0_22px_2px_color-mix(in_oklab,var(--step)_55%,transparent)]"
        />
      )}
    </div>
    {quick && <QuickLog card={card} onQuickLog={onQuickLog} />}
    </div>
  );
});
