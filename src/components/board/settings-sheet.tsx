"use client";

import { useId, useState, type ReactNode } from "react";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { CalendarDays, ClipboardList, Columns3, RotateCcw, Scale, SlidersHorizontal, Tag, X, type LucideIcon } from "lucide-react";
import type { CategoryKey, LeftOut, RiskSituation, Settings } from "@/types";
import { DEFAULT_SETTINGS, DEFAULT_WEIGHTS } from "@/lib/logic";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Slider } from "@/components/ui/slider";

const RISK_SLIDERS: { key: RiskSituation; label: string }[] = [
  { key: "lapsed_two_years", label: "Gave the last two years, not yet this year" },
  { key: "lapsed_one_year", label: "Gave last year only, not yet this year" },
  { key: "first_gift_this_season", label: "First gift this season" },
];

const WEIGHT_SLIDERS: { key: CategoryKey; group: "Likelihood" | "Size"; label: string; hint: string }[] = [
  { key: "givingHabit", group: "Likelihood", label: "Giving habit", hint: "How recently and how often they give, years in a row, giving up or down." },
  { key: "timing", group: "Likelihood", label: "Timing", hint: "Usual giving month, gave last year and not yet this year, a failed monthly card, a first gift." },
  { key: "connection", group: "Likelihood", label: "Connection", hint: "A warehouse tour, volunteering, events, a good conversation, a sponsorship or food drive." },
  { key: "pastGiving", group: "Size", label: "Past giving", hint: "Typical gift, largest gift and yearly total, against similar donors." },
  { key: "capacity", group: "Size", label: "Capacity", hint: "Gifts from stock or a donor-advised fund, and the capacity file (invented for the demo)." },
];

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

