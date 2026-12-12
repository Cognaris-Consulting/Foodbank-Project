"use client";

import { useId, useState, type ReactNode } from "react";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { CalendarDays, Check, ClipboardList, Gift, RotateCcw, Scale, SlidersHorizontal, Tag, Target, X, type LucideIcon } from "lucide-react";
import type { CategoryKey, CategoryWeights, LeftOut, RiskSituation, Settings } from "@/types";
import { DEFAULT_SETTINGS, DEFAULT_WEIGHTS, dollars } from "@/lib/logic";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Slider } from "@/components/ui/slider";
import { highestReturnPatch, presetPatch } from "./pipeline";

const RISK_SLIDERS: { key: RiskSituation; label: string }[] = [
  { key: "lapsed_two_years", label: "Gave the last two years, not yet this year" },
  { key: "lapsed_one_year", label: "Gave last year only, not yet this year" },
  { key: "first_gift_this_season", label: "First gift this season" },
];

const WEIGHT_SLIDERS: { key: CategoryKey; group: "Likelihood" | "Size"; label: string; hint: string }[] = [
  { key: "givingHabit", group: "Likelihood", label: "Giving habit", hint: "How recently and how often they give, years in a row, giving up or down." },
  { key: "timing", group: "Likelihood", label: "Timing", hint: "Usual giving month, gave last year and not yet this year, a failed monthly card, a first gift." },
  { key: "connection", group: "Likelihood", label: "Connection", hint: "A warehouse tour, volunteering, events, a good conversation, a sponsorship or food drive." },
  { key: "pastGiving", group: "Size", label: "Past giving", hint: "Typical gift, largest gift and what they give in a usual year, in dollars." },
  { key: "capacity", group: "Size", label: "Capacity", hint: "Gifts from stock or a donor-advised fund, and the capacity file (invented for the demo)." },
];

/**
 * One tap instead of five sliders. Each choice sets all five weights. The back end averages weights inside
 * Likelihood and inside Size, so a choice changes what counts within "will they give?" and "how much?".
 */
const PRIORITIES: { id: string; label: string; description: string; weights: CategoryWeights }[] = [
  { id: "balanced", label: "Balanced", description: "A bit of everything. The recommended start.", weights: { ...DEFAULT_WEIGHTS } },
  { id: "loyal", label: "Loyal givers", description: "People who give year after year.", weights: { givingHabit: 65, timing: 15, connection: 20, pastGiving: 75, capacity: 25 } },
  { id: "timing", label: "Ready to give now", description: "Their usual giving time, or a gift that is overdue.", weights: { givingHabit: 20, timing: 65, connection: 15, pastGiving: 60, capacity: 40 } },
  { id: "potential", label: "Could give more", description: "Close to the food bank, with room to give more.", weights: { givingHabit: 30, timing: 25, connection: 45, pastGiving: 25, capacity: 75 } },
];

const sameWeights = (a: CategoryWeights, b: CategoryWeights) => WEIGHT_SLIDERS.every(({ key }) => a[key] === b[key]);

/**
 * The fifth choice. It does not touch the weights: it orders To contact by expected dollars (chance of giving x likely
 * gift) instead of by the formula's priority. Picking any of the four above turns it off.
 */
const HIGHEST_RETURN = { id: "highest_return", label: "Highest return per call", description: "Chance of giving times the likely gift. Biggest expected dollars first." };

