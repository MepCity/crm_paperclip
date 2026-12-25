"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { useUiTranslations } from "@/i18n/client-provider";
import { FieldHint } from "./form-row";

export function NotifyTaskAssignee({
  selected,
  onChange,
}: {
  selected: boolean;
  onChange: (selected: boolean) => void;
}) {
  const t = useUiTranslations();
  return (
    <div className="flex items-center gap-2">
      <Checkbox label={t("automation.notifyAssignee")} isSelected={selected} onChange={onChange} />
      <FieldHint text={t("automation.notifyAssigneeHint")} />
    </div>
  );
}
