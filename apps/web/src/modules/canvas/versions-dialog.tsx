"use client";

import type { CanvasVersion, EditorDefinition } from "@crm/core/canvas/model";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { loadCanvasVersion, loadCanvasVersions } from "./actions";
import type { People } from "./types";

/** Every kept version of a design with who saved it and when. */
export function VersionsDialog({
  orgSlug,
  id,
  people,
  current,
  restoreLabel,
  onChoose,
  onClose,
}: {
  orgSlug: string;
  id: string;
  people: People;
  /** The version that is open. */
  current: number;
  restoreLabel: string;
  onChoose: (definition: EditorDefinition, revision: number) => void;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const language = useUiLanguage();
  const [versions, setVersions] = useState<readonly CanvasVersion[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let open = true;
    loadCanvasVersions(orgSlug, id)
      .then((result) => {
        if (!open) return;
        if (result.ok) setVersions(result.value);
        else setProblem(result.message);
      })
      .catch(() => open && setProblem(t("common.error")));
    return () => {
      open = false;
    };
  }, [orgSlug, id, t]);
  const choose = async (revision: number) => {
    setBusy(true);
    const result = await loadCanvasVersion(orgSlug, id, revision).catch(() => null);
    setBusy(false);
    if (result?.ok) onChoose(result.value, revision);
    else setProblem(result?.message ?? t("common.error"));
  };
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => !open && onClose()}
      aria-labelledby="canvas-versions-title"
      panelStyle={{ width: "min(620px, 94vw)" }}
    >
      <div className="space-y-4 p-6">
        <h2 id="canvas-versions-title" className="text-xl font-semibold text-text">
          {t("canvas.versions.title")}
        </h2>
        <p className="text-md text-text-muted">{t("canvas.versions.hint")}</p>
        {problem ? (
          <p role="alert" className="text-md text-danger">
            {problem}
          </p>
        ) : null}
        <ul className="max-h-96 divide-y divide-border overflow-y-auto">
          {versions?.map((version) => (
            <li key={version.revision} className="flex items-center gap-3 py-2 text-md text-text">
              <span className="min-w-0 flex-1">
                <strong className="font-semibold">
                  {t("canvas.versions.number", { number: version.revision })}
                </strong>{" "}
                · {version.name}
                <br />
                <span className="text-sm text-text-muted">
                  {new Date(version.savedAt).toLocaleString(language === "tr" ? "tr-TR" : "en-GB")}
                  {version.savedBy ? ` · ${people[version.savedBy] ?? ""}` : ""}
                </span>
              </span>
              {version.revision === current ? (
                <span className="text-sm text-text-muted">{t("canvas.versions.current")}</span>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  isDisabled={busy}
                  onPress={() => void choose(version.revision)}
                >
                  {restoreLabel}
                </Button>
              )}
            </li>
          ))}
        </ul>
        <div className="flex justify-end">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.close")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
