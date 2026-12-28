"use client";

import { Download, Upload } from "lucide-react";

import { backupInputError } from "@/lib/backup-input";
import { FormStatusButton } from "@/components/form-status-button";
import { ModalLauncher } from "@/components/modal-launcher";
import { importHouseholdAction } from "@/server/actions/household-actions";

type ExportImportCardProps = {
  householdId: string;
  exportUrl: string;
  returnTo: string;
};

export function ExportImportCard({ householdId, exportUrl, returnTo }: ExportImportCardProps) {
  return (
    <section className="app-panel px-4 py-4 sm:px-5">
      <h2 className="section-title">Backup</h2>
      <p className="muted mt-1">
        JSON-filen innehåller er budget, e-postadresser och Swish-ID:n. Förvara den privat.
      </p>

      <div className="mt-4 flex flex-wrap gap-3">
        <a href={exportUrl} download className="action-button action-secondary grow justify-center">
          <Download aria-hidden="true" className="h-4 w-4" />
          Exportera JSON
        </a>

        <ModalLauncher
          title="Importera JSON"
          description="Exportera gärna den nuvarande budgeten först."
          triggerClassName="grow"
          trigger={
            <span className="action-button action-secondary w-full justify-center">
              <Upload aria-hidden="true" className="h-4 w-4" />
              Importera
            </span>
          }
          dialogClassName="sm:max-w-xl"
        >
          <form
            action={importHouseholdAction}
            className="grid gap-3"
            onInput={(event) => {
              const field = event.currentTarget.elements.namedItem("jsonText");
              if (field instanceof HTMLTextAreaElement) field.setCustomValidity("");
            }}
            onSubmit={(event) => {
              const fields = event.currentTarget.elements;
              const file = fields.namedItem("jsonFile") as HTMLInputElement;
              const text = fields.namedItem("jsonText") as HTMLTextAreaElement;
              const problem = backupInputError(text.value, file.files?.[0]?.size);
              if (problem) {
                event.preventDefault();
                text.setCustomValidity(problem);
                text.reportValidity();
              }
            }}
          >
            <input type="hidden" name="returnTo" value={returnTo} />
            <input type="hidden" name="expectedHouseholdId" value={householdId} />
            <label className="block min-w-0">
              <span className="mb-1.5 block text-sm font-medium">JSON-fil (högst 4 MB)</span>
              <input name="jsonFile" type="file" accept=".json,application/json" />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium">Eller klistra in JSON</span>
              <textarea
                name="jsonText"
                rows={4}
                spellCheck={false}
                autoComplete="off"
                className="font-mono"
              />
            </label>
            <div className="rounded-2xl bg-[var(--color-warning-soft)] p-3 text-sm leading-relaxed">
              <p className="font-semibold text-[var(--color-warning)]">Det här ändras för hela hushållet</p>
              <p className="mt-1">
                Importen ersätter hushållets namn och månader som finns i filen, även låsta månader.
                Årsbudget, lån, lånejämförelser, veckoutgifter och testbudgetar ersätts i sin helhet
                om de ingår i filen.
              </p>
              <p className="mt-1">
                I öppna månader från och med den här månaden kan obetalda automatiska utgifter räknas om.
                Importen stoppas om den påverkar äldre lån eller sparande, betalningar, låsta poster
                eller sparjusteringar i månader som saknas i filen, eller om en återkommande utgift tappar sin koppling.
              </p>
              <p className="mt-1">Personernas uppgifter kopplas till person 1 och 2 i ert hushåll.</p>
            </div>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
              <input type="checkbox" name="confirmImport" value="yes" required />
              Jag förstår att uppgifterna skrivs över och vill fortsätta.
            </label>
            <FormStatusButton className="action-primary w-full justify-center" pendingLabel="Importerar…">
              Importera JSON
            </FormStatusButton>
          </form>
        </ModalLauncher>
      </div>
    </section>
  );
}
