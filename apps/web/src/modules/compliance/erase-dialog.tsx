"use client";

import type { ErasePreview, EraseResult } from "@crm/core/compliance";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { moduleRecordPath } from "@/lib/crm-paths";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER } from "@/modules/functions/shared";
import { erase, loadErase } from "./actions";
import { Problem } from "./problem";

const STAYS = ["linked", "text", "receipt", "backup", "outside"] as const;

/** Erasing one person: what goes, what stays and why, and afterwards what was left to do. */
export function EraseDialog({
  orgSlug,
  module,
  recordId,
  onClose,
  onErased,
}: {
  orgSlug: string;
  module: string;
  recordId: string;
  onClose: () => void;
  onErased: () => void;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const [preview, setPreview] = useState<Result<ErasePreview> | null>(null);
  const [block, setBlock] = useState(true);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<EraseResult> | null>(null);
  useEffect(() => {
    let current = true;
    void loadErase(orgSlug, module, recordId)
      .catch(() => NO_ANSWER)
      .then((answer) => {
        if (current) setPreview(answer);
      });
    return () => {
      current = false;
    };
  }, [orgSlug, module, recordId]);

  if (result?.ok) {
    const { value } = result;
    return (
      <DialogFrame title={t("compliance.erase.doneTitle")} onClose={onErased}>
        <p className="text-md text-text">
          {t("compliance.erase.done", {
            records: value.records,
            notes: value.notes,
            attachments: value.attachments,
            unlinked: value.unlinked,
          })}
        </p>
        {value.filesLeft > 0 && (
          <p role="alert" className="text-sm text-danger">
            {t("compliance.erase.filesLeft", { count: value.filesLeft })}
          </p>
        )}
        {value.mentions.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm text-text">{t("compliance.erase.mentions")}</p>
            <ul className="max-h-60 list-disc overflow-y-auto ps-5 text-sm">
              {value.mentions.map((one) => (
                <li key={`${one.module}-${one.id}`}>
                  {display.getModuleSingular(one.module)}:{" "}
                  <Link href={moduleRecordPath(orgSlug, one.module, one.id)} target="_blank">
                    {one.name || one.id}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex justify-end">
          <Button onPress={onErased}>{t("common.actions.close")}</Button>
        </div>
      </DialogFrame>
    );
  }
  return (
    <DialogFrame title={t("compliance.erase.title")} onClose={onClose}>
      {!preview && <p role="status">{t("common.loading")}</p>}
      <Problem result={preview} />
      {preview?.ok && (
        <>
          <p className="text-md text-text">{t("compliance.erase.text")}</p>
          <ul className="list-disc ps-5 text-md text-text">
            {preview.value.people.map((person) => (
              <li key={`${person.module}-${person.id}`}>
                {display.getModuleSingular(person.module)}: {person.name || person.id}
                {person.deleted && ` (${t("compliance.erase.inBin")})`}
              </li>
            ))}
          </ul>
          <div className="space-y-2 text-sm text-text">
            <h3 className="font-semibold">{t("compliance.erase.stays")}</h3>
            <ul className="list-disc space-y-1 ps-5">
              {STAYS.map((id) => (
                <li key={id}>
                  {t(`compliance.erase.stay.${id}`, { count: preview.value.activities })}
                </li>
              ))}
              {block && preview.value.canBlock && <li>{t("compliance.erase.stay.hash")}</li>}
            </ul>
          </div>
          {preview.value.canBlock && (
            <Checkbox
              label={t("compliance.erase.block")}
              description={t("compliance.erase.blockHelp")}
              isSelected={block}
              onChange={setBlock}
            />
          )}
          <Checkbox label={t("compliance.erase.sure")} isSelected={sure} onChange={setSure} />
          <Problem result={result} />
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onPress={onClose}>
              {t("common.actions.cancel")}
            </Button>
            <Button
              variant="danger"
              isDisabled={!sure}
              isPending={busy}
              onPress={async () => {
                setBusy(true);
                setResult(
                  await erase(orgSlug, module, recordId, {
                    block: block && preview.value.canBlock,
                    expected: preview.value.people.length,
                  }).catch(() => NO_ANSWER),
                );
                setBusy(false);
              }}
            >
              {t("compliance.erase.confirm")}
            </Button>
          </div>
        </>
      )}
    </DialogFrame>
  );
}
