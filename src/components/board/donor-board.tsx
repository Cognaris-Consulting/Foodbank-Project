"use client";

// The one screen: a pipeline board. Layout follows the team whiteboard and docs/plan.md.
//   header      logo, title, how many donors are loaded
//   toolbar     search, Last contacted, Assigned to
//   board       To contact, Contacted, Responded, Donated, Donated and thanked
//   bottom bar  drop area, Settings, Export

import { useCallback, useMemo, useState, type ComponentType } from "react";
import Image from "next/image";
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { MotionConfig } from "motion/react";
import { CalendarDays, ChevronDown, Clock, Download, Info, Search, SlidersHorizontal, TriangleAlert, UserRound, X } from "lucide-react";
import { toast } from "sonner";
import type { ModelReport } from "@/types";
import { shortDate } from "@/lib/logic";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { BoardColumn } from "./board-column";
import { BoardMessage, BoardSkeleton } from "./board-states";
import { CardDialog, type LogChoice } from "./card-dialog";
import { CardFace } from "./donor-card";
import { ColumnDialog } from "./column-dialog";
import { giftDataNote, isSliderWarning, modelVerdictText, shortDay, unrecognisedList } from "./wording";
import { DropZone, LoadFilesButton } from "./drop-zone";
import { ExportMenu, saveThisWeeksList } from "./export-menu";
import { NOBODY, NO_FILTERS, dayMonth, filtersActive, type BoardCard, type LastActivityFilter } from "./pipeline";
import { SettingsSheet } from "./settings-sheet";
import { ThemeToggle } from "@/components/theme-toggle";
import { useBoard } from "./use-board";

const LAST_ACTIVITY: { value: LastActivityFilter; label: string }[] = [
  { value: "any", label: "Any time" },
  { value: "never", label: "Never contacted" },
  { value: "week", label: "In the last 7 days" },
  { value: "month", label: "In the last 30 days" },
  { value: "older", label: "More than 30 days ago" },
];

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
  /** The first option means "no filter". A count, when given, is shown at the end of the option. */
  options: { value: string; label: string; count?: number }[];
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
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.count !== undefined && <span className="text-muted-foreground tabular-nums">{option.count}</span>}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The model in a few sentences, for the chip's tooltip. Always says how it did when tested, good or bad. */
function modelNote(report: ModelReport | null): string {
  const ranking = "The list is ranked by giving signals and gift size.";
  if (!report?.available) return `${ranking} ${modelVerdictText(report)}`;
  return `${ranking} A separate prediction model puts each donor in a high, medium or low group; it does not set the order. ${modelVerdictText(report)}`;
}

