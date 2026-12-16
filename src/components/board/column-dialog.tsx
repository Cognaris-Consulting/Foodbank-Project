"use client";

// "Which column is which?": shown when the engine could not recognise the donor ID, gift date or gift amount
// in an export. Each choice lists the file's own headings with the first values under them, already set to the
// engine's best guess. "Use these columns" saves the answer on this computer and loads the export again, so the
// same export is never asked about twice.

import { useState } from "react";
import { Columns3, Loader2 } from "lucide-react";
import type { ColumnQuestion } from "@/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { columnChoices, columnFields, columnProblem, NOT_IN_FILE, solicitCaution, startingChoices, toMapping, type Choices } from "./columns";

export function ColumnDialog({
  questions,
  onSave,
  onCancel,
}: {
  /** null = closed. */
  questions: ColumnQuestion[] | null;
  /** Saves every answer and loads the export again. Resolves to a message when it did not work. */
  onSave: (answers: { signature: string; mapping: Record<string, string> }[]) => Promise<string | null>;
  onCancel: () => void;
}) {
  return (
    <Dialog open={questions !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[560px]">
        {questions && <ColumnForm key={questions.map((q) => q.signature).join("|")} questions={questions} onSave={onSave} onCancel={onCancel} />}
      </DialogContent>
    </Dialog>
  );
}

function ColumnForm({ questions, onSave, onCancel }: { questions: ColumnQuestion[]; onSave: (answers: { signature: string; mapping: Record<string, string> }[]) => Promise<string | null>; onCancel: () => void }) {
  const [choices, setChoices] = useState<Choices[]>(() => questions.map(startingChoices));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const checked = questions.map((q, i) => columnProblem(q, choices[i]));
  const firstProblem = checked.find((p) => p !== null) ?? null;

  const save = async () => {
    if (firstProblem) return setProblem(firstProblem);
    setSaving(true);
    setProblem(null);
    const message = await onSave(questions.map((q, i) => ({ signature: q.signature, mapping: toMapping(choices[i]) })));
    setSaving(false);
    if (message) setProblem(message);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-base font-semibold">
          <Columns3 className="size-4" />
          Which column is which?
        </DialogTitle>
        <DialogDescription>
          The tool could not tell which columns of your export hold some of the details it needs. Pick each one from the export&apos;s own column
          names. The first values in each column are shown beside it to help. The ones marked &quot;if the file has one&quot; can be left as &quot;Not in
          this file&quot;. The tool remembers your choice for this export; to choose again later, use Settings.
        </DialogDescription>
      </DialogHeader>

      {questions.map((question, qi) => (
        <section key={question.signature} className="grid gap-3">
          {questions.length > 1 && <h3 className="text-[13px] font-semibold">{question.fileName}</h3>}
          {columnFields(question).map((field) => {
            const options = columnChoices(question);
            const value = choices[qi][field.field] ?? NOT_IN_FILE;
            const items = [...(field.required ? [] : [{ value: NOT_IN_FILE, label: "Not in this file" }]), ...options.map((o) => ({ value: o.heading, label: o.heading }))];
            return (
              <div key={field.field} className="grid gap-1.5">
                <label className="text-[13px] font-medium" htmlFor={`col-${qi}-${field.field}`}>
                  {field.label}
                  {!field.required && <span className="ml-1.5 font-normal text-muted-foreground">(if the file has one)</span>}
                </label>
                <Select
                  items={items}
                  value={value}
                  onValueChange={(next) => {
                    setProblem(null);
                    setChoices((all) => all.map((c, i) => (i === qi ? { ...c, [field.field]: next === null || next === NOT_IN_FILE ? undefined : String(next) } : c)));
                  }}
                >
                  <SelectTrigger id={`col-${qi}-${field.field}`} className="w-full bg-card" aria-invalid={field.required && !choices[qi][field.field] ? true : undefined}>
                    <SelectValue placeholder="Choose a column" />
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    {!field.required && <SelectItem value={NOT_IN_FILE}>Not in this file</SelectItem>}
                    {options.map((o) => (
                      <SelectItem key={o.heading} value={o.heading}>
                        <span className="font-medium">{o.heading}</span>
                        {o.examples && <span className="truncate text-muted-foreground">{o.examples}</span>}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          })}
          {solicitCaution(choices[qi]) && (
            <p className="rounded-md bg-amber-100 px-2.5 py-2 text-[13px] leading-5 text-amber-900 dark:bg-amber-400/15 dark:text-amber-200">{solicitCaution(choices[qi])}</p>
          )}
        </section>
      ))}

      {problem && <p className="rounded-md bg-amber-100 px-2.5 py-2 text-[13px] leading-5 text-amber-900 dark:bg-amber-400/15 dark:text-amber-200">{problem}</p>}

      <DialogFooter>
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={save} disabled={saving}>
          {saving && <Loader2 className="animate-spin" />}
          Use these columns
        </Button>
      </DialogFooter>
    </>
  );
}
