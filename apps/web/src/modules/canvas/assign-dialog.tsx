"use client";

import type { CanvasAssignments, CanvasSummary } from "@crm/core/canvas/model";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { controlClass } from "@/modules/automation-rules/controls";
import { assignCanvas, loadCanvasAssignments } from "./actions";
import type { ModuleLayout } from "./create-dialog";
import { designName } from "./names";

export interface ProfileName {
  id: string;
  name: string;
}

/** Which profile sees which design on the record page of a module. */
export function AssignDialog({
  kind,
  orgSlug,
  layouts,
  designs,
  profiles,
  first,
  onClose,
}: {
  kind: "detail" | "form";
  orgSlug: string;
  layouts: readonly ModuleLayout[];
  designs: readonly CanvasSummary[];
  profiles: readonly ProfileName[];
  /** The module that is open at the start. */
  first?: string;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const router = useRouter();
  const withDesign = layouts.filter(({ module, layoutId }) =>
    designs.some((item) => item.module === module && item.layoutId === layoutId),
  );
  const [module, setModule] = useState(first ?? withDesign[0]?.module ?? "");
  const layoutId = layouts.find((item) => item.module === module)?.layoutId;
  const offered = designs.filter((item) => item.module === module && item.layoutId === layoutId);
  const [before, setBefore] = useState<CanvasAssignments | null>(null);
  const [after, setAfter] = useState<CanvasAssignments>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new attempt reads again
  useEffect(() => {
    if (!layoutId) return;
    let open = true;
    setBefore(null);
    loadCanvasAssignments(orgSlug, module, layoutId, kind)
      .then((result) => {
        if (!open) return;
        if (result.ok) {
          setBefore(result.value);
          setAfter(result.value);
        } else setProblem(result.message);
      })
      .catch(() => open && setProblem(t("common.error")));
    return () => {
      open = false;
    };
  }, [orgSlug, module, layoutId, kind, attempt, t]);
  const save = async () => {
    if (!before || !layoutId) return;
    setBusy(true);
    setProblem(null);
    const name = display.getModulePlural(module);
    const result = await assignCanvas(
      orgSlug,
      { module, layoutId, name, kind },
      before,
      after,
    ).catch(() => null);
    setBusy(false);
    if (result?.ok) {
      router.refresh();
      onClose();
      return;
    }
    setProblem(result?.message ?? t("common.error"));
    setAttempt(attempt + 1);
  };
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => !open && onClose()}
      aria-labelledby="canvas-assign-title"
      panelStyle={{ width: "min(620px, 94vw)" }}
    >
      <div className="space-y-4 p-6">
        <h2 id="canvas-assign-title" className="text-xl font-semibold text-text">
          {t("canvas.assign.title")}
        </h2>
        <p className="text-md text-text-muted">
          {t(kind === "form" ? "canvas.form.assignHint" : "canvas.assign.hint")}
        </p>
        {problem ? (
          <p role="alert" className="text-md text-danger">
            {problem}
          </p>
        ) : null}
        {withDesign.length ? (
          <>
            <label className="flex flex-col gap-1 text-sm text-text-muted">
              {t("canvas.list.module")}
              <select
                className={controlClass}
                value={module}
                onChange={(event) => {
                  setProblem(null);
                  setModule(event.target.value);
                }}
              >
                {withDesign.map((item) => (
                  <option key={item.module} value={item.module}>
                    {display.getModulePlural(item.module)} · {t("canvas.list.standardLayout")}
                  </option>
                ))}
              </select>
            </label>
            <table className="w-full text-md text-text">
              <thead>
                <tr className="text-left text-sm text-text-muted">
                  <th className="py-2 font-semibold">{t("canvas.assign.profile")}</th>
                  <th className="py-2 font-semibold">{t("canvas.assign.design")}</th>
                </tr>
              </thead>
              <tbody>
                {profiles.map((profile) => (
                  <tr key={profile.id} className="border-t border-border">
                    <td className="py-2 pr-4">{accessName(profile.name, t)}</td>
                    <td className="py-2">
                      <select
                        className={`${controlClass} w-full`}
                        aria-label={t("canvas.assign.for", {
                          profile: accessName(profile.name, t),
                        })}
                        disabled={!before || busy}
                        value={after[profile.id] ?? ""}
                        onChange={(event) => {
                          const { [profile.id]: _old, ...rest } = after;
                          setAfter(
                            event.target.value
                              ? { ...rest, [profile.id]: event.target.value }
                              : rest,
                          );
                        }}
                      >
                        <option value="">{t("canvas.assign.standard")}</option>
                        {offered.map((item) => (
                          <option
                            key={item.id}
                            value={item.id}
                            disabled={Boolean(item.templateId && !item.enabled)}
                          >
                            {designName(t, item)}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : (
          <p className="text-md text-text">{t("canvas.assign.none")}</p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button isDisabled={!before || busy} onPress={() => void save()}>
            {t("common.actions.save")}
          </Button>
        </div>
      </div>
    </TopAlignedModal>
  );
}
