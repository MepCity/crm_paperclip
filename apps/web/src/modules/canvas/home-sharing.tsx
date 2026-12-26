"use client";

import { CANVAS_LIMITS } from "@crm/core/canvas/model";
import type { HomeAudience } from "@crm/core/home-pages/audience";
import { EXTRA_HOME_AUDIENCES } from "@crm/core/home-pages/model";
import { useEffect, useRef, useState } from "react";
import { MultiSelect } from "@/components/ui/multi-select";
import { useUiTranslations } from "@/i18n/client-provider";
import { ShareDialog } from "@/modules/home-pages/share-dialog";
import { loadCanvasHomeSharing, shareCanvasHome } from "./actions";
import type { SavedCanvas } from "./types";

type Sharing = Extract<Awaited<ReturnType<typeof loadCanvasHomeSharing>>, { ok: true }>["value"];

export function OpenHomeSharing({
  orgSlug,
  id,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  id: string;
  onClose(): void;
  onSaved(value: SavedCanvas): void;
}) {
  const t = useUiTranslations();
  const [loaded, setLoaded] = useState<Sharing | null>(null);
  const [extra, setExtra] = useState<HomeAudience>([]);
  const [error, setError] = useState<string | null>(null);
  const saved = useRef<SavedCanvas | null>(null);

  useEffect(() => {
    let active = true;
    void loadCanvasHomeSharing(orgSlug, id)
      .then((result) => {
        if (!active) return;
        if (!result.ok) return setError(result.message);
        setLoaded(result.value);
        setExtra(
          result.value.subjects.filter(
            ({ kind }) => kind === "territory" || kind === "subordinates",
          ),
        );
      })
      .catch(() => {
        if (active) setError(t("common.error"));
      });
    return () => {
      active = false;
    };
  }, [orgSlug, id, t]);

  if (error)
    return (
      <p role="alert">
        <button type="button" onClick={onClose}>
          {error} · {t("common.actions.close")}
        </button>
      </p>
    );
  if (!loaded) return <p role="status">{t("canvas.editor.loading")}</p>;
  return (
    <ShareDialog
      maxName={CANVAS_LIMITS.name}
      choices={loaded.choices}
      page={{
        name: loaded.name,
        description: loaded.description,
        components: [],
        subjects: loaded.subjects.flatMap(({ kind, id }) =>
          kind === "territory" || kind === "subordinates" ? [] : [{ kind, id }],
        ),
      }}
      extraAudience={{
        selected: extra.length > 0,
        content: (
          <div className="grid gap-4 sm:grid-cols-2">
            {EXTRA_HOME_AUDIENCES.map((kind) => (
              <MultiSelect
                key={kind}
                id={`canvas-audience-${kind}`}
                showLabel
                label={t(`canvas.home.${kind}`)}
                placeholder={t("audience.none")}
                options={loaded.choices[kind].map(({ id, name }) => ({ id, label: name }))}
                value={extra.filter((subject) => subject.kind === kind).map(({ id }) => id)}
                onChange={(ids) =>
                  setExtra((subjects) => [
                    ...subjects.filter((subject) => subject.kind !== kind),
                    ...ids.map((id) => ({ kind, id })),
                  ])
                }
              />
            ))}
          </div>
        ),
      }}
      save={async (input) => {
        const result = await shareCanvasHome(orgSlug, id, loaded.revision, {
          ...input,
          subjects: [...input.subjects, ...extra],
        });
        if (!result.ok)
          return {
            status: "error",
            message: result.message,
            fieldErrors: Object.fromEntries(
              Object.entries(result.fields ?? {}).map(([key, values]) => [key, [...values]]),
            ),
          };
        saved.current = result.value;
        return { status: "success" };
      }}
      onSaved={() => {
        if (saved.current) onSaved(saved.current);
      }}
      onClose={onClose}
    />
  );
}
