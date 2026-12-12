"use client";

import { memo, type ComponentType, type ReactNode } from "react";
import { useDraggable } from "@dnd-kit/core";
import { Check, Heart, Mail, Phone, Send, TriangleAlert, Users } from "lucide-react";
import { dollars } from "@/lib/logic";
import { cn } from "@/lib/utils";
import { NEXT_LABEL, TOUCH_LABEL, isDonatedStep, type BoardCard, type NextAction, type TouchKind } from "./pipeline";

type IconType = ComponentType<{ className?: string; strokeWidth?: number }>;

const NEXT_ICON: Record<NextAction, IconType> = { call: Phone, email: Mail, card: Send, thank: Heart, done: Check };
const TOUCH_ICON: Record<TouchKind, IconType> = { called: Phone, emailed: Mail, mailed: Send, met: Users };

const TAG_TONE = {
  /** The one thing to do next: the strongest tag on the card. */
  next: "border border-foreground/20 bg-card text-foreground",
  /** What has already been tried. */
  done: "bg-muted text-muted-foreground",
  good: "bg-leaf/10 text-leaf-ink",
  warn: "bg-amber-100 text-amber-900",
} as const;

export function Tag({ tone, icon: Icon, children }: { tone: keyof typeof TAG_TONE; icon?: IconType; children: ReactNode }) {
  return (
    <span className={cn("inline-flex h-[22px] shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] leading-none font-medium whitespace-nowrap", TAG_TONE[tone])}>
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
        <span className="ml-1 text-[11px] font-normal text-muted-foreground">{foodDrive ? "food drive" : "gift"}</span>
      </span>
    );
  }
  if (card.yearlyValue === null) return null;
  return (
    <span className="shrink-0 text-sm font-semibold tabular-nums" title="Yearly value: the average given per fiscal year in the years they gave">
      {dollars(card.yearlyValue)}
      <span className="ml-0.5 text-[11px] font-normal text-muted-foreground">/yr</span>
    </span>
  );
}

/** What a card looks like. Used on the board and for the copy that follows the pointer while dragging. */
export function CardFace({ card, topCount, lifted = false }: { card: BoardCard; topCount: number; lifted?: boolean }) {
  const donated = isDonatedStep(card.step);
  return (
    <div
      className={cn(
        "rounded-lg border border-border bg-card px-3 pt-2 pb-2.5 text-left shadow-[0_1px_1px_rgb(0_0_0/0.03)] transition-[border-color,box-shadow] duration-150",
        "group-hover/donor:border-foreground/25 group-hover/donor:shadow-[0_3px_10px_-3px_rgb(0_0_0/0.12)]",
        lifted && "rotate-[1.25deg] border-foreground/25 shadow-[0_16px_36px_-10px_rgb(0_0_0/0.28)]",
      )}
    >
      <div className="flex items-start gap-2">
        {card.rank !== null && (
          <span
            className={cn(
              "mt-px w-[18px] shrink-0 text-xs leading-5 font-semibold tabular-nums",
              card.rank <= topCount ? "text-brand-ink" : "text-muted-foreground/70",
            )}
            aria-label={`Rank ${card.rank}`}
          >
            {card.rank}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="truncate text-sm leading-5 font-semibold" title={card.name}>
              {card.name}
            </p>
            <Amount card={card} />
          </div>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="font-mono text-[11px]">{card.constituentId}</span>
            <span aria-hidden>·</span>
            <span className="truncate">{card.type}</span>
          </p>
          <p className={cn("mt-1.5 line-clamp-2 text-[13px] leading-[18px]", donated ? "font-medium text-leaf-ink" : "text-foreground/80")}>{card.statusLine}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1.5">
            {card.touches.map((touch) => (
              <Tag key={touch} tone="done" icon={TOUCH_ICON[touch]}>
                {TOUCH_LABEL[touch]}
              </Tag>
            ))}
            {card.checkStatus && (
              <Tag tone="warn" icon={TriangleAlert}>
                Check status
              </Tag>
            )}
            {card.thank?.thankOnly && <Tag tone="warn">Thank only</Tag>}
            <NextTag action={card.nextAction} />
            {card.ranked?.likelihood !== undefined && card.ranked.size !== undefined && (
              <span className="text-xs whitespace-nowrap text-muted-foreground" title={`Likelihood ${card.ranked.likelihood} (will they give?) and Size ${card.ranked.size} (how much?), each out of 100. Priority = Likelihood × Size ÷ 100.`}>
                L <span className="font-semibold text-foreground tabular-nums">{card.ranked.likelihood}</span> · S <span className="font-semibold text-foreground tabular-nums">{card.ranked.size}</span>
              </span>
            )}
            {card.chance && (
              <span
                className="ml-auto text-xs whitespace-nowrap text-muted-foreground"
                title={`Chance of giving by June: ${card.chance.percent}% (${card.chance.similarCount} similar donors last year). ${card.chance.basis}`}
              >
                <span className="font-semibold text-foreground tabular-nums">{card.chance.percent}%</span> chance
                <span className="tabular-nums"> · {card.chance.similarCount} similar</span>
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A card on the board: click (or Enter) opens it, dragging moves it to another step. */
export const DonorCard = memo(function DonorCard({
  card,
  topCount,
  onOpen,
}: {
  card: BoardCard;
  topCount: number;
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
      aria-label={`${card.name}, ${card.constituentId}. ${card.statusLine} ${NEXT_LABEL[card.nextAction]}. Open to log what happened.`}
      onClick={() => onOpen(card.key)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen(card.key);
        }
      }}
      className={cn(
        "group/donor cursor-pointer touch-manipulation rounded-lg outline-none select-none focus-visible:ring-2 focus-visible:ring-foreground/60 focus-visible:ring-offset-2 focus-visible:ring-offset-muted",
        isDragging && "opacity-35",
      )}
    >
      <CardFace card={card} topCount={topCount} />
    </div>
  );
});
