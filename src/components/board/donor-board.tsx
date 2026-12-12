"use client";

// The one screen: a pipeline board. Layout follows the team whiteboard and docs/plan.md.
//   header      logo, title, how many donors are loaded
//   toolbar     search, the three lists, Owner, Last activity
//   board       To contact, Contacted, Responded, Donated, + Add step
//   bottom bar  drop area, Settings, Export

import { useCallback, useMemo, useState, type ComponentType } from "react";
import Image from "next/image";
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { MotionConfig, motion } from "motion/react";
import { ChevronDown, Clock, Download, Info, ListFilter, Search, SlidersHorizontal, Tag, UserRound, X } from "lucide-react";
import { toast } from "sonner";
import type { ListName, ModelReport } from "@/types";
import { shortDate } from "@/lib/logic";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { BoardColumn } from "./board-column";
import { BoardMessage, BoardSkeleton } from "./board-states";
import { CardDialog, type LogChoice } from "./card-dialog";
import { CardFace } from "./donor-card";
import { DropZone, LoadFilesButton } from "./drop-zone";
import { ExportMenu, saveThisWeeksList } from "./export-menu";
import { NEXT_LABEL, NO_FILTERS, dayMonth, filtersActive, type BoardCard, type LastActivityFilter, type ReasonFilter } from "./pipeline";
import { SettingsSheet } from "./settings-sheet";
import { useBoard } from "./use-board";

const LISTS: { id: ListName; label: string; caption: string }[] = [
  { id: "this_week", label: "This week's list", caption: "The donors most worth a call, email or card this week, best first, each with the reason." },
  { id: "thank_first", label: "Thank-yous due", caption: "Gifts of $100 or more, and food drives, with no thank-you recorded after 5 days. Do these before asking anyone for anything." },
  { id: "for_director", label: "For the Director", caption: "Donors assigned to the Director of Development, and all foundations. Pass these on." },
  { id: "gave_this_year", label: "Gave this year", caption: "Donors who gave earlier this year and have had six months' rest. Still possible donors: a second gift, or a monthly gift." },
];

const REASONS: { value: ReasonFilter; label: string }[] = [
  { value: "all", label: "Any reason" },
  { value: "lapsed", label: "Gave before, not yet this year" },
  { value: "card_failed", label: "Monthly card failed" },
  { value: "new", label: "First gift this season" },
  { value: "volunteer", label: "Volunteers and gives" },
  { value: "pledge", label: "Said they would give at year end" },
];

const LAST_ACTIVITY: { value: LastActivityFilter; label: string }[] = [
  { value: "any", label: "Any time" },
  { value: "never", label: "Never contacted" },
  { value: "week", label: "In the last 7 days" },
  { value: "month", label: "In the last 30 days" },
  { value: "older", label: "More than 30 days ago" },
];