function PriorityChoice({
  weights,
  byExpected,
  onPick,
  onPickHighestReturn,
}: {
  weights: CategoryWeights;
  byExpected: boolean;
  onPick: (weights: CategoryWeights) => void;
  onPickHighestReturn: () => void;
}) {
  const current = byExpected ? undefined : PRIORITIES.find((choice) => sameWeights(choice.weights, weights));
  const cardClass = (selected: boolean) =>
    `relative grid content-start gap-1 rounded-xl border p-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sky-900/60 ${
      selected ? "border-sky-600 bg-sky-50 ring-1 ring-sky-600" : "border-border bg-card hover:bg-muted"
    }`;
  const tick = (
    <span aria-hidden className="absolute top-2.5 right-2.5 flex size-4 items-center justify-center rounded-full bg-sky-600 text-white">
      <Check className="size-3" strokeWidth={3} />
    </span>
  );
  return (
    <div className="grid gap-2">
      <div role="radiogroup" aria-label="What matters most" className="grid grid-cols-2 gap-2">
        {PRIORITIES.map((choice) => {
          const selected = choice.id === current?.id;
          return (
            <button key={choice.id} type="button" role="radio" aria-checked={selected} onClick={() => onPick({ ...choice.weights })} className={cardClass(selected)}>
              {selected && tick}
              <span className="pr-5 text-[13px] leading-5 font-semibold">{choice.label}</span>
              <span className="text-xs leading-4 text-muted-foreground">{choice.description}</span>
            </button>
          );
        })}
        {/* The "?" sits beside the card, not inside it: a button cannot hold another button. */}
        <div className="relative col-span-2">
          <button type="button" role="radio" aria-checked={byExpected} onClick={onPickHighestReturn} className={`w-full ${cardClass(byExpected)}`}>
            {byExpected && tick}
            <span className="pr-5 text-[13px] leading-5 font-semibold">{HIGHEST_RETURN.label}</span>
            <span className="pr-5 text-xs leading-4 text-muted-foreground">{HIGHEST_RETURN.description}</span>
          </button>
          <span className="absolute right-2.5 bottom-2.5">
            <HelpTip icon={Target} title={HIGHEST_RETURN.label}>
              <p>
                Orders To contact by <Key>expected dollars</Key>: the chance of giving times the likely gift, highest first. It does not change the
                five weights. Pick any choice above to go back.
              </p>
              <p>The chance is what similar donors did last year, not a prediction about one person. Large donors will tend to stay at the top.</p>
            </HelpTip>
          </span>
        </div>
      </div>
      {!current && !byExpected && <p className="text-xs leading-4 text-muted-foreground">Custom: you changed the numbers under Advanced. Pick one above to start again.</p>}
    </div>
  );
}

const weight = (value: number) => value.toFixed(2);
const percent = (value: number) => `up to +${Math.round(value * 100)}%`;

