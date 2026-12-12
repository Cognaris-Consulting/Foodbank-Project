"use client";

import type { ComponentType } from "react";
import { Download, FileSpreadsheet, FileText, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import type { Activity, CallLists, DonorData } from "@/types";
import { activitiesFile, downloadAsExcel, downloadText, engineExportUrl, fileForClaude, thisWeekFile } from "@/lib/data";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

function ExportRow({
  icon: Icon,
  title,
  detail,
  names,
  disabled,
  onSelect,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  detail: string;
  /** Whether the file has donor names in it. Said out loud on every row. */
  names: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem disabled={disabled} onClick={onSelect} className="items-start gap-3 rounded-lg px-2.5 py-2.5">
      <Icon className="mt-0.5 size-4 text-foreground/70" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold">{title}</span>
          <span className={cn("inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium", names ? "bg-muted text-foreground/70" : "bg-leaf/10 text-leaf-ink")}>
            {!names && <ShieldCheck className="size-3 text-leaf-ink" />}
            {names ? "Has names" : "No names"}
          </span>
        </span>
        <span className="text-xs leading-4 text-muted-foreground">{detail}</span>
      </span>
    </DropdownMenuItem>
  );
}

/** Starts a download from the back end on this laptop. The file comes with its own name. */
function downloadFrom(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/** Saves this week's list as an Excel file: the one file most people need. Returns the file's name. */
export async function saveThisWeeksList(lists: CallLists, asOf: string, engineOn: boolean): Promise<string> {
  if (engineOn) {
    downloadFrom(engineExportUrl("this-week", "xlsx"));
    return `donors-to-contact-${asOf}-CONTAINS-NAMES.xlsx`;
  }
  const file = thisWeekFile(lists);
  await downloadAsExcel(file);
  return file.fileName.replace(/\.csv$/i, ".xlsx");
}

/**
 * The Export button and its three files. Every file is built on this laptop: by the Python back end
 * when it is running (engineOn), otherwise in the browser.
 */
export function ExportMenu({ lists, data, activities, asOf, disabled, engineOn }: { lists: CallLists | null; data: DonorData | null; activities: Activity[]; asOf: string; disabled: boolean; engineOn: boolean }) {
  const ready = lists !== null && data !== null;

  const run = async (what: string, build: () => Promise<string> | string) => {
    try {
      const fileName = await build();
      toast.success(`${what} saved`, { description: `${fileName} is in your Downloads folder.` });
    } catch (cause) {
      toast.error(`${what} was not saved`, { description: cause instanceof Error ? cause.message : "Something went wrong while building the file." });
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="lg" disabled={disabled || !ready} className="h-[52px] gap-2 px-5 text-sm" />}>
        <Download />
        Other files
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" sideOffset={8} className="w-[380px] p-1.5">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2.5 pt-1.5 pb-1">Save a file to this laptop. Nothing is sent anywhere, and nothing is written to Raiser&apos;s Edge.</DropdownMenuLabel>
          <ExportRow
            icon={FileSpreadsheet}
            title="My calls and notes (Excel)"
            detail={activities.length === 0 ? "Nothing logged yet. Log a call, email or card first." : `Everything logged here (${activities.length}), for you to add to Raiser's Edge yourself.`}
            names
            disabled={activities.length === 0}
            onSelect={() =>
              run("The activity sheet", async () => {
                const file = activitiesFile(activities, data!, asOf);
                await downloadAsExcel(file);
                return file.fileName.replace(/\.csv$/i, ".xlsx");
              })
            }
          />
          <ExportRow
            icon={FileSpreadsheet}
            title="This week's list, to work from or print (Excel)"
            detail="Every list with reasons and next steps, and blank columns to note what you decided."
            names
            onSelect={() =>
              run("This week's list", async () => {
                if (engineOn) {
                  downloadFrom(engineExportUrl("this-week", "xlsx"));
                  return `donors-to-contact-${asOf}-CONTAINS-NAMES.xlsx`;
                }
                const file = thisWeekFile(lists!);
                await downloadAsExcel(file);
                return file.fileName.replace(/\.csv$/i, ".xlsx");
              })
            }
          />
          <ExportRow
            icon={FileText}
            title="Copy for Claude"
            detail={engineOn ? "Donor IDs, scores, amounts and reasons. Never names, addresses or contact details." : "Codes and bands only: no names, IDs or exact amounts (simple ranking is in use)."}
            names={false}
            onSelect={() =>
              run("The file for Claude", () => {
                if (engineOn) {
                  downloadFrom(engineExportUrl("for-claude"));
                  return `for-claude-${asOf}-no-names.csv`;
                }
                const file = fileForClaude(lists!, data!);
                downloadText(file.fileName, file.mimeType, file.content);
                return file.fileName;
              })
            }
          />
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
