"use client";

import { Trash2 } from "lucide-react";

import { FormStatusButton } from "@/components/form-status-button";
import { deleteFinancingCaseAction } from "@/server/actions/loan-actions";

export function DeleteFinancingCaseButton({ caseId, name }: { caseId: string; name: string }) {
  return (
    <form
      action={deleteFinancingCaseAction}
      onSubmit={(event) => {
        if (!window.confirm(`Ta bort jämförelsen ”${name}”?`)) {
          event.preventDefault();
        }
      }}
    >
      <input type="hidden" name="caseId" value={caseId} />
      <FormStatusButton
        className="icon-action-button icon-action-danger"
        pendingLabel=""
        aria-label={`Ta bort jämförelse · ${name}`}
        title="Ta bort jämförelse"
      >
        <Trash2 className="h-4 w-4" />
      </FormStatusButton>
    </form>
  );
}
