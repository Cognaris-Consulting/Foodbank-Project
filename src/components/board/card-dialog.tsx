"use client";

import { useState, type ComponentType } from "react";
import { ArrowRight, Lightbulb, Mail, Phone, PhoneCall, PhoneMissed, Send, TriangleAlert, Voicemail } from "lucide-react";
import { motion } from "motion/react";
import type { CallResult, Channel, NextStep, RankedDonor } from "@/types";
import { dollars } from "@/lib/logic";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { NextTag } from "./donor-card";
import { STEP_DONATED, STEP_THANKED, dayMonth, isDonatedStep, nextReason, scoreBreakdown, suggestNext, type BoardCard, type HistoryEntry, type NextAction } from "./pipeline";

interface Outcome {
  key: string;
  channel: Channel;
  result: CallResult | null;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

/** The five things that can have happened, straight from the plan. */
const OUTCOMES: Outcome[] = [
  { key: "no_answer", channel: "called", result: "no_answer", label: "Called: no answer", icon: PhoneMissed },
  { key: "left_voicemail", channel: "called", result: "left_voicemail", label: "Called: left voicemail", icon: Voicemail },
  { key: "spoke", channel: "called", result: "spoke", label: "Called: spoke", icon: PhoneCall },
  { key: "emailed", channel: "emailed", result: null, label: "Emailed", icon: Mail },
  { key: "mailed", channel: "mailed", result: null, label: "Mailed a card or letter", icon: Send },
];

export interface LogChoice {
  channel: Channel;
  result: CallResult | null;
  notes: string;
  label: string;
}

/** The formula, taken apart: each piece as a bar, so it is plain why one donor sits above another. */
function RankWhy({ ranked, rank }: { ranked: RankedDonor; rank: number | null }) {
  const { score, formula, parts } = scoreBreakdown(ranked);
  return (
    <section className="rounded-xl border border-border bg-muted/40 p-3.5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-xs font-semibold tracking-[0.07em] text-foreground/70 uppercase">{rank !== null ? `Why they rank #${rank}` : "How they score"}</h3>
        <p className="text-xs text-muted-foreground">
          Score <span className="text-base font-semibold text-foreground tabular-nums">{score}</span>
        </p>
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">{formula}. A longer bar pushes them up the list.</p>
      <ul className="mt-3 grid gap-2.5">
        {parts.map((part, i) => (
          <li key={part.label} className="grid grid-cols-[6.5rem_1fr_4.75rem] items-center gap-x-3">
            <span className="text-[13px] font-medium">{part.label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-foreground/[0.08]">
              <motion.span
                className="block h-full rounded-full bg-foreground/80"
                initial={{ width: 0 }}
                animate={{ width: `${part.value}%` }}
                transition={{ duration: 0.6, delay: 0.08 * i, ease: [0.22, 1, 0.36, 1] }}
              />
            </span>
            <span className="text-right text-[13px] font-semibold whitespace-nowrap tabular-nums">{part.text}</span>
            {part.note && <span className="col-span-3 mt-0.5 text-xs text-muted-foreground">{part.note}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Fact({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-[15px] leading-5 font-semibold tabular-nums">{value}</dd>
      {note && <dd className="mt-0.5 text-xs leading-4 text-muted-foreground">{note}</dd>}
    </div>
  );
}

function Reach({ icon: Icon, known, yes, no }: { icon: ComponentType<{ className?: string }>; known: boolean | null; yes: string; no: string }) {
  if (known === null) return null;
  return (
    <span className={cn("inline-flex items-center gap-1", known ? "text-foreground/80" : "text-muted-foreground")}>
      <Icon className="size-3.5" />
      {known ? yes : no}
    </span>
  );
}

function HistoryRow({ entry, asOf }: { entry: HistoryEntry; asOf: string }) {
  return (
    <li className="grid grid-cols-[4.25rem_1fr] gap-x-3 text-[13px] leading-5">
      <span className="text-muted-foreground tabular-nums">{dayMonth(entry.date, asOf)}</span>
      <span className="min-w-0">
        <span className="font-medium">{entry.verb}</span>
        {entry.detail && <span className="text-foreground/75"> · {entry.detail}</span>}
        {entry.by && <span className="text-muted-foreground"> · {entry.by}</span>}
        {entry.notes && <span className="block text-foreground/75">{entry.notes}</span>}
      </span>
    </li>
  );
}

function CardDialogBody({
  card,
  steps,
  asOf,
  allLabels,
  onToggleLabel,
  onLog,
  onMove,
  onClose,
}: {
  card: BoardCard;
  steps: string[];
  asOf: string;
  allLabels: string[];
  onToggleLabel: (constituentId: string, label: string) => void;
  onLog: (card: BoardCard, choice: LogChoice) => void;
  onMove: (card: BoardCard, step: string) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const outcome = OUTCOMES.find((o) => o.key === picked) ?? null;
  const donated = isDonatedStep(card.step);
  const ranked = card.ranked;

  // The suggestion follows the button that is pressed: "emailed, so call next".
  const reach = { hasPhone: card.hasPhone, hasEmail: card.hasEmail };
  const fallback: NextStep = ranked?.nextStep ?? (card.hasPhone === true ? "call" : card.hasEmail === true ? "email" : "card");
  const lastContact = card.history.find((e) => e.kind !== null) ?? null;
  const basis = outcome
    ? { kind: outcome.channel, detail: outcome.result === "spoke" ? "" : (outcome.result ?? ""), responded: outcome.result === "spoke" }
    : lastContact;
  const next: NextAction = outcome ? suggestNext(basis, reach, fallback) : card.nextAction;
  const why = nextReason(donated ? null : basis, next);

  const factors = ranked?.factors ?? [];
  const history = card.history.slice(0, 8);

  return (
    <>
      <header className="border-b border-border px-5 pt-5 pb-4">
        <div className="flex items-start justify-between gap-4 pr-8">
          <div className="min-w-0">
            <DialogTitle className="truncate text-lg leading-6 font-semibold">{card.name}</DialogTitle>
            <DialogDescription className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[13px]">
              <span className="font-mono text-xs">{card.constituentId}</span>
              <span aria-hidden>·</span>
              <span>{card.type}</span>
              {card.owner && (
                <>
                  <span aria-hidden>·</span>
                  <span>{card.owner}</span>
                </>
              )}
            </DialogDescription>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <Reach icon={Phone} known={card.hasPhone} yes="Phone on file" no="No phone on file" />
          <Reach icon={Mail} known={card.hasEmail} yes="Email on file" no="No email on file" />
        </div>
      </header>

      <div className="flex max-h-[calc(100dvh-15rem)] flex-col gap-5 overflow-y-auto px-5 py-4">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          {card.thank ? (
            <>
              <Fact
                label="Gift to thank"
                value={card.thank.in_kind_pounds !== null ? `${card.thank.in_kind_pounds.toLocaleString("en-US")} lb` : dollars(card.thank.amount)}
                note={`Given ${dayMonth(card.thank.gift_date, asOf)}`}
              />
              <Fact label="Waiting" value={`${card.thank.daysWaiting} days`} note="No thank-you recorded" />
            </>
          ) : (
            <>
              <Fact label="Yearly value" value={card.yearlyValue === null ? "Unknown" : dollars(card.yearlyValue)} note="Average per fiscal year" />
              {donated ? (
                <Fact label="Given since contact" value={dollars(card.givenSinceContact)} note="After the first contact" />
              ) : (
                <Fact
                  label="Donors like this"
                  value={card.chance ? `${Math.round(card.chance.percent / 10)} in 10 gave by June` : "Not enough to count"}
                  note={card.chance ? `Counted from ${card.chance.similarCount} similar donors last year. Not a prediction about this donor` : "Fewer than 20 similar donors last year"}
                />
              )}
              {ranked?.suggestedAsk && <Fact label="Past gifts suggest asking" value={`${dollars(ranked.suggestedAsk.low)} to ${dollars(ranked.suggestedAsk.high)}`} note={ranked.suggestedAsk.basis} />}
              {ranked?.lastGiftDate && ranked.lastGiftAmount !== null && <Fact label="Last gift" value={dollars(ranked.lastGiftAmount)} note={dayMonth(ranked.lastGiftDate, asOf)} />}
            </>
          )}
        </dl>

        {donated && (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-leaf/10 px-3 py-2.5">
            <p className="min-w-0 flex-1 text-[13px] leading-5 text-leaf-ink">
              {card.step === STEP_THANKED
                ? "They gave and have been thanked. The card leaves this column by itself 60 days after the gift, and they become a possible donor again."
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
          </section>
        )}

        {ranked && !card.thank && !donated && <RankWhy ranked={ranked} rank={card.rank} />}

        {(ranked || card.thank) && (
          <section>
            <h3 className="text-xs font-semibold tracking-[0.07em] text-foreground/70 uppercase">Why this donor</h3>
            <p className="mt-1.5 text-sm leading-[22px]">{card.thank ? card.thank.reason : ranked!.reason}</p>
            {card.checkStatus && (
              <p className="mt-2 flex items-start gap-2 rounded-md bg-amber-100 px-2.5 py-2 text-[13px] leading-5 text-amber-900">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                The monthly status and the gift records disagree. Check the donor&apos;s record before you call.
              </p>
            )}
            {ranked?.categories && (
              <details className="mt-3 rounded-lg border border-border px-3 py-2 text-[13px]">
                <summary className="cursor-pointer font-medium text-foreground/80 outline-none select-none focus-visible:ring-2 focus-visible:ring-foreground/60">
                  How this donor was ranked
                  {ranked.likelihood !== undefined && ranked.size !== undefined && (
                    <span className="ml-2 font-normal text-muted-foreground">
                      Likely to give: {ranked.likelihood} of 100 · Size of gift: {ranked.size} of 100
                    </span>
                  )}
                </summary>
                <p className="mt-2 text-xs leading-4 text-muted-foreground">
                  Each line is scored 0 to 100 from the export. &quot;Unknown&quot; is left out and never counts against a donor. Lines marked invented come from a made-up capacity file used for the demo.
                  {ranked.model && ` A separate prediction gives a ${ranked.model.chance60Pct}% chance of a gift in the next 60 days; it is shown for interest and is not used for the ranking.`}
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
            {factors.length > 0 && (
              <ul className="mt-2.5 flex flex-wrap gap-1.5">
                {factors.map((factor) => (
                  <li key={factor.label} className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs text-foreground/80">
                    {factor.label}
                    {factor.invented && <span className="rounded border border-dashed border-foreground/30 px-1 text-[10px] text-muted-foreground">invented for the demo</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section>
          <h3 className="text-xs font-semibold tracking-[0.07em] text-foreground/70 uppercase">What happened?</h3>
          <div className="mt-2 grid grid-cols-6 gap-2" role="group" aria-label="What happened">
            {OUTCOMES.map((o, i) => (
              <button
                key={o.key}
                type="button"
                aria-pressed={picked === o.key}
                onClick={() => setPicked(picked === o.key ? null : o.key)}
                className={cn(
                  "flex h-11 items-center justify-center gap-2 rounded-lg border px-2 text-[13px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-foreground/60 focus-visible:ring-offset-1",
                  i < 3 ? "col-span-2" : "col-span-3",
                  picked === o.key ? "border-foreground bg-foreground text-background" : "border-border bg-card hover:border-foreground/40 hover:bg-muted/60",
                )}
              >
                <o.icon className="size-4 shrink-0" />
                <span className="truncate">{o.label}</span>
              </button>
            ))}
          </div>
          <label htmlFor="notes" className="sr-only">
            Notes
          </label>
          <Textarea id="notes" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Notes (optional). What did they say?" className="mt-2 min-h-[72px] bg-card" />
        </section>

        <section className="flex items-start gap-3 rounded-lg border border-border bg-muted/50 px-3 py-2.5">
          <Lightbulb className="mt-0.5 size-4 shrink-0 text-foreground/60" />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
              Suggested next step
              <NextTag action={next} />
            </p>
            <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{why}</p>
          </div>
        </section>

        <section>
          <h3 className="text-xs font-semibold tracking-[0.07em] text-foreground/70 uppercase">Labels</h3>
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
                    "h-7 rounded-md border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-foreground/60",
                    on ? "border-sky-300 bg-sky-100 text-sky-900" : "border-border bg-card text-foreground/70 hover:border-foreground/40",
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
                className="h-7 w-56 rounded-md border border-border bg-card px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-foreground/60"
              />
              <Button type="submit" variant="outline" size="sm" disabled={!newLabel.trim()}>
                Add
              </Button>
            </form>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">Your own labels, for anything you want to remember or filter by. They are saved on this laptop and never change the ranking.</p>
        </section>

        <section>
          <h3 className="text-xs font-semibold tracking-[0.07em] text-foreground/70 uppercase">Move to</h3>
          <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Move to another step">
            {steps.map((step, i) => (
              <span key={step} className="flex items-center gap-1.5">
                {i > 0 && <ArrowRight aria-hidden className="size-3 text-muted-foreground/60" />}
                <button
                  type="button"
                  aria-pressed={card.step === step}
                  disabled={card.step === step}
                  onClick={() => onMove(card, step)}
                  className={cn(
                    "h-7 rounded-md border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-foreground/60",
                    card.step === step ? "border-foreground/80 bg-foreground/[0.06] text-foreground" : "border-border bg-card text-foreground/80 hover:border-foreground/40",
                  )}
                >
                  {step}
                </button>
              </span>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">Saying what happened moves the card for you. Use these only to move it by hand. Moving a donor back to the first step starts them afresh.</p>
        </section>

        {history.length > 0 && (
          <section>
            <h3 className="text-xs font-semibold tracking-[0.07em] text-foreground/70 uppercase">History</h3>
            <ul className="mt-2 flex flex-col gap-1.5">
              {history.map((entry) => (
                <HistoryRow key={entry.key} entry={entry} asOf={asOf} />
              ))}
            </ul>
            {card.history.length > history.length && <p className="mt-1.5 text-xs text-muted-foreground">And {card.history.length - history.length} earlier.</p>}
          </section>
        )}
      </div>

      <footer className="flex items-center justify-between gap-3 border-t border-border bg-muted/40 px-5 py-3">
        <p className="min-w-0 truncate text-xs text-muted-foreground">
          {outcome ? (
            <>
              Will log <span className="font-medium text-foreground">{outcome.label.toLowerCase()}</span> with today&apos;s date ({dayMonth(asOf, asOf)}).
            </>
          ) : (
            "Pick what happened above, then save. Nothing is sent to the donor."
          )}
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" disabled={!outcome} onClick={() => outcome && onLog(card, { channel: outcome.channel, result: outcome.result, notes, label: outcome.label })}>
            Save
          </Button>
        </div>
      </footer>
    </>
  );
}

/** Opens when a card is clicked: the donor, why now, the five log buttons, notes and the suggested next step. */
export function CardDialog({
  card,
  steps,
  asOf,
  allLabels,
  onToggleLabel,
  onLog,
  onMove,
  onClose,
}: {
  card: BoardCard | null;
  steps: string[];
  asOf: string;
  allLabels: string[];
  onToggleLabel: (constituentId: string, label: string) => void;
  onLog: (card: BoardCard, choice: LogChoice) => void;
  onMove: (card: BoardCard, step: string) => void;
  onClose: () => void;
}) {
  // Keep showing the last donor while the pop-up fades out.
  const [kept, setKept] = useState<BoardCard | null>(card);
  if (card && card !== kept) setKept(card);
  const shown = card ?? kept;

  return (
    <Dialog open={card !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-[620px]">
        {shown && <CardDialogBody key={shown.key} card={shown} steps={steps} asOf={asOf} allLabels={allLabels} onToggleLabel={onToggleLabel} onLog={onLog} onMove={onMove} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}
