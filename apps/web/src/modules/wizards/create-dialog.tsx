"use client";

import { WIZARD_LIMITS, WIZARD_MODULES, type WizardModule } from "@crm/core/wizards/model";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useWithMadeModules } from "@/lib/made-modules-context";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { loadWizardSections } from "./actions";
import { Checklist, Problem, Radios } from "./controls";
import { layoutIdOf } from "./fields";
import type { WizardResult } from "./types";

/** Name, module and layout of a new wizard. Nothing is stored before it is saved in the builder. */
export function CreateDialog({ orgSlug, onClose }: { orgSlug: string; onClose: () => void }) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const modules = useWithMadeModules(WIZARD_MODULES);
  const [name, setName] = useState("");
  const [module, setModule] = useState<WizardModule | "">("");
  const [layout, setLayout] = useState("");
  const [type, setType] = useState<"blank" | "layout">("blank");
  const [which, setWhich] = useState<"all" | "some">("all");
  const [sections, setSections] = useState<readonly string[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [result, setResult] = useState<WizardResult<unknown> | null>(null);
  const wanted = useRef("");
  const some = type === "layout" && which === "some";
  const ready = Boolean(name.trim() && module && layout) && (!some || chosen.length > 0);

  async function chooseModule(next: WizardModule | "") {
    wanted.current = next;
    setModule(next);
    setLayout("");
    setSections([]);
    setChosen([]);
    setResult(null);
    if (!next) return;
    const answer = await loadWizardSections(orgSlug, next).catch(
      (): WizardResult<string[]> => ({ ok: false, message: t("common.error") }),
    );
    if (wanted.current !== next) return;
    if (answer.ok) setSections(answer.value);
    else setResult(answer);
  }
  function open() {
    const query = new URLSearchParams({ module, name: name.trim(), type });
    if (some) for (const section of chosen) query.append("section", section);
    router.push(`/crm/${orgSlug}/settings/wizard/create?${query}`);
  }
  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="create-wizard-title"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      panelStyle={{ width: "min(640px, 95vw)" }}
    >
      <form
        className="space-y-5 p-8"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) open();
        }}
      >
        <h2 id="create-wizard-title" className="font-semibold text-text text-xl">
          {t("wizards.create")}
        </h2>
        <Problem result={result} />
        <Labeled label={`${t("wizards.name")} *`}>
          <input
            required
            className={controlClass}
            maxLength={WIZARD_LIMITS.name}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <div className="grid gap-4 sm:grid-cols-2">
          <Choice
            label={`${t("wizards.module")} *`}
            value={module}
            options={[
              { id: "" as WizardModule, label: t("wizards.choose") },
              ...modules.map((id) => ({ id, label: display.getModulePlural(id) })),
            ]}
            onChange={(next) => void chooseModule(next)}
          />
          <Labeled label={`${t("wizards.layout")} *`}>
            <select
              className={controlClass}
              value={layout}
              disabled={!module}
              onChange={(event) => setLayout(event.target.value)}
            >
              <option value="">{t("wizards.choose")}</option>
              {module && <option value={layoutIdOf(module)}>{t("wizards.standardLayout")}</option>}
            </select>
          </Labeled>
        </div>
        <Radios
          legend={t("wizards.start")}
          value={type}
          options={[
            { id: "blank", label: t("wizards.blank"), hint: t("wizards.blankHint") },
            { id: "layout", label: t("wizards.generated"), hint: t("wizards.generatedHint") },
          ]}
          onChange={setType}
        />
        {type === "layout" && sections.length > 0 && (
          <div className="space-y-3 pl-6">
            <Radios
              legend={t("wizards.sections")}
              value={which}
              options={[
                { id: "all", label: t("wizards.allSections") },
                { id: "some", label: t("wizards.someSections") },
              ]}
              onChange={setWhich}
            />
            {which === "some" && module && (
              <Checklist
                legend={t("wizards.someSections")}
                options={sections.map((id) => ({
                  id,
                  name: display.getLayoutSectionLabel(module, id),
                }))}
                value={chosen}
                onChange={setChosen}
              />
            )}
          </div>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("wizards.cancel")}
          </Button>
          <Button type="submit" isDisabled={!ready}>
            {t("wizards.next")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
