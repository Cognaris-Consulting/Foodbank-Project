"use client";

import { memo, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { useDraggable } from "@dnd-kit/core";
import { motion } from "motion/react";
import { Check, Clock, Heart, Mail, Phone, Send, TriangleAlert, Users } from "lucide-react";
import { dollars } from "@/lib/logic";
import { cn } from "@/lib/utils";
import { NEXT_LABEL, TOUCH_LABEL, isDonatedStep, scoreBreakdown, stepColor, type BoardCard, type NextAction, type TouchKind } from "./pipeline";

type IconType = ComponentType<{ className?: string; strokeWidth?: number }>;

const NEXT_ICON: Record<NextAction, IconType> = { call: Phone, email: Mail, card: Send, thank: Heart, done: Check };
const TOUCH_ICON: Record<TouchKind, IconType> = { called: Phone, emailed: Mail, mailed: Send, met: Users };

const TAG_TONE = {
  /** The one thing to do next: the strongest tag on the card. */
  next: "bg-foreground text-background",
  /** What has already been tried. */
  done: "bg-muted text-muted-foreground",
  good: "bg-leaf/10 text-leaf-ink",
  warn: "bg-amber-100 text-amber-900",
  /** A label staff made. */
  label: "bg-sky-100 text-sky-900",
  late: "bg-brand/10 text-brand-ink",
} as const;

export function Tag({ tone, icon: Icon, title, children }: { tone: keyof typeof TAG_TONE; icon?: IconType; title?: string; children: ReactNode }) {
  return (
    <span title={title} className={cn("inline-flex h-[22px] shrink-0 items-center gap-1 rounded-full px-2 text-[11px] leading-none font-medium whitespace-nowrap", TAG_TONE[tone])}>
      {Icon && <Icon className="size-3" strokeWidth={2.25} />}
      {children}
    </span>
  );
}

export function NextTag({ action }: { action: NextAction }) {
  return (
    <Tag tone={action === "done" ? "good" : "next"} icon={NEXT_ICON[action]}>
      {NEXT_LABEL[action]}
    </Tag>
  );
}

/** The figure in the card's top corner: yearly value, or the gift waiting for a thank-you. */
function Amount({ card }: { card: BoardCard }) {
  if (card.thank) {
    const foodDrive = card.thank.in_kind_pounds !== null;
    return (
      <span className="shrink-0 text-sm font-semibold tabular-nums" title="The gift waiting for a thank-you">
        {foodDrive ? `${card.thank.in_kind_pounds!.toLocaleString("en-US")} lb` : dollars(card.thank.amount)}
      </span>
    );
  }
  if (card.yearlyValue === null) return null;
  return (
    <span className="shrink-0 text-sm font-semibold tabular-nums" title="What they give in a usual year: the average per fiscal year in the years they gave">
      {dollars(card.yearlyValue)}
      <span className="ml-0.5 text-[11px] font-normal text-muted-foreground">/yr</span>
    </span>
  );
}

/** The formula's score as a bar, with the pieces behind it, so the order of the list explains itself. */
function ScoreMeter({ card, topScore }: { card: BoardCard; topScore: number }) {
  if (!card.ranked || card.rank === null) return null;
  const { score, parts, formula } = scoreBreakdown(card.ranked);
  const width = topScore > 0 ? Math.max(6, Math.round((score / topScore) * 100)) : 0;
  return (
    <div className="mt-2" title={`Score ${score}: ${formula}. ${parts.map((p) => `${p.label} ${p.text}`).join(", ")}. Open the card to see why.`}>
      <div className="flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-foreground/[0.07]">
          <motion.div
            className="h-full rounded-full"
            style={{ background: `linear-gradient(90deg, color-mix(in oklab, ${stepColor(card.step)} 55%, white), ${stepColor(card.step)})` }}
            initial={{ width: 0 }}
            animate={{ width: `${width}%` }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          />
        </div>
        <span className="w-7 text-right text-xs font-semibold tabular-nums">{score}</span>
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
    backgroundColor: `color-mix(in oklab, #f8001b ${Math.round(5 + heat * 13)}%, white)`,
    borderColor: `rgb(248 0 27 / ${0.2 + heat * 0.4})`,
  };
}

/** What a card looks like. Used on the board and for the copy that follows the pointer while dragging. */
export function CardFace({ card, topCount, topScore = 0, lifted = false }: { card: BoardCard; topCount: number; topScore?: number; lifted?: boolean }) {
  const donated = isDonatedStep(card.step);
  const top = card.rank !== null && card.rank <= topCount;
  return (
    <div
      style={card.overdue ? overdueStyle(card.overdue.heat) : undefined}
      className={cn(
        "rounded-xl border border-border/80 bg-card px-3 pt-2.5 pb-3 text-left shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition-[border-color,box-shadow,transform] duration-200 ease-out",
        "group-hover/donor:-translate-y-0.5 group-hover/donor:border-foreground/20 group-hover/donor:shadow-[0_8px_20px_-8px_rgb(0_0_0/0.18)]",
        lifted && "scale-[1.03] rotate-[1.5deg] border-foreground/20 shadow-[0_22px_44px_-12px_rgb(0_0_0/0.32)]",
      )}
    >
      <div className="flex items-center gap-2">
        {card.rank !== null && (
          <span
            className={cn(
              "flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1 text-[11px] font-semibold tabular-nums",
              top ? "bg-foreground text-background" : "bg-muted text-muted-foreground",
            )}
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
      <ScoreMeter card={card} topScore={topScore} />
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <NextTag action={card.nextAction} />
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
        {card.thank?.thankOnly && <Tag tone="warn">Thank only</Tag>}
        {card.labels.map((label) => (
          <Tag key={label} tone="label">
            {label}
          </Tag>
        ))}
        {card.chance && (
          <span
            className="ml-auto text-xs whitespace-nowrap text-muted-foreground"
            title={`Chance of giving by June: ${card.chance.percent}% (${card.chance.similarCount} similar donors last year). ${card.chance.basis}`}
          >
            <span className="font-semibold text-foreground tabular-nums">{card.chance.percent}%</span> chance
          </span>
        )}
      </div>
    </div>
  );
}

/** A card on the board: click (or Enter) opens it, dragging moves it to another step. */
export const DonorCard = memo(function DonorCard({
  card,
  topCount,
  topScore,
  onOpen,
}: {
  card: BoardCard;
  topCount: number;
  topScore: number;
  onOpen: (key: string) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.key, data: { constituentId: card.constituentId, step: card.step } });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      role="button"
      tabIndex={0}
      aria-label={`${card.name}, ${card.constituentId}. ${card.statusLine} ${NEXT_LABEL[card.nextAction]}. ${card.overdue ? card.overdue.label + ". " : ""}Open to log what happened.`}
      onClick={() => onOpen(card.key)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(card.key);
        }
      }}
      className={cn(
        "group/donor cursor-pointer touch-manipulation rounded-xl outline-none select-none focus-visible:ring-2 focus-visible:ring-foreground/60 focus-visible:ring-offset-2 focus-visible:ring-offset-muted",
        isDragging && "opacity-30",
      )}
    >
      <CardFace card={card} topCount={topCount} topScore={topScore} />
    </div>
  );
});
