"use client";

import type {
  PageScript,
  ScriptEvent,
  ScriptFailure,
  ScriptPage,
} from "@crm/core/client-code/model";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import { callAsPerson, fetchPageScripts, fetchResource, reportFailure } from "./api";
import { type ScriptChange, ScriptFrame, type ScriptOutcome, type ScriptSight } from "./frame";
import { type KeptBack, told } from "./outside";

const TONES = ["info", "success", "warning", "danger"] as const;
type Tone = (typeof TONES)[number];
interface Notice {
  key: number;
  script: string;
  tone: Tone;
  text: string;
}
const MAX_NOTICES = 5;
const NONE: readonly PageScript[] = [];
const NOTHING: KeptBack = { fields: [], records: [] };

export interface PageScripts {
  /** Null until it is known which scripts there are; empty when they could not be read. */
  scripts: readonly PageScript[] | null;
  has(...events: ScriptEvent[]): boolean;
  /**
   * Runs the scripts of one event, one after the other and after every earlier event. `see` is
   * called for each, so a script reads what the one before it changed. Answers with the script
   * that said stop, if any.
   */
  fire(
    event: ScriptEvent,
    options: {
      see: () => ScriptSight;
      detail?: object;
      field?: string;
      apply?: (script: PageScript, changes: readonly ScriptChange[], sight: ScriptSight) => void;
    },
  ): Promise<{ script: PageScript; text: string } | null>;
  /** Says something on behalf of a script. */
  say(script: Pick<PageScript, "name">, tone: Tone, text: string): void;
  /** Takes away what scripts said when they stopped the last attempt. */
  settle(): void;
  /** Messages and questions of the scripts, for the top of the page. */
  notices: ReactNode;
}