/** The notes about the export: the first one, and the rest (with every unrecognised word) on request. */
function NotesPanel({ warnings, unrecognised, onHide }: { warnings: string[]; unrecognised: ReturnType<typeof unrecognisedList>; onHide: () => void }) {
  const more = warnings.length - 1 + (unrecognised.length > 0 ? 1 : 0);
  return (
    <div className="mx-6 mb-3 flex shrink-0 items-start gap-2.5 rounded-lg bg-amber-100 px-3 py-2 text-[13px] leading-5 text-amber-900 dark:bg-amber-400/15 dark:text-amber-200">
      <Info className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p>{warnings[0] ?? "Some words in the export were not recognised."}</p>
        {more > 0 && (
          <details className="mt-1">
            <summary className="cursor-pointer font-medium outline-none select-none focus-visible:ring-2 focus-visible:ring-amber-900/50">
              {more} more note{more === 1 ? "" : "s"} about the export
            </summary>
            <ul className="mt-1.5 grid max-h-48 list-disc gap-1 overflow-y-auto pl-5">
              {warnings.slice(1).map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
            {unrecognised.length > 0 && (
              <div className="mt-2">
                <p className="font-medium">Words the tool did not recognise, and how many times each appears</p>
                {unrecognised.map((group) => (
                  <p key={group.label} className="mt-0.5">
                    {group.label}: {group.words.map((w) => `“${w.word}” (${w.count.toLocaleString("en-US")})`).join(", ")}
                  </p>
                ))}
              </div>
            )}
          </details>
        )}
      </div>
      <button type="button" aria-label="Hide these notes" onClick={onHide} className="flex size-5 items-center justify-center rounded outline-none hover:bg-amber-200 focus-visible:ring-2 focus-visible:ring-amber-900/50 dark:hover:bg-amber-400/25">
        <X className="size-3.5" />
      </button>
    </div>
  );
}

/** A plain strip across the board, for things that change what the list means. */
function Banner({ icon: Icon, children, action }: { icon: ComponentType<{ className?: string }>; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div role="status" className="mx-6 mb-3 flex shrink-0 items-center gap-2.5 rounded-lg border border-foreground/15 bg-card px-3 py-2 text-[13px] leading-5">
      <Icon className="size-4 shrink-0 text-foreground/70" />
      <p className="min-w-0 flex-1">{children}</p>
      {action}
    </div>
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
  // Activities are dated today, whatever date the list is for.
  const today = dayMonth(board.today, board.today);
  const filtered = filtersActive(filters);
  const ready = board.status === "ready";
  const assigneeOptions = useMemo(
    () => [
      { value: "all", label: "Everyone" },
      ...board.assignees.names.map((a) => ({ value: a.name, label: a.name, count: a.count })),
      { value: NOBODY, label: "Nobody yet", count: board.assignees.nobody },
    ],
    [board.assignees],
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

  // The sliders' "score 0" warning is shown beside the sliders, in Settings, not here.
  const notes = board.warnings.filter((w) => !isSliderWarning(w));
  const sliderWarning = board.warnings.find(isSliderWarning) ?? null;
  const unknownWords = unrecognisedList(board.unrecognised);
  const warningsKey = [...notes, JSON.stringify(board.unrecognised ?? {})].join("|");
  const showWarnings = (notes.length > 0 || unknownWords.length > 0) && hiddenWarnings !== warningsKey;
  const giftNote = ready ? giftDataNote(board.data?.latestGiftDate, board.today) : null;
  const leftOut = board.lists?.leftOut ?? null;

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-dvh min-w-0 flex-col bg-background">
        <header className="flex h-16 shrink-0 items-center gap-4 border-b border-border bg-card px-6">
          {/* The logo is drawn for a white page, so in dark mode it sits on a white plate. */}
          <span className="flex items-center rounded-lg dark:bg-white dark:px-2 dark:py-1">
            <Image src="/mcfb-logo.png" alt="Montgomery County Food Bank" width={582} height={202} priority unoptimized className="h-10 w-auto dark:h-8" />
          </span>
          <span aria-hidden className="h-6 w-px bg-border" />
          <div className="min-w-0 flex-1">
            <h1 className="text-[17px] leading-5 font-semibold tracking-[-0.01em]">Donors to call</h1>
            {ready && (
              <p className="truncate text-[13px] leading-5 text-muted-foreground">
                <span className="font-semibold text-foreground tabular-nums">{board.waiting.toLocaleString("en-US")}</span> still to contact, <span className="font-semibold text-foreground tabular-nums">{board.reached}</span> reached so far. Start at the top, open a donor, and say what happened.
              </p>
            )}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <LoadFilesButton busy={reading} onFiles={onFiles} />
            <Button
              size="lg"
              className="h-9 gap-2 px-3 text-[13px] whitespace-nowrap"
              disabled={!ready || board.lists === null}
              title="Saves the call list as one Excel file, with reasons and blank columns for your notes. It has names, so keep it on this laptop."
              onClick={() => {
                if (!board.lists) return;
                saveThisWeeksList(board.lists, board.listDate, board.engineReady).then(
                  (fileName) => toast.success("The call list was saved", { description: `${fileName} is in your Downloads folder.` }),
                  () => toast.error("The list was not saved", { description: "Something went wrong while building the file." }),
                );
              }}
            >
              <Download />
              Save the call list
            </Button>
          </div>
          <div className="flex shrink-0 items-center gap-2.5 text-[13px] whitespace-nowrap text-muted-foreground">
            {board.status === "loading" && <span>Reading the donor files…</span>}
            {board.data && board.status !== "loading" && (
              <>
                <span>
                  <span className="font-semibold text-foreground tabular-nums">{board.data.donors.length.toLocaleString("en-US")}</span> donors loaded
                </span>
                <span aria-hidden>·</span>
                <span title="The date the list is worked out for">{board.isToday ? "List for today" : `List as of ${shortDate(board.listDate)}`}</span>
                {giftNote && (
                  <>
                    <span aria-hidden>·</span>
                    <span title="The newest gift in the export. Load a newer export to count gifts since then.">{giftNote.asOf}</span>
                  </>
                )}
                {board.source === "sample" && <span className="rounded-md bg-amber-100 dark:bg-amber-400/15 px-2 py-0.5 text-xs font-medium text-amber-900 dark:text-amber-200" title="Every donor, gift and contact on screen is invented. Load your own export with the box at the bottom.">Invented sample data</span>}
                <span
                  className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", board.engineState === "on" ? "bg-leaf/10 text-leaf-ink" : "bg-muted text-foreground/70")}
                  title={
                    board.engineState === "on"
                      ? modelNote(board.modelReport)
                      : board.engineState === "off"
                        ? "The full engine on this laptop is not running, so a simpler ranking is in use. Its results differ from the app. To get the full ranking, ask whoever set this up to start it (backend/start-backend.bat)."
                        : "Working out the full ranking from the gift history."
                  }
                >
                  {board.engineState === "on" ? "Full ranking" : board.engineState === "off" ? "Simple ranking" : "Ranking…"}
                </span>
              </>
            )}
            <ThemeToggle />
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
          <FilterMenu icon={Clock} label="Last contacted" value={filters.lastActivity} options={LAST_ACTIVITY} onChange={(value) => setFilters({ ...filters, lastActivity: value as LastActivityFilter })} />
          <FilterMenu icon={UserRound} label="Assigned to" value={filters.owner} options={assigneeOptions} onChange={(value) => setFilters({ ...filters, owner: value })} />
          {filtered && (
            <Button variant="ghost" size="lg" className="h-9" onClick={() => setFilters(NO_FILTERS)}>
              <X />
              Clear filters
            </Button>
          )}
        </div>

        {ready && <p className="mx-6 mb-2.5 shrink-0 text-[13px] leading-5 text-foreground/80">Every donor worth a call, email or card, in the order to call them, best first, each with the reason.</p>}

        {board.simpleRanking && <Banner icon={TriangleAlert}>Simple ranking: the full engine is not running. Results differ from the app.</Banner>}
        {ready && !board.isToday && (
          <Banner
            icon={CalendarDays}
            action={
              <Button variant="outline" size="sm" onClick={() => board.setListDate("today")}>
                Back to today
              </Button>
            }
          >
            This list is as it was on <span className="font-semibold">{shortDay(board.listDate)}</span>, not today. Change it in Settings, under Show the list as of.
          </Banner>
        )}
        {giftNote?.nudge && <Banner icon={Clock}>{giftNote.nudge}</Banner>}
        {showWarnings && <NotesPanel warnings={notes} unrecognised={unknownWords} onHide={() => setHiddenWarnings(warningsKey)} />}

        <main className="min-h-0 flex-1 overflow-hidden px-6 pb-4">
          {board.status === "loading" ? (
            <BoardSkeleton />
          ) : !ready ? (
            <BoardMessage kind={board.status === "error" ? "error" : "empty"} detail={board.error} onLoadSample={board.loadSampleData} onRetry={board.retry} />
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={pointerWithin}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDragCancel={() => setDragKey(null)}
              accessibility={{ screenReaderInstructions: { draggable: "Press Enter to open this donor, log what happened, or move them to another step." } }}
            >
              <div className="flex h-full gap-2.5">
                {columns.map((column, index) => (
                  <BoardColumn
                    key={column.step}
                    column={column}
                    index={index}
                    topCount={settings.topCount}
                    filtered={filtered}
                    dragging={dragCard?.step ?? null}
                    onOpen={setOpenKey}
                    onClearFilters={() => setFilters(NO_FILTERS)}
                  />
                ))}
              </div>
              <DragOverlay dropAnimation={null}>{dragCard && <div className="cursor-grabbing"><CardFace card={dragCard} topCount={settings.topCount} lifted /></div>}</DragOverlay>
            </DndContext>
          )}
        </main>

        <footer className="flex shrink-0 items-center gap-3 border-t border-border bg-card px-6 py-3">
          <DropZone busy={reading} onFiles={onFiles} />
          <Button variant="outline" size="lg" className="h-[52px] gap-2 px-5 text-sm" onClick={() => setSettingsOpen(true)}>
            <SlidersHorizontal />
            Settings
          </Button>
          <ExportMenu lists={board.lists} data={board.data} activities={board.activities} asOf={board.listDate} disabled={!ready} engineOn={board.engineReady} />
        </footer>
      </div>

      <CardDialog modelReport={board.modelReport} noRateWhy={board.lists?.chanceStatus?.why ?? null} card={openCard} steps={settings.steps} asOf={board.today} allLabels={board.labels.all} onToggleLabel={board.toggleLabel} assignees={board.assignees.names.map((a) => a.name)} onAssign={board.assignDonor} onLog={log} onMove={(card, step) => { setOpenKey(null); move(card, step); }} onClose={() => setOpenKey(null)} />

      <SettingsSheet
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        engineOn={board.engineReady}
        leftOut={leftOut}
        activityCount={board.activities.length}
        onChange={board.updateSettings}
        onResetFormula={board.resetFormula}
        labels={board.labels.all}
        onRemoveLabel={board.removeLabel}
        onClearActivities={board.clearActivities}
        sliderWarning={sliderWarning}
        listDate={board.listDate}
        today={board.today}
        onListDate={board.setListDate}
      />

      <ColumnDialog
        questions={board.columnAsk?.questions ?? null}
        onCancel={board.dismissColumns}
        onSave={async (answers) => {
          setReading(true);
          const result = await board.saveColumns(answers);
          setReading(false);
          if (result.ok) {
            toast.success(result.message, { description: "Read on this laptop. Nothing was uploaded." });
            return null;
          }
          // The choices were saved but the export still did not load: the board says why (the window may ask again).
          if (result.columnsSaved) {
            toast.error(result.message, { description: result.warnings[0] });
            return null;
          }
          return result.message;
        }}
      />
    </MotionConfig>
  );
}
