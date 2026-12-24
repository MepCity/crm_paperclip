"use client";

import {
  ABM_LIMITS,
  type AbmInput,
  type AbmOverview,
  type AbmSegment,
  type AbmSegmentInput,
  TECHNIQUES,
  techniqueLabels,
} from "@crm/core/records/abm";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { Problems } from "@/modules/scoring-rules/problems";
import { type AbmResult, saveAbmSegment } from "./actions";
import { useFigures } from "./parts";

const EMPTY: AbmSegmentInput = {
  name: "",
  description: "",
  labels: { rfm: [], firmographics: [], engagement: [] },
};

export function SegmentDialog({
  orgSlug,
  settings,
  counts,
  segment,
  onClose,
}: {
  orgSlug: string;
  settings: AbmInput;
  /** How many accounts have each label. */
  counts?: AbmOverview["labels"];
  segment?: AbmSegment;
  onClose(): void;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const { number } = useFigures();
  const [draft, setDraft] = useState<AbmSegmentInput>(() =>
    segment
      ? { name: segment.name, description: segment.description, labels: segment.labels }
      : EMPTY,
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AbmResult | null>(null);

  async function save() {
    setBusy(true);
    const outcome = await saveAbmSegment(
      orgSlug,
      draft,
      segment && { id: segment.id, revision: segment.revision },
    ).catch((): AbmResult => ({ status: "error", message: t("common.error") }));
    setBusy(false);
    setResult(outcome);
    if (outcome.status !== "success") return;
    onClose();
    router.refresh();
  }
  return (
    <Modal
      isOpen
      onClose={() => !busy && onClose()}
      title={t(segment ? "abm.editSegment" : "abm.newSegment")}
      className="max-w-2xl bg-surface"
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Problems state={result} />
        <Labeled label={t("abm.name")}>
          <input
            className={controlClass}
            value={draft.name}
            maxLength={ABM_LIMITS.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
        </Labeled>
        <Labeled label={t("abm.description")}>
          <input
            className={controlClass}
            value={draft.description}
            maxLength={ABM_LIMITS.description}
            onChange={(event) => setDraft({ ...draft, description: event.target.value })}
          />
        </Labeled>
        <p className="text-sm text-text-muted">{t("abm.segmentHint")}</p>
        {TECHNIQUES.filter((technique) => techniqueLabels(settings, technique).length > 0).map(
          (technique) => {
            const chosen = draft.labels[technique];
            return (
              <fieldset key={technique} className="rounded-md border border-border p-3">
                <legend className="px-1 font-semibold">{t(`abm.technique.${technique}`)}</legend>
                <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                  {techniqueLabels(settings, technique).map(({ id, name }) => {
                    const count = counts?.[technique].find((share) => share.id === id)?.count;
                    return (
                      <label key={id} className="flex items-center gap-2 text-md">
                        <input
                          type="checkbox"
                          checked={chosen.includes(id)}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              labels: {
                                ...draft.labels,
                                [technique]: event.target.checked
                                  ? [...chosen, id]
                                  : chosen.filter((other) => other !== id),
                              },
                            })
                          }
                        />
                        {name}
                        {count !== undefined && (
                          <span className="text-sm text-text-muted">({number(count)})</span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          },
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" isDisabled={busy} onPress={onClose}>
            {t("abm.cancel")}
          </Button>
          <Button type="submit" isDisabled={busy}>
            {t(busy ? "abm.saving" : "abm.save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
