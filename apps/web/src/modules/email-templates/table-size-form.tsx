"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/number-field";
import { useUiTranslations } from "@/i18n/client-provider";

export function TableSizeForm({ onInsert }: { onInsert: (rows: number, columns: number) => void }) {
  const t = useUiTranslations();
  const [rows, setRows] = useState(2);
  const [columns, setColumns] = useState(2);
  return (
    <div className="w-48 space-y-3">
      <NumberField
        label={t("modules.templates.tools.rows")}
        minValue={1}
        maxValue={30}
        value={rows}
        onChange={(value) => setRows(value || 1)}
      />
      <NumberField
        label={t("modules.templates.tools.columns")}
        minValue={1}
        maxValue={8}
        value={columns}
        onChange={(value) => setColumns(value || 1)}
      />
      <Button size="sm" onPress={() => onInsert(rows, columns)}>
        {t("modules.templates.tools.insertTable")}
      </Button>
    </div>
  );
}
