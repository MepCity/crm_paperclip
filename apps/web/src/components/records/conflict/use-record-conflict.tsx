"use client";

import { RecordChangedError } from "@crm/core/errors";
import type { FieldDefinition, RecordInput } from "@crm/core/records";
import { seenOf } from "@crm/core/records/write-conflict";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";

const ConflictDialog = lazy(() => import("./record-conflict-dialog"));

export type ConflictAttempt = {
  input: RecordInput;
  seen: RecordInput;
  fields: readonly FieldDefinition[];
  error: RecordChangedError;
};

/** A false result keeps the calling editor open. */
export type EditorSave = Promise<void> | Promise<false | undefined>;

type Resolution = { input: RecordInput; seen: RecordInput } | null;

export function useRecordConflict() {
  const [attempt, setAttempt] = useState<(ConflictAttempt & { number: number }) | null>(null);
  const attempts = useRef(0);
  const mounted = useRef(true);
  const answer = useRef<((resolution: Resolution) => void) | null>(null);

  const settle = useCallback((resolution: Resolution) => {
    const resolve = answer.current;
    answer.current = null;
    setAttempt(null);
    resolve?.(resolution);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      answer.current?.(null);
      answer.current = null;
    };
  }, []);

  const save = useCallback(
    async <T,>(
      input: RecordInput,
      baseline: RecordInput,
      fields: readonly FieldDefinition[],
      write: (input: RecordInput, seen: RecordInput) => Promise<T>,
    ): Promise<T | null> => {
      let next: Resolution = {
        input,
        seen: {
          ...Object.fromEntries(Object.keys(input).map((name) => [name, null])),
          ...seenOf(input, baseline),
        },
      };
      while (next && !answer.current) {
        try {
          return await write(next.input, next.seen);
        } catch (error) {
          if (!(error instanceof RecordChangedError)) throw error;
          if (!mounted.current) return null;
          if (answer.current) throw error;
          const conflict = { ...next, fields, error, number: ++attempts.current };
          next = await new Promise<Resolution>((resolve) => {
            answer.current = resolve;
            setAttempt(conflict);
          });
        }
      }
      return null;
    },
    [],
  );

  return {
    save,
    dialog: attempt ? (
      <Suspense fallback={null}>
        <ConflictDialog
          key={attempt.number}
          attempt={attempt}
          onBack={() => settle(null)}
          onSave={(resolution) => settle(resolution)}
        />
      </Suspense>
    ) : null,
  };
}