/** The scripts administrators wrote for one page (ADR 0034). The page works without them. */
export function usePageScripts({
  orgSlug,
  module,
  page,
  onEnded,
}: {
  /** Undefined runs nothing. */
  orgSlug: string | undefined;
  module: string;
  page: ScriptPage;
  /** A script was ended: what it did to the page has to be taken back. */
  onEnded?: (scriptId: string) => void;
}): PageScripts {
  const t = useUiTranslations();
  const query = useQuery({
    queryKey: ["client-scripts", orgSlug, module, page],
    queryFn: () => fetchPageScripts(orgSlug ?? "", module, page),
    enabled: orgSlug !== undefined,
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  // The scripts a page began with are the ones it keeps.
  const kept = useRef<readonly PageScript[] | null>(null);
  const place = `${orgSlug}/${module}/${page}`;
  const keptFor = useRef(place);
  if (keptFor.current !== place) {
    keptFor.current = place;
    kept.current = null;
  }
  if (!kept.current && (query.data || query.isError)) kept.current = query.data?.scripts ?? NONE;
  const keptBack = useRef<KeptBack>(NOTHING);
  keptBack.current = query.data?.kept_back ?? NOTHING;
  const scripts = orgSlug === undefined ? NONE : kept.current;

  const [notices, setNotices] = useState<readonly Notice[]>([]);
  const [question, setQuestion] = useState<{
    script: string;
    text: string;
    answer: (yes: boolean) => void;
  } | null>(null);
  const frames = useRef(new Map<string, ScriptFrame>());
  const ended = useRef(new Set<string>());
  const reported = useRef(new Set<string>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const keys = useRef(0);
  const gone = useRef(false);
  const latest = useRef({ t, onEnded });
  latest.current = { t, onEnded };

  useEffect(() => {
    gone.current = false;
    const open = frames.current;
    return () => {
      gone.current = true;
      for (const frame of open.values()) frame.close();
      open.clear();
      setQuestion((asked) => {
        asked?.answer(false);
        return null;
      });
    };
  }, []);

  const say = useCallback((script: Pick<PageScript, "name">, tone: Tone, text: string) => {
    if (!text.trim()) return;
    setNotices((shown) => [
      ...shown
        .filter((one) => one.script !== script.name || one.text !== text)
        .slice(1 - MAX_NOTICES),
      { key: ++keys.current, script: script.name, tone, text },
    ]);
  }, []);

  const settle = useCallback(
    () => setNotices((shown) => shown.filter(({ tone }) => tone !== "danger")),
    [],
  );

  const fail = useCallback(
    (script: PageScript, failure: ScriptFailure, over: boolean) => {
      if (gone.current) return;
      const { t: say_, onEnded: undo } = latest.current;
      const reason = say_(`clientCode.failure.${failure.reason}`);
      const where = failure.line ? ` ${say_("clientCode.line", { line: failure.line })}` : "";
      const details = failure.message ? ` ${failure.message}${where}` : "";
      say(
        script,
        "warning",
        `${reason}${details} ${say_(over ? "clientCode.over" : "clientCode.goOn")}`,
      );
      if (over) {
        ended.current.add(script.id);
        frames.current.delete(script.id);
        undo?.(script.id);
      }
      const key = `${script.id}:${failure.reason}:${failure.message}`;
      if (!orgSlug || reported.current.has(key) || reported.current.size >= 20) return;
      reported.current.add(key);
      void reportFailure(orgSlug, script.id, failure).catch(() => {});
    },
    [orgSlug, say],
  );

  const frameOf = useCallback(
    async (script: PageScript) => {
      const open = frames.current.get(script.id);
      if (open) return open;
      const resources: string[] = [];
      for (const { id, version } of script.resources)
        resources.push(await fetchResource(orgSlug ?? "", id, version));
      const { t: text } = latest.current;
      const frame = new ScriptFrame(
        {
          code: script.code,
          resources,
          texts: {
            over: text("clientCode.texts.over"),
            changes: text("clientCode.texts.changes"),
            calls: text("clientCode.texts.calls"),
            questions: text("clientCode.texts.questions"),
            notHere: text("clientCode.texts.notHere"),
            failed: text("clientCode.texts.failed"),
            readOnly: text("clientCode.texts.readOnly", { field: "{field}" }),
            wrong: text("clientCode.texts.wrong"),
          },
        },
        (failure) => fail(script, failure, false),
      );
      frames.current.set(script.id, frame);
      return frame;
    },
    [fail, orgSlug],
  );

  const run = useCallback(
    async (
      script: PageScript,
      options: Parameters<PageScripts["fire"]>[1],
    ): Promise<ScriptOutcome> => {
      const frame = await frameOf(script).catch(() => null);
      if (!frame)
        return { ok: false, failure: { reason: "files", message: "", line: null }, ended: false };
      if (gone.current) {
        frame.close();
        return { ok: true, stop: null };
      }
      const known = told(options.see(), options.detail, keptBack.current);
      if (!known) return { ok: true, stop: null };
      const { sight } = known;
      return frame.fire(
        sight,
        { name: script.event, ...known.detail },
        {
          changes(changes) {
            if (gone.current) return;
            for (const change of changes)
              if (change[0] === "message")
                say(script, TONES.find((tone) => tone === change[1]) ?? "info", change[2]);
            options.apply?.(
              script,
              changes.filter(([kind]) => kind !== "message"),
              sight,
            );
          },
          call: (request) =>
            callAsPerson(orgSlug ?? "", { kind: "script", id: script.id }, request),
          ask: (text) =>
            new Promise((resolve) => {
              if (gone.current) return resolve(false);
              setQuestion((before) => {
                before?.answer(false);
                return {
                  script: script.name,
                  text,
                  answer: resolve,
                };
              });
            }),
          // For the author, who has the browser's own tools.
          log: (lines) => {
            for (const line of lines) console.info(`[${script.name}]`, line);
          },
        },
      );
    },
    [frameOf, orgSlug, say],
  );

  const fire = useCallback<PageScripts["fire"]>(
    (event, options) => {
      const matching = (kept.current ?? NONE).filter(
        (script) => script.event === event && (event !== "field" || script.field === options.field),
      );
      if (!matching.length) return Promise.resolve(null);
      const work = queue.current.then(async () => {
        for (const script of matching) {
          if (gone.current) return null;
          if (ended.current.has(script.id)) continue;
          const outcome = await run(script, options);
          setQuestion(null);
          if (!outcome.ok) fail(script, outcome.failure, outcome.ended);
          else if (outcome.stop !== null) return { script, text: outcome.stop };
        }
        return null;
      });
      queue.current = work.catch((error) => console.error("A client script could not run", error));
      return work;
    },
    [fail, run],
  );

  const has = useCallback(
    (...events: ScriptEvent[]) =>
      (kept.current ?? NONE).some(
        ({ event, id }) => events.includes(event) && !ended.current.has(id),
      ),
    [],
  );

  const shown = (
    <>
      {notices.length > 0 && (
        <section aria-label={t("clientCode.messages")} className="mb-4 space-y-2">
          {notices.map(({ key, script, tone, text }) => (
            <Alert key={key} variant={tone} title={script}>
              <span className="whitespace-pre-wrap break-words">{text}</span>{" "}
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("clientCode.dismissOf", { name: script })}
                onPress={() => setNotices((list) => list.filter((one) => one.key !== key))}
              >
                {t("clientCode.dismiss")}
              </Button>
            </Alert>
          ))}
        </section>
      )}
      {question && (
        <ConfirmDialog
          isOpen
          title={t("clientCode.asks", { name: question.script })}
          message={question.text}
          confirmLabel={t("clientCode.yes")}
          cancelLabel={t("clientCode.no")}
          onConfirm={() => question.answer(true)}
          onOpenChange={(open) => {
            if (open) return;
            question.answer(false);
            setQuestion(null);
          }}
        />
      )}
    </>
  );
  return { scripts, has, fire, say, settle, notices: shown };
}
