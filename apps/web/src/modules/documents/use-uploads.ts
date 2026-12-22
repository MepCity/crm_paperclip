"use client";

import { ConflictError } from "@crm/core/errors";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MessageKey } from "@/i18n/catalogs";
import { documentErrorKey } from "./errors";
import { uploadProblem } from "./file-types";
import type { DocumentNameConflict, DocumentsPort } from "./port";

export interface Upload {
  id: number;
  name: string;
  status: "waiting" | "uploading" | "done" | "conflict" | "failed";
  progress: number;
  error?: MessageKey;
}

interface Job {
  file: File;
  target: { folderId: string } | { versionOf: string };
  onConflict: DocumentNameConflict;
}

/** Uploads chosen files one after another; a taken name waits for the person's decision. */
export function useUploads(port: DocumentsPort, onStored: () => void) {
  const [uploads, setUploads] = useState<readonly Upload[]>([]);
  const jobs = useRef(new Map<number, Job>());
  const queue = useRef<number[]>([]);
  const running = useRef<{ id: number; abort: AbortController } | null>(null);
  const nextId = useRef(1);
  const stored = useRef(onStored);
  stored.current = onStored;

  const update = useCallback((id: number, change: Partial<Upload>) => {
    setUploads((rows) => rows.map((row) => (row.id === id ? { ...row, ...change } : row)));
  }, []);

  const run = useCallback(async () => {
    if (running.current) return;
    for (let id = queue.current.shift(); id !== undefined; id = queue.current.shift()) {
      const job = jobs.current.get(id);
      if (!job) continue;
      const current = id;
      const abort = new AbortController();
      running.current = { id, abort };
      update(id, { status: "uploading", progress: 0, error: undefined });
      const options = {
        signal: abort.signal,
        onProgress: (progress: number) => update(current, { progress }),
      };
      try {
        if ("versionOf" in job.target) {
          await port.uploadVersion(job.target.versionOf, job.file, options);
        } else {
          await port.upload(job.target.folderId, job.file, job.onConflict, options);
        }
        jobs.current.delete(id);
        update(id, { status: "done", progress: 1 });
        stored.current();
      } catch (error) {
        if (!abort.signal.aborted) {
          if (error instanceof ConflictError && !("versionOf" in job.target)) {
            update(id, { status: "conflict" });
          } else {
            update(id, { status: "failed", error: documentErrorKey(error, "upload") });
          }
        }
      }
      running.current = null;
    }
  }, [port, update]);

  const enqueue = useCallback(
    (id: number) => {
      queue.current.push(id);
      void run();
    },
    [run],
  );

  const start = useCallback(
    (files: readonly File[], target: Job["target"]) => {
      const added = files.map((file): Upload => {
        const id = nextId.current++;
        const problem = uploadProblem(file);
        if (problem) {
          const error = `modules.documents.errors.${problem}` as MessageKey;
          return { id, name: file.name, status: "failed", progress: 0, error };
        }
        jobs.current.set(id, { file, target, onConflict: "fail" });
        return { id, name: file.name, status: "waiting", progress: 0 };
      });
      setUploads((rows) => [...rows.filter((row) => row.status !== "done"), ...added]);
      for (const row of added) if (row.status === "waiting") enqueue(row.id);
    },
    [enqueue],
  );

  const retry = useCallback(
    (id: number, onConflict: DocumentNameConflict = "fail") => {
      const job = jobs.current.get(id);
      if (!job) return;
      job.onConflict = onConflict;
      update(id, { status: "waiting", error: undefined });
      enqueue(id);
    },
    [enqueue, update],
  );

  /** Cancels a running upload or takes a finished one off the list. */
  const dismiss = useCallback((id: number) => {
    jobs.current.delete(id);
    if (running.current?.id === id) running.current.abort.abort();
    setUploads((rows) => rows.filter((row) => row.id !== id));
  }, []);

  const active = uploads.some((row) => row.status === "uploading" || row.status === "waiting");
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
  useEffect(
    () => () => {
      queue.current = [];
      running.current?.abort.abort();
    },
    [],
  );

  const canRetry = useCallback((id: number) => jobs.current.has(id), []);
  return { uploads, start, retry, dismiss, canRetry };
}
