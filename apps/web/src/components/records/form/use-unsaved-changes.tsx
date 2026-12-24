"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { UnsavedChangesDialog, type UnsavedChangesDialogProps } from "./unsaved-changes-dialog";
import { type LeaveRequest, useLeaveGuard } from "./use-leave-guard";

interface OpenForm {
  isDirty: () => boolean;
  ask: (request: LeaveRequest) => void;
  release: () => Promise<void>;
}

const openForms = new Set<OpenForm>();

/**
 * Runs a step that would drop what an open form holds, such as another tab or Cancel; asks first
 * while a form of the page has unsaved changes.
 */
export function leaveOpenForms(go: () => void): void {
  const form = [...openForms].find((candidate) => candidate.isDirty());
  if (form) form.ask({ leave: () => void form.release().then(go), stay: () => {} });
  else go();
}

/**
 * The record form's "unsaved changes" question for a page that saves with its own button. Render
 * `dialog`. After a save that closes the form or opens another page, await `settle()` first: it
 * takes the guard away without asking.
 */
export function useUnsavedChanges(
  dirty: boolean,
  wording?: UnsavedChangesDialogProps["wording"],
): {
  dialog: ReactNode;
  settle: () => Promise<void>;
} {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const request = useRef<LeaveRequest | null>(null);
  const settled = useRef(false);
  const latest = useRef(dirty);
  latest.current = dirty;

  const isDirty = useCallback(() => latest.current && !settled.current, []);
  const ask = useCallback((next: LeaveRequest) => {
    request.current = next;
    setOpen(true);
  }, []);
  const { arm, release } = useLeaveGuard({ isDirty, ask, navigate: (path) => router.push(path) });

  useEffect(() => {
    settled.current = false;
    if (dirty) arm();
  }, [dirty, arm]);
  useEffect(() => {
    const form = { isDirty, ask, release };
    openForms.add(form);
    return () => {
      openForms.delete(form);
    };
  }, [isDirty, ask, release]);

  /** Takes the open question; the dialog reports its closing after either answer. */
  function answer(): LeaveRequest | null {
    const current = request.current;
    request.current = null;
    setOpen(false);
    return current;
  }
  return {
    settle: useCallback(async () => {
      settled.current = true;
      await release();
      // The router handles the same step back; a page opened before it is done gets lost.
      await new Promise((resolve) => window.setTimeout(resolve));
    }, [release]),
    dialog: open ? (
      <UnsavedChangesDialog
        isOpen
        wording={wording}
        onOpenChange={(next) => {
          if (!next) answer()?.stay();
        }}
        onLeave={() => answer()?.leave()}
      />
    ) : null,
  };
}

/** Whether a form's values differ from those last loaded or saved; `keep` marks them as saved. */
export function useChanged(value: unknown): [changed: boolean, keep: (saved: unknown) => void] {
  const current = JSON.stringify(value);
  const [kept, setKept] = useState(current);
  return [current !== kept, useCallback((saved: unknown) => setKept(JSON.stringify(saved)), [])];
}
