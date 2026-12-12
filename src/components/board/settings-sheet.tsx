"use client";

import { useId, useState, type FormEvent } from "react";
import { Lock, Plus, RotateCcw, X } from "lucide-react";
import type { CategoryKey, LeftOut, RiskSituation, Settings } from "@/types";
import { DEFAULT_SETTINGS, DEFAULT_WEIGHTS } from "@/lib/logic";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Slider } from "@/components/ui/slider";
import { CORE_STEPS } from "./pipeline";

const RISK_SLIDERS: { key: RiskSituation; label: string }[] = [
  { key: "card_failed", label: "Monthly card failed" },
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
  onAddStep,
  onRemoveStep,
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
  onAddStep: (name: string) => boolean;
  onRemoveStep: (name: string) => void;
  onClearActivities: () => void;
}) {
  const [stepName, setStepName] = useState("");
  const [stepTaken, setStepTaken] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const addStep = (event: FormEvent) => {
    event.preventDefault();
    if (!stepName.trim()) return;
    if (onAddStep(stepName)) setStepName("");
    else setStepTaken(true);
  };

  const weights = { ...DEFAULT_WEIGHTS, ...(settings.weights ?? {}) };
  const formulaChanged =
    WEIGHT_SLIDERS.some(({ key }) => weights[key] !== DEFAULT_WEIGHTS[key]) ||
    RISK_SLIDERS.some(({ key }) => settings.risk[key] !== DEFAULT_SETTINGS.risk[key]) ||
    settings.capacityBoostCap !== DEFAULT_SETTINGS.capacityBoostCap ||
    settings.connectionBoostCap !== DEFAULT_SETTINGS.connectionBoostCap ||
    settings.listSize !== DEFAULT_SETTINGS.listSize ||
    settings.quietDays !== DEFAULT_SETTINGS.quietDays;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[440px]">
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle className="text-lg font-semibold">Settings</SheetTitle>
          <SheetDescription>How many donors to list, how long to leave people alone, and the steps on the board.</SheetDescription>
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
                <p className="text-xs leading-4 text-muted-foreground">
                  Likelihood is &quot;will they give?&quot; and Size is &quot;how much?&quot;, each from 0 to 100. A weight is how much a category counts inside its value. The starting numbers are placeholders until the food bank says which signals it trusts.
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
            <SectionTitle>Steps</SectionTitle>
            <ol className="grid gap-1.5">
              {settings.steps.map((step, index) => {
                const core = CORE_STEPS.includes(step);
                return (
                  <li key={step} className="flex h-9 items-center gap-2.5 rounded-lg border border-border bg-card pr-1 pl-3 text-[13px]">
                    <span className="w-3 text-xs text-muted-foreground tabular-nums">{index + 1}</span>
                    <span className="flex-1 truncate font-medium">{step}</span>
                    {core ? (
                      <span className="flex items-center gap-1 pr-2 text-xs text-muted-foreground" title="The tool fills this step by itself, so it cannot be removed">
                        <Lock className="size-3" />
                        Built in
                      </span>
                    ) : (
                      <Button variant="ghost" size="icon-sm" aria-label={`Remove the step ${step}`} onClick={() => onRemoveStep(step)}>
                        <X />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ol>
            <form onSubmit={addStep} className="flex gap-2">
              <Input
                value={stepName}
                maxLength={28}
                placeholder="Add a step, such as Meeting booked"
                aria-label="New step name"
                aria-invalid={stepTaken}
                className="h-9"
                onChange={(event) => {
                  setStepName(event.target.value);
                  setStepTaken(false);
                }}
              />
              <Button type="submit" variant="outline" size="lg" disabled={!stepName.trim()}>
                <Plus />
                Add
              </Button>
            </form>
            <p className="text-xs leading-4 text-muted-foreground">{stepTaken ? "That step is already on the board." : "New steps go just before Donated. Removing one moves its cards back a step."}</p>
          </section>

          <section className="grid gap-3">
            <SectionTitle>Today&apos;s date</SectionTitle>
            <Input type="date" aria-label="As of date" value={settings.asOf} className="h-9 w-44" onChange={(event) => event.target.value && onChange({ asOf: event.target.value })} />
            <p className="text-xs leading-4 text-muted-foreground">The tool counts from this date, not the computer&apos;s clock, so the same files always give the same list. It moves forward by itself when you drop a newer export.</p>
          </section>

          <section className="grid gap-3">
            <SectionTitle>Activity log</SectionTitle>
            <p className="text-[13px] leading-5">
              {activityCount === 0 ? "Nothing logged on this laptop yet." : `${activityCount} ${activityCount === 1 ? "activity" : "activities"} logged on this laptop.`}{" "}
              <span className="text-muted-foreground">The log is kept on this laptop only: in this browser, and in the helper program&apos;s folder when it is running. Clearing it here clears both. Nothing is written to Raiser&apos;s Edge.</span>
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
