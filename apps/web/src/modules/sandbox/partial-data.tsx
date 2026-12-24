"use client";

import { formatNumber } from "@crm/core/format";
import type { SandboxChoices } from "@crm/core/sandbox";
import { RECORD_LIMITS } from "@crm/core/sandbox/model";
import { searchKey } from "@crm/core/text";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectItem } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";

export interface PartialData {
  modules: readonly string[];
  recordLimit: (typeof RECORD_LIMITS)[number];
}

/** The chosen modules and the ones they cannot do without. */
export function withMandatory(
  chosen: Iterable<string>,
  choices: SandboxChoices["modules"],
): Set<string> {
  const parents = new Map(choices.map((module) => [module.name, module.parents]));
  return new Set([...chosen].flatMap((name) => [name, ...(parents.get(name) ?? [])]));
}

export function PartialDataChoice({
  value,
  choices,
  onDone,
  onCancel,
}: {
  value: PartialData;
  choices: SandboxChoices["modules"];
  onDone: (value: PartialData) => void;
  onCancel: () => void;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [chosen, setChosen] = useState<readonly string[]>(value.modules);
  const [limit, setLimit] = useState(value.recordLimit);
  const [search, setSearch] = useState("");
  const all = withMandatory(chosen, choices);
  const visible = choices.filter(({ name }) =>
    searchKey(display.getModulePlural(name)).includes(searchKey(search)),
  );
  return (
    <div className="space-y-4">
      <TextField label={t("dataAdmin.sandbox.searchModules")} value={search} onChange={setSearch} />
      <Checkbox
        label={t("dataAdmin.sandbox.allModules")}
        isSelected={all.size === choices.length}
        isIndeterminate={all.size > 0 && all.size < choices.length}
        onChange={(on) => setChosen(on ? choices.map(({ name }) => name) : [])}
      />
      <div className="max-h-[38vh] space-y-2 overflow-auto rounded-md border border-border p-4">
        {visible.map(({ name, parents }) => (
          <Checkbox
            key={name}
            label={display.getModulePlural(name)}
            // Another chosen module needs it.
            isDisabled={all.has(name) && !chosen.includes(name)}
            isSelected={all.has(name)}
            description={
              parents.length
                ? t("dataAdmin.sandbox.parents", {
                    modules: parents.map((parent) => display.getModulePlural(parent)).join(", "),
                  })
                : undefined
            }
            onChange={(on) =>
              setChosen(on ? [...chosen, name] : chosen.filter((other) => other !== name))
            }
          />
        ))}
      </div>
      <Select
        label={t("dataAdmin.sandbox.recordLimit")}
        items={RECORD_LIMITS.map((id) => ({ id }))}
        value={limit}
        onChange={(key) => setLimit(Number(key) as PartialData["recordLimit"])}
      >
        {({ id }) => (
          <SelectItem id={id}>
            {t("dataAdmin.sandbox.recordLimitOption", { count: formatNumber(id, format) })}
          </SelectItem>
        )}
      </Select>
      <ul className="list-disc space-y-1 ps-5 text-sm text-text-muted">
        <li>{t("dataAdmin.sandbox.partialNewest")}</li>
        <li>{t("dataAdmin.sandbox.partialRebuild")}</li>
        <li>{t("dataAdmin.sandbox.partialDeploy")}</li>
        <li>{t("dataAdmin.sandbox.partialWithout")}</li>
      </ul>
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onPress={onCancel}>
          {t("dataAdmin.sandbox.cancel")}
        </Button>
        <Button
          isDisabled={!chosen.length}
          onPress={() => onDone({ modules: chosen, recordLimit: limit })}
        >
          {t("dataAdmin.sandbox.done")}
        </Button>
      </div>
    </div>
  );
}
