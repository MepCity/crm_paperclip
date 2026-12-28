"use client";

import type { FieldValue } from "@crm/core/records";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { RecordFormScreen } from "@/components/records/form/record-form-screen";
import { SelectUserDialog } from "@/components/records/form/select-user-dialog";
import { useUiTranslations } from "@/i18n/client-provider";
import { useHomeCurrency } from "@/lib/api/client/hooks";
import {
  moduleCreatePath,
  moduleListDefaultPath,
  moduleRecordEditPath,
  moduleRecordPath,
  withSearchParams,
} from "@/lib/crm-paths";
import {
  consumeRecordCreatePrefill,
  readRecordCreatePrefill,
} from "@/lib/records/record-create-prefill";
import { readRecordListContext, referringRecordListHref } from "@/lib/records/record-list-context";
import type { WizardUse } from "@/server/wizard-use";
import { moduleEntry } from "./directory";
import type { ModuleScreenDefinition } from "./types";
import "@/components/parts.css";

export function ModuleFormClient({
  orgSlug,
  definition,
  currentUserId,
  recordId,
  cloneSourceId,
  createPrefill,
  wizards,
}: {
  orgSlug: string;
  definition: ModuleScreenDefinition;
  currentUserId: string;
  recordId?: string;
  cloneSourceId?: string;
  createPrefill?: Readonly<Record<string, FieldValue>>;
  wizards?: WizardUse;
}) {
  const moduleApiName = definition.apiName;
  const router = useRouter();
  const t = useUiTranslations();
  const homeCurrency = useHomeCurrency();
  const [returnTo] = useState(() =>
    recordId || cloneSourceId
      ? undefined
      : readRecordCreatePrefill(orgSlug, moduleApiName)?.returnTo,
  );
  const [sessionPrefill, setSessionPrefill] = useState<Readonly<Record<string, FieldValue>> | null>(
    () => {
      if (recordId || cloneSourceId) return null;
      return readRecordCreatePrefill(orgSlug, moduleApiName)?.fields ?? null;
    },
  );
  // Read from the router, not the window: during a client navigation the window URL lags behind.
  const searchParams = useSearchParams();
  const intentName = searchParams.get("intent");
  const [editIntent] = useState(() =>
    recordId && intentName ? definition.form.editIntents?.[intentName] : undefined,
  );

  useEffect(() => {
    if (recordId || cloneSourceId) return;
    const consumed = consumeRecordCreatePrefill(orgSlug, moduleApiName);
    if (consumed?.fields) {
      setSessionPrefill(consumed.fields);
    }
  }, [orgSlug, moduleApiName, recordId, cloneSourceId]);

  const prefill = useMemo(() => {
    if (recordId || cloneSourceId) return undefined;
    const combined = { ...sessionPrefill, ...createPrefill };
    return Object.keys(combined).length > 0 ? combined : undefined;
  }, [recordId, cloneSourceId, sessionPrefill, createPrefill]);
  const hasPrefill = prefill && Object.keys(prefill).length > 0;
  // A create opened from a record's card (Add New) goes back to that record on Cancel.
  const defaultCancel = cloneSourceId
    ? moduleRecordPath(orgSlug, definition.tab, cloneSourceId)
    : recordId
      ? moduleRecordPath(orgSlug, definition.tab, recordId)
      : (returnTo ?? moduleListDefaultPath(orgSlug, definition.tab));
  return (
    <div className="module-form-page record-form-page" data-form-variant={definition.form.variant}>
      <RecordFormScreen
        canvasOrgSlug={orgSlug}
        currentUserId={currentUserId}
        recordId={recordId}
        cloneSourceId={cloneSourceId}
        config={{
          module: moduleApiName,
          variant: definition.form.variant,
          rules: definition.form.rules,
          sectionColumnOverrides: definition.form.fallbackColumns,
          inventoryChrome: definition.form.inventoryChrome,
          inventoryFooterPinned: definition.form.inventoryFooterPinned,
          profileImageLaterModule: definition.form.profileImageLaterModule,
          profileImageIcon: definition.form.profileImageIcon,
          createPrefill: hasPrefill ? prefill : undefined,
          editIntent,
          wizards,
          currencyPrefix: homeCurrency.data?.symbol,
          paths: {
            detail: (id, targetModule) => {
              if (returnTo && !recordId && !cloneSourceId && !targetModule) return returnTo;
              if (targetModule) {
                const targetDef = moduleEntry(targetModule);
                return moduleRecordPath(orgSlug, targetDef?.tab ?? targetModule, id);
              }
              return moduleRecordPath(orgSlug, definition.tab, id);
            },
            record: (targetModule, id) => {
              const targetDef = moduleEntry(targetModule);
              return moduleRecordPath(orgSlug, targetDef?.tab ?? targetModule, id);
            },
            create: moduleCreatePath(orgSlug, definition.tab),
            createIn: (targetModule, params) => {
              const targetDef = moduleEntry(targetModule);
              const query = new URLSearchParams(params).toString();
              return `${moduleCreatePath(orgSlug, targetDef?.tab ?? targetModule)}${query ? `?${query}` : ""}`;
            },
            cancel: defaultCancel,
            wizard: (choice) => {
              // What the page was opened with stays; a draft belongs to the wizard that is left.
              const query = new URLSearchParams(searchParams);
              query.delete("draft");
              query.set("wizard", choice);
              return withSearchParams(
                recordId
                  ? moduleRecordEditPath(orgSlug, definition.tab, recordId)
                  : moduleCreatePath(orgSlug, definition.tab),
                query,
              );
            },
          },
          navigate: (path) => {
            const destination =
              !recordId && !cloneSourceId && !returnTo && path === defaultCancel
                ? (readRecordListContext(orgSlug, moduleApiName)?.listHref ??
                  referringRecordListHref(orgSlug, moduleApiName) ??
                  path)
                : path;
            router.push(destination);
          },
          renderOwnerPicker: (props) => (
            <SelectUserDialog
              {...props}
              title={t("records.dialogs.selectUser")}
              searchLabel={t("work.selectUser.search")}
              searchPlaceholder={t("work.selectUser.search")}
              selectedUserLabel={t("work.selectUser.selected")}
              selectColumnLabel={t("work.selectUser.select")}
              columnUserName={t("work.selectUser.userName")}
              columnAvatarLabel={t("work.selectUser.avatar")}
              columnRole={t("work.selectUser.role")}
              columnEmail={t("work.selectUser.email")}
              columnProfile={t("work.selectUser.profile")}
              cancelLabel={t("common.actions.cancel")}
              doneLabel={t("work.selectUser.done")}
            />
          ),
        }}
      />
    </div>
  );
}
