"use client";

import type { PageScript } from "@crm/core/client-code/model";
import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ScriptChange, ScriptSight } from "./frame";
import { usePageScripts } from "./use-page-scripts";
import { acceptedValue, sightOf } from "./values";

type Values = Readonly<Record<string, FieldValue | undefined>>;
type Marks = Readonly<Record<"hide" | "require" | "lock", ReadonlySet<string>>>;
const NO_MARKS: Marks = { hide: new Set(), require: new Set(), lock: new Set() };
/** Typing is one change once it rests. */
const REST_MS = 300;
/** A save does not wait longer for the list of scripts. */
const LIST_MS = 3_000;
const MAX_CHANGES = 50;
const same = (left: unknown, right: unknown) =>
  left === right || JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

/** What the form is now, read at the moment a script starts or answers. */
interface FormNow {
  /** Fields the person sees by the form's own rules. */
  fields: readonly FieldDefinition[];
  values: Values;
  label: (field: FieldDefinition) => string;
  required: (field: FieldDefinition) => boolean;
  info: Readonly<Record<string, unknown>>;
  /** Puts values in and returns everything that changed with them. */
  write: (writes: Record<string, FieldValue>) => Values;
  mark: (name: string, message: string | null) => void;
}

/** Runs the scripts of a create, edit or clone form and keeps what they did to it (ADR 0034). */
export function useFormScripts({
  orgSlug,
  module,
  page,
  typed,
  now,
}: {
  orgSlug: string | undefined;
  module: string;
  page: "create" | "edit" | "clone";
  /** Changes when somebody enters something. */
  typed: Values;
  now: () => FormNow;
}) {
  const t = useUiTranslations();
  const [marks, setMarks] = useState<ReadonlyMap<string, Marks>>(new Map());
  const scripts = usePageScripts({
    orgSlug,
    module,
    page,
    onEnded: (id) =>
      setMarks((all) => {
        const next = new Map(all);
        next.delete(id);
        return next;
      }),
  });
  const latest = useRef({ now, t, scripts });
  latest.current = { now, t, scripts };
  /** The values the scripts know about: a difference is a change to tell them. */
  const told = useRef<Values>(typed);
  const erred = useRef(false);
  /** Per run, what a field held when the script last read or wrote it. */
  const seen = useRef(new WeakMap<ScriptSight, Record<string, unknown>>());

  const see = useCallback((): ScriptSight => {
    const form = latest.current.now();
    return {
      can: ["set", "hide", "require", "lock", "error"],
      info: form.info,
      fields: sightOf(form.fields, form.values, {
        label: form.label,
        required: form.required,
      }),
    };
  }, []);

  const apply = useCallback(
    (script: PageScript, changes: readonly ScriptChange[], sight: ScriptSight) => {
      const { t: text, scripts: page_ } = latest.current;
      const form = latest.current.now();
      const shown = new Map(form.fields.map((field) => [field.apiName, field]));
      let held = seen.current.get(sight);
      if (!held) {
        held = Object.fromEntries(
          Object.entries(sight.fields).map(([name, { value }]) => [name, value]),
        );
        seen.current.set(sight, held);
      }
      const writes: Record<string, FieldValue> = {};
      for (const change of changes) {
        const [kind, name, value] = change;
        const field = shown.get(name);
        // Hidden in the meantime, or a name the script was never told.
        if (!field || !sight.fields[name] || kind === "message") continue;
        if (kind === "set") {
          const next = field.readOnly ? undefined : acceptedValue(field, value);
          if (next === undefined) {
            page_.say(script, "warning", text("clientCode.badValue", { field: form.label(field) }));
            continue;
          }
          // What somebody typed since the script looked is newer than its answer.
          if (name in writes || same(form.values[name], held[name])) {
            writes[name] = next;
            held[name] = next;
          }
        } else if (kind === "error") {
          if (value) erred.current = true;
          form.mark(name, value as string | null);
        } else
          setMarks((all) => {
            const own = all.get(script.id) ?? NO_MARKS;
            const names = new Set(own[kind]);
            if (value) names.add(name);
            else names.delete(name);
            return new Map(all).set(script.id, { ...own, [kind]: names });
          });
      }
      if (Object.keys(writes).length)
        // Changes made by scripts start no events.
        told.current = { ...told.current, ...form.write(writes) };
    },
    [],
  );

  const pending = useCallback(() => {
    const { fields, values } = latest.current.now();
    return fields.filter(({ apiName }) => !same(values[apiName], told.current[apiName]));
  }, []);
  const tellChanges = useCallback(async () => {
    const { scripts: page_ } = latest.current;
    const changed = pending();
    if (!page_.has("change", "field")) return;
    const { values } = latest.current.now();
    const before = told.current;
    told.current = { ...before, ...values };
    for (const { apiName: field } of changed.slice(0, MAX_CHANGES)) {
      const options = {
        see,
        apply,
        field,
        detail: { field, value: values[field] ?? null, oldValue: before[field] ?? null },
      };
      await page_.fire("field", options);
      await page_.fire("change", options);
    }
  }, [apply, pending, see]);

  const listed = scripts.scripts !== null;
  const opened = useRef(false);
  const { fire } = scripts;
  useEffect(() => {
    if (!listed || opened.current) return;
    opened.current = true;
    void fire("load", { see, apply });
  }, [listed, fire, see, apply]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: what was typed starts the clock
  useEffect(() => {
    const timer = setTimeout(() => void tellChanges(), REST_MS);
    return () => clearTimeout(timer);
  }, [typed, tellChanges]);

  const all = useMemo(() => {
    const union = (kind: keyof Marks) =>
      new Set([...marks.values()].flatMap((own) => [...own[kind]]));
    return { hidden: union("hide"), required: union("require"), locked: union("lock") };
  }, [marks]);

  return {
    ...all,
    notices: scripts.notices,
    /** Whether a save has to ask the scripts first. */
    guardsSave: () =>
      latest.current.scripts.scripts === null ||
      scripts.has("save") ||
      (scripts.has("change", "field") && pending().length > 0),
    /** Asks them; true stops the save. A script that fails or takes too long does not. */
    async stopsSave(): Promise<boolean> {
      for (
        let waited = 0;
        latest.current.scripts.scripts === null && waited < LIST_MS;
        waited += 50
      )
        await new Promise((resolve) => setTimeout(resolve, 50));
      erred.current = false;
      latest.current.scripts.settle();
      await tellChanges();
      const stop = await latest.current.scripts.fire("save", { see, apply });
      if (stop)
        latest.current.scripts.say(stop.script, "danger", stop.text || t("clientCode.stopped"));
      return stop !== null || erred.current;
    },
    /** The form was emptied for the next record. */
    restart(values: Values) {
      told.current = { ...values };
      setMarks(new Map());
      // After the empty form is drawn.
      setTimeout(() => void latest.current.scripts.fire("load", { see, apply }), 0);
    },
  };
}
