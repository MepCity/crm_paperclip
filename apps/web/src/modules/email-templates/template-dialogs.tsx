"use client";

import { useEffect, useState } from "react";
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
  EmailTemplateFolder,
  EmailTemplateItem,
  EmailTemplatesPort,
  TemplateSharing,
  TemplateVisibility,
} from "./port";

const NO_FOLDER = "none";

export function MoveTemplateDialog({
  port,
  item,
  folders,
  onDone,
  onClose,
}: {
  port: EmailTemplatesPort;
  item: EmailTemplateItem;
  folders: readonly EmailTemplateFolder[];
  onDone: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [folder, setFolder] = useState(item.folderId ?? NO_FOLDER);
  const { pending, error, run } = useAction(onClose);
  return (
    <DialogFrame title={t("modules.templates.moveTitle", { name: item.name })} onClose={onClose}>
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
  onDone,
  onClose,
}: {
  port: EmailTemplatesPort;
  item: EmailTemplateItem;
  onDone: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [targets, setTargets] = useState<TemplateSharing["targets"] | null>(null);
  const [visibility, setVisibility] = useState<TemplateVisibility>(item.visibility);
  const [shares, setShares] = useState<TemplateSharing["shares"]>([]);
  const [loadError, setLoadError] = useState<MessageKey | null>(null);
  const { pending, error, run } = useAction(onClose);

  useEffect(() => {
    let live = true;
    port.getSharing(item.id).then(
      (sharing) => {
        if (!live) return;
        setVisibility(sharing.visibility);
        setShares(sharing.shares);
        setTargets(sharing.targets);
      },
      (failure) => live && setLoadError(documentErrorKey(failure)),
    );
    return () => {
      live = false;
    };
  }, [port, item.id]);

  const roleName = (name: string) => t("modules.documents.roleName", { name: accessName(name, t) });
  const taken = new Set(shares.map((share) => `${share.type}:${share.id}`));
  const options = [
    ...(targets?.users ?? []).map((user) => ({ ...user, type: "user" as const, text: user.name })),
    ...(targets?.roles ?? []).map((role) => ({
      ...role,
      type: "role" as const,
      text: roleName(role.name),
    })),
  ].filter((option) => !taken.has(`${option.type}:${option.id}`));

  return (
    <DialogFrame title={t("modules.templates.shareTitle", { name: item.name })} onClose={onClose}>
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
              { value: "shared", label: t("modules.templates.visibilityShared") },
              { value: "public", label: t("modules.templates.visibilityPublic") },
            ]}
          />
          {visibility === "shared" ? (
            <>
              <SearchableSelect
                label={t("modules.documents.addPerson")}
                hideLabel
                valueText={t("modules.documents.addPerson")}
                options={options}
                optionKey={(option) => `${option.type}:${option.id}`}
                optionText={(option) => option.text}
                selectedKey={null}
                onSelect={({ type, id, name }) => setShares([...shares, { type, id, name }])}
                searchLabel={t("modules.documents.searchPeople")}
                searchPlaceholder={t("modules.documents.searchPeople")}
                panelTitle={t("modules.documents.addPerson")}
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
                  const name = share.type === "role" ? roleName(share.name) : share.name;
                  return (
                    <li key={`${share.type}:${share.id}`} className="flex items-center gap-2 py-2">
                      <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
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
              shares: visibility === "shared" ? shares.map(({ type, id }) => ({ type, id })) : [],
            });
            await onDone();
          })
        }
      />
    </DialogFrame>
  );
}