function SliderRow({
  label,
  hint,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className="grid gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span id={id} className="text-[13px] leading-5 font-medium">
          {label}
        </span>
        <span className="shrink-0 text-[13px] font-semibold tabular-nums">{format(value)}</span>
      </div>
      <Slider aria-labelledby={id} value={[value]} min={min} max={max} step={step} onValueChange={(next) => onChange(Array.isArray(next) ? next[0] : (next as number))} />
      {hint && <p className="text-xs leading-4 text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A small "?" beside a heading. Hover or focus it to read what that part of the settings does. */
function HelpTip({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger
        aria-label={`About ${title}`}
        className="flex size-4 shrink-0 items-center justify-center rounded-full text-black outline-none transition-colors hover:bg-black/10 focus-visible:ring-2 focus-visible:ring-black/60 data-popup-open:bg-black/10 dark:text-white dark:hover:bg-white/15 dark:data-popup-open:bg-white/15"
      >
        <span aria-hidden className="text-[13px] leading-none font-extrabold">?</span>
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={12} className="isolate z-50">
          <TooltipPrimitive.Popup className="w-[320px] max-w-[calc(100vw-2rem)] origin-(--transform-origin) overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <div className="flex items-center gap-2.5 border-b border-border bg-muted/60 px-4 py-2.5">
              <span aria-hidden className="flex size-6 items-center justify-center rounded-md bg-sky-100 text-sky-900">
                <Icon className="size-3.5" />
              </span>
              <p className="text-[13px] font-semibold">{title}</p>
            </div>
            <div className="grid gap-2 px-4 py-3 text-xs leading-5 text-muted-foreground">{children}</div>
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

/** Strong text inside a help card, for the one line worth spotting first. */
function Key({ children }: { children: ReactNode }) {
  return <span className="font-medium text-foreground">{children}</span>;
}

function SectionTitle({ children, help }: { children: string; help?: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <h3 className="text-xs font-semibold tracking-[0.07em] text-foreground/70 uppercase">{children}</h3>
      {help}
    </div>
  );
}

export function SettingsSheet({
  open,
  onOpenChange,
  settings,
  engineOn,
  leftOut,
  activityCount,
  onChange,
  onResetFormula,
  labels,
  onRemoveLabel,
  onClearActivities,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: Settings;
  /** true when the Python back end is scoring: the formula is then Likelihood x Size, with five weights. */
  engineOn: boolean;
  leftOut: LeftOut | null;
  activityCount: number;
  onChange: (patch: Partial<Settings>) => void;
  onResetFormula: () => void;
  /** The labels staff have made. */
  labels: string[];
  onRemoveLabel: (label: string) => void;
  onClearActivities: () => void;
}) {
  const [confirmClear, setConfirmClear] = useState(false);

  const weights = { ...DEFAULT_WEIGHTS, ...(settings.weights ?? {}) };
  const formulaChanged =
    WEIGHT_SLIDERS.some(({ key }) => weights[key] !== DEFAULT_WEIGHTS[key]) ||
    (Object.keys(DEFAULT_SETTINGS.risk) as RiskSituation[]).some((key) => settings.risk[key] !== DEFAULT_SETTINGS.risk[key]) ||
    settings.capacityBoostCap !== DEFAULT_SETTINGS.capacityBoostCap ||
    settings.connectionBoostCap !== DEFAULT_SETTINGS.connectionBoostCap ||
    settings.listSize !== DEFAULT_SETTINGS.listSize ||
    settings.quietDays !== DEFAULT_SETTINGS.quietDays;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[440px]">
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle className="text-lg font-semibold">Settings</SheetTitle>
          <SheetDescription>How long to leave people alone, which gifts get a thank-you call, and your labels.</SheetDescription>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto px-5 py-5">
          <section className="grid gap-4">
            <SectionTitle
              help={
                <HelpTip icon={SlidersHorizontal} title="This week">
                  <p>How long to wait after a real contact before a donor comes back on the list.</p>
                  <p>
                    <Key>Tip:</Key> click a slider, then use the arrow keys for an exact number. The board updates as you go, and your settings are saved
                    in this browser.
                  </p>
                </HelpTip>
              }
            >
              This week
            </SectionTitle>
            <SliderRow
              label="Leave donors alone after a call, meeting or tour"
              hint="Anyone reached within this many days is left off the list. Thank-you cards do not count."
              value={settings.quietDays}
              min={0}
              max={90}
              step={5}
              format={(value) => `${value} days`}
              onChange={(value) => onChange({ quietDays: value })}
            />
            {leftOut && (
              <p className="text-xs leading-4 text-muted-foreground">
                Left off every list right now: {leftOut.doNotSolicit} marked do not solicit, {leftOut.contactedRecently} reached within the quiet period{leftOut.gaveRecently ? `, ${leftOut.gaveRecently} who gave in the last six months` : ""}.
              </p>
            )}
          </section>

          <section className="grid gap-4">
            <SectionTitle
              help={
                <HelpTip icon={Gift} title="Donated">
                  <p>Big gifts go to the top of Donated so they get a thank-you call first.</p>
                  <p>
                    Those cards are tagged <Key>CEO: call to thank</Key>, largest gift first. The amount is what they gave since you first reached out.
                  </p>
                </HelpTip>
              }
            >
              Donated
            </SectionTitle>
            <SliderRow
              label="Gifts this size or more go to the top of Donated for a thank-you call"
              value={settings.bigGiftAmount ?? DEFAULT_SETTINGS.bigGiftAmount!}
              min={100}
              max={10000}
              step={100}
              format={(value) => dollars(value)}
              onChange={(value) => onChange({ bigGiftAmount: value })}
            />
          </section>

          <section className="grid gap-3">
            <SectionTitle
              help={
                <HelpTip icon={Target} title="What matters most?">
                  <p>Pick what this week&apos;s list should favour. The board re-orders straight away.</p>
                  <p>
                    Each of the first four choices sets the five weights under Advanced for you. <Key>Balanced</Key> is the recommended start.
                    Change a number under Advanced and this shows Custom.
                  </p>
                  <p>
                    <Key>Highest return per call</Key> leaves the weights alone and orders the list by expected dollars instead.
                  </p>
                  {!engineOn && <p>The Python back end is not running, so the first four only take effect once it is. Highest return per call works either way.</p>}
                </HelpTip>
              }
            >
              What matters most?
            </SectionTitle>
            <PriorityChoice
              weights={weights}
              byExpected={settings.orderBy === "expected_value"}
              onPick={(next) => onChange(presetPatch(next))}
              onPickHighestReturn={() => onChange(highestReturnPatch())}
            />
          </section>

          <details className="group">
            <summary className="cursor-pointer text-xs font-semibold tracking-[0.07em] text-foreground/70 uppercase outline-none select-none focus-visible:ring-2 focus-visible:ring-foreground/60">Advanced: how donors are ranked</summary>
          <section className="mt-4 grid gap-4">
            <div className="flex items-center justify-between gap-3">
              <SectionTitle
                help={
                  <HelpTip icon={Scale} title="The formula">
                    {engineOn ? (
                      <>
                        <p>
                          <Key>Score = Chance to give × Gift size ÷ 100.</Key>
                        </p>
                        <p>
                          Likelihood is &quot;will they give?&quot; and Size is &quot;how much?&quot;, each from 0 to 100. A weight is how much a category
                          counts inside its value.
                        </p>
                        <p>The starting numbers are placeholders until the food bank says which signals it trusts. Reset puts them back.</p>
                      </>
                    ) : (
                      <>
                        <p>The Python back end is not running, so this is the browser&apos;s own formula.</p>
                        <p>Risk is how much a situation counts, from 0 to 1. Reset puts every number back.</p>
                      </>
                    )}
                  </HelpTip>
                }
              >
                The formula
              </SectionTitle>
              <Button variant="ghost" size="sm" disabled={!formulaChanged} onClick={onResetFormula}>
                <RotateCcw />
                Reset
              </Button>
            </div>
            {engineOn ? (
              <>
                <p className="rounded-lg bg-muted px-3 py-2.5 text-[13px] leading-5">
                  <span className="font-semibold">Score</span> = Chance to give × Gift size ÷ 100
                </p>
                {WEIGHT_SLIDERS.map(({ key, group, label, hint }) => (
                  <SliderRow key={key} label={`${group === "Likelihood" ? "Chance to give" : "Gift size"}: ${label.charAt(0).toLowerCase()}${label.slice(1)}`} hint={hint} value={weights[key]} min={0} max={100} step={5} format={(value) => String(value)} onChange={(value) => onChange({ weights: { ...weights, [key]: value } })} />
                ))}
              </>
            ) : (
              <>
                <p className="rounded-lg bg-muted px-3 py-2.5 text-[13px] leading-5">
                  <span className="font-semibold">Priority</span> = size among similar donors × risk × (1 + capacity + connection)
                </p>              </>
            )}

            {!engineOn && RISK_SLIDERS.map(({ key, label }) => (
              <SliderRow key={key} label={`Risk: ${label.charAt(0).toLowerCase()}${label.slice(1)}`} value={settings.risk[key]} min={0} max={1} step={0.05} format={weight} onChange={(value) => onChange({ risk: { ...settings.risk, [key]: value } })} />
            ))}
            {!engineOn && <SliderRow
              label="Capacity weight"
              hint="The most that signs of capacity can add: gifts from stock or a donor-advised fund, home value, foundation assets."
              value={settings.capacityBoostCap}
              min={0}
              max={1}
              step={0.05}
              format={percent}
              onChange={(value) => onChange({ capacityBoostCap: value })}
            />}
            {!engineOn && <SliderRow
              label="Connection weight"
              hint="The most that connection can add: volunteering, events, a warehouse tour, a good conversation."
              value={settings.connectionBoostCap}
              min={0}
              max={1}
              step={0.05}
              format={percent}
              onChange={(value) => onChange({ connectionBoostCap: value })}
            />}
          </section>
          </details>

          <section className="grid gap-3">
            <SectionTitle
              help={
                <HelpTip icon={Tag} title="Your labels">
                  <p>Open a donor and add one, such as &quot;Board contact&quot; or &quot;Call after 5pm&quot;. Labels are yours to make up.</p>
                  <p>
                    Deleting one here takes it off every donor. <Key>They never change the ranking.</Key>
                  </p>
                </HelpTip>
              }
            >
              Your labels
            </SectionTitle>
            {labels.length === 0 ? (
              <p className="text-[13px] leading-5 text-muted-foreground">None yet.</p>
            ) : (
              <ul className="flex flex-wrap gap-1.5">
                {labels.map((label) => (
                  <li key={label} className="inline-flex h-7 items-center gap-1 rounded-md bg-sky-100 dark:bg-sky-400/15 pr-1 pl-2.5 text-xs font-medium text-sky-900 dark:text-sky-200">
                    {label}
                    <button type="button" aria-label={`Delete the label ${label}`} onClick={() => onRemoveLabel(label)} className="flex size-5 items-center justify-center rounded outline-none hover:bg-sky-200 dark:hover:bg-sky-400/25 focus-visible:ring-2 focus-visible:ring-sky-900/50">
                      <X className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="grid gap-3">
            <SectionTitle
              help={
                <HelpTip icon={CalendarDays} title="Show the list as of">
                  <p>
                    <Key>Pick any date, past or future.</Key> See who would have been on the list then, or plan ahead.
                  </p>
                  <p>The tool counts from this date, not the computer&apos;s clock, so the same files always give the same list.</p>
                  <p>It moves forward by itself when you drop a newer export.</p>
                </HelpTip>
              }
            >
              Show the list as of
            </SectionTitle>
            <Input type="date" aria-label="Show the list as of" value={settings.asOf} className="h-9 w-44" onChange={(event) => event.target.value && onChange({ asOf: event.target.value })} />
          </section>

          <section className="grid gap-3">
            <SectionTitle
              help={
                <HelpTip icon={ClipboardList} title="Activity log">
                  <p>
                    Cards move along the board&apos;s steps as you log what happened: <Key>{settings.steps.join(" → ")}</Key>. Donated fills in from a
                    newer export; Thanked when you thank them.
                  </p>
                  <p>
                    The log is kept on this laptop only: in this browser, and in the helper program&apos;s folder when it is running. Clearing it here
                    clears both. Nothing is written to Raiser&apos;s Edge.
                  </p>
                </HelpTip>
              }
            >
              Activity log
            </SectionTitle>
            <p className="text-[13px] leading-5">
              {activityCount === 0 ? "Nothing logged on this laptop yet." : `${activityCount} ${activityCount === 1 ? "activity" : "activities"} logged on this laptop.`}
            </p>
            {confirmClear ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="destructive"
                  size="lg"
                  onClick={() => {
                    onClearActivities();
                    setConfirmClear(false);
                  }}
                >
                  Yes, clear the log
                </Button>
                <Button variant="ghost" size="lg" onClick={() => setConfirmClear(false)}>
                  Keep it
                </Button>
              </div>
            ) : (
              <Button variant="outline" size="lg" className="w-fit" disabled={activityCount === 0} onClick={() => setConfirmClear(true)}>
                Clear the log
              </Button>
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