/** The "?" in the corner: the longer explanations, kept out of the way until someone wants them. */
function SettingsHelp({ steps }: { steps: string[] }) {
  const topics: { icon: LucideIcon; title: string; body: ReactNode }[] = [
    {
      icon: SlidersHorizontal,
      title: "Using the sliders",
      body: "Click a slider, then use the arrow keys for an exact number. The board updates as you go, and your settings are saved in this browser.",
    },
    {
      icon: Scale,
      title: "How donors are ranked",
      body: (
        <>
          <span className="font-medium text-foreground">Priority = Likelihood × Size ÷ 100.</span> Likelihood is &quot;will they give?&quot; and Size
          is &quot;how much?&quot;, each from 0 to 100. A weight is how much a category counts inside its value. The starting numbers are placeholders
          until the food bank says which signals it trusts. Reset puts them back.
        </>
      ),
    },
    {
      icon: Tag,
      title: "Labels",
      body: "Open a donor and add one, such as “Board contact” or “Call after 5pm”. Labels are yours to make up. Deleting one here takes it off every donor. They never change the ranking.",
    },
    {
      icon: Columns3,
      title: "Steps on the board",
      body: (
        <>
          <span className="font-medium text-foreground">{steps.join(" → ")}.</span> The tool moves cards along these steps as you log what happened.
          Donated fills in from a newer export; Thanked when you thank them.
        </>
      ),
    },
    {
      icon: CalendarDays,
      title: "Today's date",
      body: "The tool counts from this date, not the computer's clock, so the same files always give the same list. It moves forward by itself when you drop a newer export.",
    },
    {
      icon: ClipboardList,
      title: "Activity log",
      body: "The log is kept on this laptop only: in this browser, and in the helper program's folder when it is running. Clearing it here clears both. Nothing is written to Raiser's Edge.",
    },
  ];

  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger
        aria-label="How these settings work"
        className="flex size-8 items-center justify-center rounded-full bg-sky-100 text-sky-900 ring-1 ring-sky-200 outline-none transition-colors hover:bg-sky-200 focus-visible:ring-2 focus-visible:ring-sky-900/60 data-popup-open:bg-sky-200"
      >
        <span aria-hidden className="text-[15px] leading-none font-bold">?</span>
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner side="bottom" align="end" sideOffset={8} className="isolate z-50">
          <TooltipPrimitive.Popup className="flex max-h-[min(72vh,600px)] w-[360px] max-w-[calc(100vw-2rem)] origin-(--transform-origin) flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <div className="flex items-center gap-2.5 border-b border-border bg-muted/60 px-4 py-3">
              <span aria-hidden className="flex size-6 items-center justify-center rounded-full bg-sky-100 text-[13px] font-bold text-sky-900">?</span>
              <div>
                <p className="text-sm font-semibold">How settings work</p>
                <p className="text-xs text-muted-foreground">Move the pointer away to close.</p>
              </div>
            </div>
            <ul className="divide-y divide-border overflow-y-auto">
              {topics.map(({ icon: Icon, title, body }) => (
                <li key={title} className="flex gap-3 px-4 py-3">
                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-sky-50 text-sky-800">
                    <Icon className="size-4" />
                  </span>
                  <div className="grid gap-0.5">
                    <p className="text-[13px] font-semibold">{title}</p>
                    <p className="text-xs leading-5 text-muted-foreground">{body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

function SectionTitle({ children }: { children: string }) {
  return <h3 className="text-xs font-semibold tracking-[0.07em] text-foreground/70 uppercase">{children}</h3>;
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
          <div className="flex items-center justify-between gap-2 pr-8">
            <SheetTitle className="text-lg font-semibold">Settings</SheetTitle>
            <SettingsHelp steps={settings.steps} />
          </div>
          <SheetDescription>How many donors to list, how long to leave people alone, and your labels.</SheetDescription>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto px-5 py-5">
          <section className="grid gap-4">
            <SectionTitle>This week</SectionTitle>
            <SliderRow label="How many donors can you contact this week?" value={settings.listSize} min={5} max={40} step={1} format={(value) => String(value)} onChange={(value) => onChange({ listSize: value })} />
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
                Left off every list right now: {leftOut.doNotSolicit} marked do not solicit, {leftOut.contactedRecently} reached within the quiet period.
              </p>
            )}
          </section>

          <details className="group">
            <summary className="cursor-pointer text-xs font-semibold tracking-[0.07em] text-foreground/70 uppercase outline-none select-none focus-visible:ring-2 focus-visible:ring-foreground/60">Advanced: how donors are ranked</summary>
          <section className="mt-4 grid gap-4">
            <div className="flex items-center justify-between gap-3">
              <SectionTitle>The formula</SectionTitle>
              <Button variant="ghost" size="sm" disabled={!formulaChanged} onClick={onResetFormula}>
                <RotateCcw />
                Reset
              </Button>
            </div>
            {engineOn ? (
              <>
                <p className="rounded-lg bg-muted px-3 py-2.5 text-[13px] leading-5">
                  <span className="font-semibold">Priority</span> = Likelihood × Size ÷ 100
                </p>
                {WEIGHT_SLIDERS.map(({ key, group, label, hint }) => (
                  <SliderRow key={key} label={`${group}: ${label.charAt(0).toLowerCase()}${label.slice(1)}`} hint={hint} value={weights[key]} min={0} max={100} step={5} format={(value) => String(value)} onChange={(value) => onChange({ weights: { ...weights, [key]: value } })} />
                ))}
              </>
            ) : (
              <>
                <p className="rounded-lg bg-muted px-3 py-2.5 text-[13px] leading-5">
                  <span className="font-semibold">Priority</span> = size among similar donors × risk × (1 + capacity + connection)
                </p>
                <p className="text-xs leading-4 text-muted-foreground">The Python back end is not running, so this is the browser&apos;s own formula. Risk is how much a situation counts, from 0 to 1.</p>
              </>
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
            <SectionTitle>Your labels</SectionTitle>
            {labels.length === 0 ? (
              <p className="text-[13px] leading-5 text-muted-foreground">None yet.</p>
            ) : (
              <ul className="flex flex-wrap gap-1.5">
                {labels.map((label) => (
                  <li key={label} className="inline-flex h-7 items-center gap-1 rounded-md bg-sky-100 pr-1 pl-2.5 text-xs font-medium text-sky-900">
                    {label}
                    <button type="button" aria-label={`Delete the label ${label}`} onClick={() => onRemoveLabel(label)} className="flex size-5 items-center justify-center rounded outline-none hover:bg-sky-200 focus-visible:ring-2 focus-visible:ring-sky-900/50">
                      <X className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="grid gap-3">
            <SectionTitle>Today&apos;s date</SectionTitle>
            <Input type="date" aria-label="As of date" value={settings.asOf} className="h-9 w-44" onChange={(event) => event.target.value && onChange({ asOf: event.target.value })} />          </section>

          <section className="grid gap-3">
            <SectionTitle>Activity log</SectionTitle>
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
