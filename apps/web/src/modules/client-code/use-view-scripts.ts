"use client";

import type { PageScript } from "@crm/core/client-code/model";
import { errorText, ValidationError } from "@crm/core/errors";
import type { FieldDefinition, RecordData, RecordInput } from "@crm/core/records";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ScriptChange, ScriptSight } from "./frame";
import { usePageScripts } from "./use-page-scripts";
import { sightOf } from "./values";

/** Runs the scripts of a record page: they may read, hide fields, and stop a change (ADR 0034). */
export function useRecordScripts({
  orgSlug,
  module,
  recordId,
  userId,
  fields,
  record,
}: {
  orgSlug: string;
  module: string;
  recordId: string;
  userId: string;
  /** The fields the person sees; empty while the page is loading. */
  fields: readonly FieldDefinition[];
  record: RecordData | undefined;
}) {
  const t = useUiTranslations();
  const [marks, setMarks] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  const scripts = usePageScripts({
    orgSlug,
    module,
    page: "detail",
    onEnded: (id) =>
      setMarks((all) => {
        const next = new Map(all);
        next.delete(id);
        return next;
      }),
  });
  const now = useRef({ fields, record, t });
  now.current = { fields, record, t };
  const see = useCallback((): ScriptSight => {
    const { fields: shown, record: open } = now.current;
    return {
      can: ["hide"],
      info: { kind: "detail", module, recordId, user: { id: userId } },
      fields: sightOf(shown, open?.fields ?? {}),
    };
  }, [module, recordId, userId]);
  const apply = useCallback(
    (script: PageScript, changes: readonly ScriptChange[], sight: ScriptSight) => {
      if (sight.info.recordId !== recordId) return;
      for (const [kind, name, value] of changes) {
        if (kind !== "hide" || !sight.fields[name]) continue;
        setMarks((all) => {
          const names = new Set(all.get(script.id));
          if (value) names.add(name);
          else names.delete(name);
          return new Map(all).set(script.id, names);
        });
      }
    },
    [recordId],
  );
  const { fire } = scripts;
  const loaded = record?.id === recordId && fields.length > 0 && scripts.scripts !== null;
  useEffect(() => {
    if (!loaded) return;
    setMarks(new Map());
    void fire("load", { see, apply });
  }, [loaded, fire, see, apply]);

  return {
    hidden: useMemo(() => new Set([...marks.values()].flatMap((names) => [...names])), [marks]),
    notices: scripts.notices,
    /** Asks the scripts before a change of the record is saved; throws when one says no. */
    async allow(input: RecordInput): Promise<void> {
      if (!scripts.has("before_update")) return;
      const known = new Set(now.current.fields.map(({ apiName }) => apiName));
      const changes = Object.fromEntries(Object.entries(input).filter(([name]) => known.has(name)));
      const stop = await fire("before_update", { see, apply, detail: { changes } });
      if (!stop) return;
      const text = stop.text || t("clientCode.stopped");
      const message = errorText("clientScriptStopped", `${stop.script.name}: ${text}`);
      throw new ValidationError(
        Object.fromEntries(Object.keys(input).map((name) => [name, [message]])),
        message,
      );
    },
  };
}

interface ShownView {
  id: string;
  name: string;
}

/** Runs the scripts of a list: they may read the rows and keep the person in the view. */
export function useListScripts({
  orgSlug,
  module,
  userId,
  view,
  columns,
  records,
}: {
  orgSlug: string;
  module: string;
  userId: string | undefined;
  view: ShownView | undefined;
  columns: readonly FieldDefinition[];
  /** Undefined until the rows of this view are there. */
  records: readonly RecordData[] | undefined;
}) {
  const t = useUiTranslations();
  const scripts = usePageScripts({ orgSlug, module, page: "list" });
  const now = useRef({ view, columns, records });
  now.current = { view, columns, records };
  const see = useCallback((): ScriptSight => {
    const shown = now.current;
    return {
      can: [],
      info: {
        kind: "list",
        module,
        user: { id: userId ?? "" },
        view: shown.view ? { id: shown.view.id, name: shown.view.name } : null,
        records: (shown.records ?? []).map((record) => ({
          id: record.id,
          ...Object.fromEntries(
            shown.columns.map(({ apiName }) => [apiName, record.fields[apiName] ?? null]),
          ),
        })),
      },
      fields: {},
    };
  }, [module, userId]);
  const { fire, say, has, settle } = scripts;
  const viewId = view?.id;
  const loaded = records !== undefined && viewId !== undefined && scripts.scripts !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: every view that opens is a load
  useEffect(() => {
    if (loaded) void fire("load", { see });
  }, [loaded, viewId, fire, see]);

  return {
    notices: scripts.notices,
    /** Whether the person may leave this view for another one. */
    async mayOpen(next: ShownView): Promise<boolean> {
      if (!has("before_view_change")) return true;
      settle();
      const from = now.current.view;
      const stop = await fire("before_view_change", {
        see,
        detail: { from: from ? { id: from.id, name: from.name } : null, to: next },
      });
      if (stop) say(stop.script, "danger", stop.text || t("clientCode.stopped"));
      return !stop;
    },
  };
}
