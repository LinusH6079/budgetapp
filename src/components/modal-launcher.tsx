"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { X } from "lucide-react";

import { cn } from "@/lib/utils";

type ModalLauncherProps = {
  title: string;
  description?: string;
  trigger: ReactNode;
  triggerLabel?: string;
  triggerClassName?: string;
  dialogClassName?: string;
  children: ReactNode;
  initiallyOpen?: boolean;
  disabled?: boolean;
  onDismiss?: () => void;
};

type ModalProps = Pick<ModalLauncherProps, "title" | "description" | "dialogClassName" | "children"> & {
  onClose: () => void;
};

// Mount only the active dialog. Closed row actions need no navigation listeners.
function Modal({ title, description, dialogClassName, children, onClose }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const route = usePathname() + "?" + useSearchParams().toString();
  const openedAt = useRef(route);

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  useEffect(() => {
    if (openedAt.current !== route) ref.current?.close();
  }, [route]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className={cn("app-dialog w-full max-w-lg", dialogClassName)}
      onKeyDown={(event) => {
        if (event.key !== "Tab" || event.defaultPrevented) return;
        // Native dialog makes the page inert, but at either end Chrome may
        // move focus into the browser chrome. Wrap within the visible controls.
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
          "button, input, textarea, select, a[href], summary, [tabindex]",
        )).filter((node) => node.tabIndex >= 0 && !node.matches(":disabled") && node.getClientRects().length);
        const first = controls[0];
        const last = controls.at(-1);
        if (!first || !last) return;
        const edge = event.shiftKey ? first : last;
        if (document.activeElement === edge) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }}
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) ref.current?.close();
      }}
    >
      <div className="app-panel flex max-h-[inherit] flex-col overflow-hidden">
        <header className="flex max-h-[35dvh] shrink-0 items-start overflow-y-auto justify-between gap-4 border-b border-[var(--color-line)] p-4 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-[-0.03em]" id={titleId}>{title}</h2>
            {description ? <p className="muted mt-1" id={descriptionId}>{description}</p> : null}
          </div>
          <button type="button" onClick={() => ref.current?.close()} className="icon-action-button" aria-label="Stäng">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>
        <div className="dialog-content min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5">{children}</div>
      </div>
    </dialog>
  );
}

export function ModalLauncher({
  trigger,
  triggerLabel,
  triggerClassName,
  initiallyOpen = false,
  disabled,
  onDismiss,
  ...modal
}: ModalLauncherProps) {
  const [isOpen, setIsOpen] = useState(initiallyOpen);

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        disabled={disabled}
        aria-label={triggerLabel ?? modal.title}
        onClick={() => setIsOpen(true)}
        className={cn("touch-manipulation", triggerClassName)}
      >
        {trigger}
      </button>
      {isOpen ? (
        <Modal {...modal} onClose={() => {
          setIsOpen(false);
          onDismiss?.();
        }} />
      ) : null}
    </>
  );
}
