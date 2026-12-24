"use client";

import { useEffect, useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { RadioGroup } from "@/components/ui/radio-group";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Select, SelectItem } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { accessName } from "@/i18n/access-names";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import {
  DialogActions,
  DialogFrame,
  ErrorText,
  useAction,
} from "@/modules/documents/document-dialogs";
import { documentErrorKey } from "@/modules/documents/errors";
import type {
  TemplateFolder,
  TemplateListPort,
  TemplateRow,
  TemplateSharee,
  TemplateSharing,
  TemplateVisibility,
} from "./port";

const NO_FOLDER = "none";

export function MoveTemplateDialog({
  port,
  item,
  name = item.name,
  folders,
  onDone,
  onClose,
}: {
  port: Pick<TemplateListPort<TemplateRow>, "update">;
  item: TemplateRow;
  name?: string;
  folders: readonly TemplateFolder[];
  onDone: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [folder, setFolder] = useState(item.folderId ?? NO_FOLDER);
  const { pending, error, run } = useAction(onClose);
  return (
    <DialogFrame title={t("modules.templates.moveTitle", { name })} onClose={onClose}>
      <Select
        label={t("modules.templates.folder")}
        items={[{ id: NO_FOLDER, name: t("modules.templates.noFolder") }, ...folders]}
        value={folder}
        onChange={(key) => setFolder(String(key))}
      >
        {(entry) => (
          <SelectItem id={entry.id} textValue={entry.name}>
            {entry.name}
          </SelectItem>
        )}
      </Select>
      <ErrorText error={error} />
      <DialogActions
        onClose={onClose}
        label={t("modules.templates.move")}
        disabled={folder === (item.folderId ?? NO_FOLDER)}
        pending={pending}
        onPress={() =>
          void run(async () => {
            await port.update(item.id, { folderId: folder === NO_FOLDER ? null : folder });
            await onDone();
          })
        }
      />
    </DialogFrame>
  );
}

export function ShareTemplateDialog({
  port,
  item,
  name = item.name,
  withEditing = false,
  onDone,
  onClose,
}: {
  port: Pick<TemplateListPort<TemplateRow>, "getSharing" | "setSharing">;
  item: TemplateRow;
  name?: string;
  /** Also says who may change the template. */
  withEditing?: boolean;
  onDone: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [targets, setTargets] = useState<TemplateSharing["targets"] | null>(null);
  const [visibility, setVisibility] = useState<TemplateVisibility>(item.visibility);
  const [publicEdit, setPublicEdit] = useState(false);
  const [shares, setShares] = useState<TemplateSharing["shares"]>([]);
  const [loadError, setLoadError] = useState<MessageKey | null>(null);
  const { pending, error, run } = useAction(onClose);

  useEffect(() => {
    let live = true;
    port.getSharing(item.id).then(
      (sharing) => {
        if (!live) return;
        setVisibility(sharing.visibility);
        setPublicEdit(sharing.publicEdit ?? false);
        setShares(sharing.shares);
        setTargets(sharing.targets);
      },
      (failure) => live && setLoadError(documentErrorKey(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, item.id]);

  const addLabel = t(withEditing ? "inventoryTemplates.addShare" : "modules.documents.addPerson");
  const shownName = (type: TemplateSharee["type"], name: string) =>
    type === "role"
      ? t("modules.documents.roleName", { name: accessName(name, t) })
      : type === "group"
        ? t("inventoryTemplates.groupName", { name })
        : name;
  const taken = new Set(shares.map((share) => `${share.type}:${share.id}`));
  const options = (
    [
      ["user", targets?.users],
      ["role", targets?.roles],
      ["group", targets?.groups],
    ] as const
  )
    .flatMap(([type, rows]) =>
      (rows ?? []).map((row) => ({ ...row, type, text: shownName(type, row.name) })),
    )
    .filter((option) => !taken.has(`${option.type}:${option.id}`));

  return (
    <DialogFrame title={t("modules.templates.shareTitle", { name })} onClose={onClose}>
      {targets === null && !loadError ? <Spinner /> : null}
      <ErrorText error={loadError} />
      {targets ? (
        <>
          <RadioGroup
            label={t("modules.templates.whoCanUse")}
            value={visibility}
            onChange={(value) => setVisibility(value as TemplateVisibility)}
            options={[
              {
                value: "private",
                label: t("modules.templates.visibilityPrivate"),
                isDisabled: !item.isMine,
              },
              {
                value: "shared",
                label: t(
                  withEditing
                    ? "inventoryTemplates.visibilityShared"
                    : "modules.templates.visibilityShared",
                ),
              },
              { value: "public", label: t("modules.templates.visibilityPublic") },
            ]}
          />
          {visibility === "shared" ? (
            <>
              <SearchableSelect
                label={addLabel}
                hideLabel
                valueText={addLabel}
                options={options}
                optionKey={(option) => `${option.type}:${option.id}`}
                optionText={(option) => option.text}
                selectedKey={null}
                onSelect={({ type, id, name }) => setShares([...shares, { type, id, name }])}
                searchLabel={t("modules.documents.searchPeople")}
                searchPlaceholder={t("modules.documents.searchPeople")}
                panelTitle={addLabel}
              >
                {(option) => (
                  <SelectItem id={`${option.type}:${option.id}`} textValue={option.text}>
                    {option.text}
                  </SelectItem>
                )}
              </SearchableSelect>
              <ul
                aria-label={t("modules.documents.sharedWith")}
                className="max-h-64 divide-y divide-border overflow-auto"
              >
                {shares.map((share) => {
                  const name = shownName(share.type, share.name);
                  return (
                    <li key={`${share.type}:${share.id}`} className="flex items-center gap-2 py-2">
                      <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
                      {withEditing ? (
                        <select
                          aria-label={t("inventoryTemplates.accessOf", { name })}
                          value={share.canEdit ? "edit" : "use"}
                          onChange={(event) => {
                            const canEdit = event.target.value === "edit";
                            setShares(
                              shares.map((row) => (row === share ? { ...row, canEdit } : row)),
                            );
                          }}
                          className="rounded-md border border-border bg-surface px-2 py-1 text-sm"
                        >
                          <option value="use">{t("inventoryTemplates.canUse")}</option>
                          <option value="edit">{t("inventoryTemplates.canEdit")}</option>
                        </select>
                      ) : null}
                      <button
                        type="button"
                        aria-label={t("modules.documents.removeAccess", { name })}
                        className="p-1 text-text-muted"
                        onClick={() => setShares(shares.filter((row) => row !== share))}
                      >
                        <Icons.close className="size-4" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
          {withEditing && visibility === "public" ? (
            <Checkbox
              label={t("inventoryTemplates.publicEdit")}
              isSelected={publicEdit}
              onChange={setPublicEdit}
            />
          ) : null}
        </>
      ) : null}
      <ErrorText error={error} />
      <DialogActions
        onClose={onClose}
        label={t("common.actions.save")}
        disabled={targets === null || (visibility === "shared" && shares.length === 0)}
        pending={pending}
        onPress={() =>
          void run(async () => {
            await port.setSharing(item.id, {
              visibility,
              ...(withEditing ? { publicEdit } : {}),
              shares:
                visibility === "shared"
                  ? shares.map(({ type, id, canEdit }) => ({
                      type,
                      id,
                      ...(withEditing ? { canEdit: canEdit ?? false } : {}),
                    }))
                  : [],
            });
            await onDone();
          })
        }
      />
    </DialogFrame>
  );
}