/** The three lists, as one control. The pill slides to the list in view. */
function ListSwitch({ value, counts, onChange }: { value: ListName; counts: Record<ListName, number>; onChange: (list: ListName) => void }) {
  return (
    <div role="group" aria-label="List" className="inline-flex h-9 items-center gap-0.5 rounded-lg bg-muted p-1">
      {LISTS.filter((list) => list.id !== "gave_this_year" || counts.gave_this_year > 0 || value === "gave_this_year").map((list) => {
        const active = value === list.id;
        const urgent = list.id === "thank_first" && counts[list.id] > 0;
        return (
          <button
            key={list.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(list.id)}
            className={cn(
              "relative h-7 rounded-md px-3 text-[13px] font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-foreground/60",
              active ? "text-foreground" : "text-foreground/60 hover:text-foreground",
            )}
          >
            {active && <motion.span layoutId="list-pill" className="absolute inset-0 rounded-md bg-card shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-border" transition={{ type: "spring", duration: 0.4, bounce: 0.12 }} />}
            <span className="relative flex items-center gap-1.5">
              {list.label}
              <span className={cn("text-xs tabular-nums", urgent ? "font-semibold text-brand-ink" : "text-muted-foreground")}>{counts[list.id]}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function FilterMenu({
  icon: Icon,
  label,
  value,
  options,
  onChange,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  value: string;
  /** The first option means "no filter". */
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const current = options.find((o) => o.value === value) ?? options[0];
  const active = value !== options[0].value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="lg" className={cn("h-9 gap-1.5 bg-card px-3 font-normal", active && "border-foreground/50 bg-foreground/[0.04]")} />}>
        <Icon className="text-muted-foreground" />
        <span className="text-muted-foreground">{label}:</span>
        <span className="font-medium">{current.label}</span>
        <ChevronDown className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(String(next))}>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value} closeOnClick>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The model's back-test in one sentence, for the chip's tooltip. Always says how it did, good or bad. */
function modelNote(report: ModelReport | null): string {
  const test = report?.backTest;
  if (!report?.available || !test) return "The list is ranked by how likely each donor is to give and how much. The extra prediction needs about two years of gift history.";
  const others = test.withoutMonthlyDonors;
  const noBetter = others !== undefined && others.top20WhoGave * 5 <= others.shareWhoGavePct;
  return (
    `The list is ranked by how likely each donor is to give and how much. A separate prediction was tested against ${shortDate(test.asOf)}: ${test.top20WhoGave} of its top 20 gave within 60 days, when ${test.shareWhoGavePct}% of all donors did.` +
    (others ? ` Leaving out monthly donors, ${others.top20WhoGave} of its top 20 gave, when ${others.shareWhoGavePct}% did${noBetter ? ": no better than chance, so it is not used for the ranking" : ""}.` : "")
  );
}

export function DonorBoard() {
  const board = useBoard();
  const { settings, columns, filters, setFilters } = board;
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [hiddenWarnings, setHiddenWarnings] = useState<string | null>(null);

  const cards = useMemo(() => columns.flatMap((column) => column.cards), [columns]);
  const openCard = openKey === null ? null : (cards.find((card) => card.key === openKey) ?? null);
  const dragCard = dragKey === null ? null : (cards.find((card) => card.key === dragKey) ?? null);
  const today = dayMonth(settings.asOf, settings.asOf);
  const filtered = filtersActive(filters);
  const ready = board.status === "ready";

  const ownerOptions = useMemo(
    () => [{ value: "all", label: "Everyone" }, ...board.owners.map((owner) => ({ value: owner, label: owner })), { value: "unassigned", label: "Unassigned" }],
    [board.owners],
  );

  // A small move before a drag starts, so a plain click still opens the card.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const { moveCard, logContact, undoActivity, loadFiles } = board;

  const move = useCallback(
    (card: BoardCard, step: string) => {
      const activity = moveCard(card.constituentId, step);
      if (!activity) return;
      toast(`${card.name} moved to ${step}`, {
        description: `Added to the activity log, dated ${today}.`,
        action: { label: "Undo", onClick: () => undoActivity(activity.id) },
      });
    },
    [moveCard, undoActivity, today],
  );

  const log = useCallback(
    (card: BoardCard, choice: LogChoice) => {
      const { activity, moved } = logContact(card.constituentId, choice);
      setOpenKey(null);
      toast.success(`Logged: ${choice.label.toLowerCase()}`, {
        description: moved ? `${card.name} moved to ${activity.step}.` : `${card.name} stays in ${activity.step}.`,
        action: { label: "Undo", onClick: () => undoActivity(activity.id) },
      });
    },
    [logContact, undoActivity],
  );

  const onDragStart = (event: DragStartEvent) => setDragKey(String(event.active.id));
  const onDragEnd = (event: DragEndEvent) => {
    const card = cards.find((c) => c.key === String(event.active.id));
    const step = event.over?.data.current?.step as string | undefined;
    setDragKey(null);
    if (card && step && step !== card.step) move(card, step);
  };

  const onFiles = useCallback(
    async (files: File[]) => {
      setReading(true);
      const result = await loadFiles(files);
      setReading(false);
      setHiddenWarnings(null);
      if (result.ok) toast.success(result.message, { description: "Read on this laptop. Nothing was uploaded." });
      else toast.error(result.message, { description: result.warnings[0] });
    },
    [loadFiles],
  );

  const warningsKey = board.warnings.join("|");
  const showWarnings = board.warnings.length > 0 && hiddenWarnings !== warningsKey;
  const leftOut = board.lists?.leftOut ?? null;

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-dvh min-w-0 flex-col bg-background">
        <header className="flex h-16 shrink-0 items-center gap-4 border-b border-border bg-card px-6">
          <Image src="/mcfb-logo.png" alt="Montgomery County Food Bank" width={582} height={202} priority unoptimized className="h-10 w-auto" />
          <span aria-hidden className="h-6 w-px bg-border" />
          <div className="min-w-0 flex-1">
            <h1 className="text-[17px] leading-5 font-semibold tracking-[-0.01em]">Donors to call</h1>
            {ready && (
              <p className="truncate text-[13px] leading-5 text-muted-foreground">
                {board.list === "this_week" ? (
                  <>
                    This week: <span className="font-semibold text-foreground tabular-nums">{board.counts.this_week}</span> still to contact, <span className="font-semibold text-foreground tabular-nums">{board.reached}</span> reached so far. Start at the top, open a donor, and say what happened.
                  </>
                ) : (
                  "Open a donor to see why they are here and to say what happened."
                )}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <LoadFilesButton busy={reading} onFiles={onFiles} />
            <Button
              size="lg"
              className="h-9 gap-2 px-3 text-[13px] whitespace-nowrap"
              disabled={!ready || board.lists === null}
              title="Saves every list as one Excel file, with reasons, next steps and blank columns for your notes. It has names, so keep it on this laptop."
              onClick={() => {
                if (!board.lists) return;
                saveThisWeeksList(board.lists, settings.asOf, board.engineState === "on").then(
                  (fileName) => toast.success("This week's list saved", { description: `${fileName} is in your Downloads folder.` }),
                  () => toast.error("The list was not saved", { description: "Something went wrong while building the file." }),
                );
              }}
            >
              <Download />
              Save this week&apos;s list
            </Button>
          </div>
          <div className="flex shrink-0 items-center gap-2 text-[13px] whitespace-nowrap text-muted-foreground">
            {board.status === "loading" && <span>Reading the donor files…</span>}
            {board.data && board.status !== "loading" && (
              <>
                <span>
                  <span className="font-semibold text-foreground tabular-nums">{board.data.donors.length.toLocaleString("en-US")}</span> donors
                </span>
                <span aria-hidden>·</span>
                <span title="The date the tool counts from: the date of the files you loaded">{shortDate(settings.asOf)}</span>
                {board.source === "sample" && <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900" title="Every donor, gift and contact on screen is invented. Load your own export with the box at the bottom.">Invented sample data</span>}
                <span
                  className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", board.engineState === "on" ? "bg-leaf/10 text-leaf-ink" : "bg-muted text-foreground/70")}
                  title={
                    board.engineState === "on"
                      ? modelNote(board.modelReport)
                      : board.engineState === "off"
                        ? "The helper program on this laptop is not running, so a simpler ranking is in use. Everything still works. To get the full ranking, ask whoever set this up to start it (backend/start-backend.bat)."
                        : "Working out the full ranking from the gift history. This takes about ten seconds."
                  }
                >
                  {board.engineState === "on" ? "Full ranking" : board.engineState === "off" ? "Simple ranking" : "Ranking…"}
                </span>
              </>
            )}
          </div>
        </header>

        <div className="flex shrink-0 flex-wrap items-center gap-2 px-6 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search donor or ID"
              placeholder="Search donor or ID"
              value={filters.query}
              disabled={!ready}
              className="h-9 w-64 bg-card pr-8 pl-8"
              onChange={(event) => setFilters({ ...filters, query: event.target.value })}
            />
            {filters.query && (
              <button
                type="button"
                aria-label="Clear the search"
                onClick={() => setFilters({ ...filters, query: "" })}
                className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/60"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <ListSwitch value={board.list} counts={board.counts} onChange={board.setList} />
          <FilterMenu icon={ListFilter} label="Show" value={filters.reason} options={REASONS} onChange={(reason) => setFilters({ ...filters, reason: reason as ReasonFilter })} />
          {/* Only once the board is up: the saved labels are not known while the page is first drawn. */}
          {ready && board.labels.all.length > 0 && (
            <FilterMenu icon={Tag} label="Label" value={filters.label} options={[{ value: "all", label: "Any" }, ...board.labels.all.map((l) => ({ value: l, label: l }))]} onChange={(label) => setFilters({ ...filters, label })} />
          )}
          <FilterMenu icon={UserRound} label="Assigned to" value={filters.owner} options={ownerOptions} onChange={(owner) => setFilters({ ...filters, owner })} />
          <FilterMenu icon={Clock} label="Last contacted" value={filters.lastActivity} options={LAST_ACTIVITY} onChange={(value) => setFilters({ ...filters, lastActivity: value as LastActivityFilter })} />
          {filtered && (
            <Button variant="ghost" size="lg" className="h-9" onClick={() => setFilters(NO_FILTERS)}>
              <X />
              Clear filters
            </Button>
          )}
        </div>

        {ready && <p className="mx-6 mb-2.5 shrink-0 text-[13px] leading-5 text-foreground/80">{LISTS.find((l) => l.id === board.list)?.caption}{board.list === "gave_this_year" && board.engineState !== "on" ? " This list needs the full ranking, which is not running right now." : ""}</p>}

        {showWarnings && (
          <div className="mx-6 mb-3 flex shrink-0 items-start gap-2.5 rounded-lg bg-amber-100 px-3 py-2 text-[13px] leading-5 text-amber-900">
            <Info className="mt-0.5 size-4 shrink-0" />
            <p className="min-w-0 flex-1">
              {board.warnings[0]}
              {board.warnings.length > 1 && ` And ${board.warnings.length - 1} more note${board.warnings.length > 2 ? "s" : ""} about the files.`}
            </p>
            <button type="button" aria-label="Hide this note" onClick={() => setHiddenWarnings(warningsKey)} className="flex size-5 items-center justify-center rounded outline-none hover:bg-amber-200 focus-visible:ring-2 focus-visible:ring-amber-900/50">
              <X className="size-3.5" />
            </button>
          </div>
        )}

        <main className="min-h-0 flex-1 overflow-x-auto px-6 pb-4">
          {board.status === "loading" ? (
            <BoardSkeleton />
          ) : !ready ? (
            <BoardMessage kind={board.status === "error" ? "error" : "empty"} detail={board.error} onLoadSample={board.loadSampleData} />
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={pointerWithin}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDragCancel={() => setDragKey(null)}
              accessibility={{ screenReaderInstructions: { draggable: "Press Enter to open this donor, log what happened, or move them to another step." } }}
            >
              <div className="flex h-full gap-3">
                {columns.map((column, index) => (
                  <BoardColumn
                    key={column.step}
                    column={column}
                    index={index}
                    list={board.list}
                    topCount={settings.topCount}
                    filtered={filtered}
                    dragging={dragCard?.step ?? null}
                    onOpen={setOpenKey}
                    onClearFilters={() => setFilters(NO_FILTERS)}
                  />
                ))}
              </div>
              <DragOverlay dropAnimation={null}>{dragCard && <div className="cursor-grabbing" aria-label={NEXT_LABEL[dragCard.nextAction]}><CardFace card={dragCard} topCount={settings.topCount} lifted /></div>}</DragOverlay>
            </DndContext>
          )}
        </main>

        <footer className="flex shrink-0 items-center gap-3 border-t border-border bg-card px-6 py-3">
          <DropZone busy={reading} onFiles={onFiles} />
          <Button variant="outline" size="lg" className="h-[52px] gap-2 px-5 text-sm" onClick={() => setSettingsOpen(true)}>
            <SlidersHorizontal />
            Settings
          </Button>
          <ExportMenu lists={board.lists} data={board.data} activities={board.activities} asOf={settings.asOf} disabled={!ready} engineOn={board.engineState === "on"} />
        </footer>
      </div>

      <CardDialog card={openCard} steps={settings.steps} asOf={settings.asOf} allLabels={board.labels.all} onToggleLabel={board.toggleLabel} onLog={log} onMove={(card, step) => { setOpenKey(null); move(card, step); }} onClose={() => setOpenKey(null)} />

      <SettingsSheet
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        engineOn={board.engineState === "on"}
        leftOut={leftOut}
        activityCount={board.activities.length}
        onChange={board.updateSettings}
        onResetFormula={board.resetFormula}
        labels={board.labels.all}
        onRemoveLabel={board.removeLabel}
        onClearActivities={board.clearActivities}
      />
    </MotionConfig>
  );
}
