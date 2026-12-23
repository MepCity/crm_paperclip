"use client";

import type { CustomLink, CustomLinkInput } from "@crm/core/custom-actions";
import { MAX_LINKS } from "@crm/core/custom-actions/limits";
import { useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { useUiTranslations } from "@/i18n/client-provider";
import { ModuleFrame } from "@/modules/settings-modules/module-frame";
import { ActionTable } from "./action-table";
import { AddressField } from "./address-field";
import {
  EncodingChoice,
  Labelled,
  LastModified,
  livingProfiles,
  ProfileChoice,
  ProfileNames,
} from "./form-parts";
import type { ActionSettingsData, LinkActions } from "./port";
import { useActionForm } from "./use-action-form";

/** The links an administrator gives to the record page of one module. */
export function LinksScreen({
  orgSlug,
  module,
  data,
  links,
  actions,
}: {
  orgSlug: string;
  module: string;
  data: ActionSettingsData;
  links: readonly CustomLink[];
  actions: LinkActions;
}) {
  const t = useUiTranslations();
  const [editing, setEditing] = useState<CustomLink | "new" | null>(null);
  const [deleting, setDeleting] = useState<CustomLink | null>(null);
  const removal = useActionForm();
  const full = links.length >= MAX_LINKS;
  const find = (id: string) => links.find((link) => link.id === id) ?? null;

  return (
    <ModuleFrame orgSlug={orgSlug} module={module} page="custom-link">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <div className="max-w-3xl space-y-1 text-sm text-text-muted">
          <p>{t("customActions.links.intro")}</p>
          {full ? <p>{t("customActions.links.limit", { max: MAX_LINKS })}</p> : null}
        </div>
        <Button isDisabled={full} onPress={() => setEditing("new")}>
          {t("customActions.links.create")}
        </Button>
      </div>
      <ActionTable
        columns={[
          t("customActions.links.name"),
          t("customActions.description"),
          t("customActions.allowedProfiles"),
          t("customActions.lastModified"),
        ]}
        rows={links.map((link) => ({
          id: link.id,
          name: link.name,
          cells: [
            link.description,
            <ProfileNames key="profiles" data={data} ids={link.profileIds} />,
            <LastModified key="changed" data={data} by={link.updatedBy} at={link.updatedAt} />,
          ],
        }))}
        empty={t("customActions.links.empty")}
        busy={removal.busy}
        onEdit={(id) => setEditing(find(id))}
        onDelete={(id) => {
          removal.clear();
          setDeleting(find(id));
        }}
      />
      {editing ? (
        <LinkDialog
          module={module}
          data={data}
          link={editing === "new" ? null : editing}
          actions={actions}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("customActions.deleteTitle", { name: deleting.name })}
          message={t("customActions.links.deleteMessage")}
          confirmLabel={t("customActions.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={removal.busy}
          errorMessage={removal.general}
          onConfirm={async () => {
            if (await removal.run(() => actions.remove(deleting.id))) setDeleting(null);
          }}
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
        />
      ) : null}
    </ModuleFrame>
  );
}

function LinkDialog({
  module,
  data,
  link,
  actions,
  onClose,
}: {
  module: string;
  data: ActionSettingsData;
  link: CustomLink | null;
  actions: LinkActions;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const form = useActionForm();
  const [input, setInput] = useState<CustomLinkInput>(() => ({
    name: link?.name ?? "",
    description: link?.description ?? "",
    url: link?.url ?? "",
    encoding: link?.encoding ?? "UTF-8",
    profileIds: livingProfiles(data, link?.profileIds ?? []).map(({ id }) => id),
  }));
  const change = (next: Partial<CustomLinkInput>) => setInput((now) => ({ ...now, ...next }));
  const complete = Boolean(input.name.trim() && input.url.trim() && input.profileIds.length);
  const title = t(link ? "customActions.links.editTitle" : "customActions.links.create");

  return (
    <TopAlignedModal
      isOpen
      aria-labelledby="custom-link-title"
      onOpenChange={(open) => {
        if (!open && !form.busy) onClose();
      }}
      panelStyle={{ width: "min(680px, 95vw)" }}
    >
      <form
        className="max-h-[85vh] space-y-5 overflow-auto p-8"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!complete) return;
          const stored = link && { id: link.id, revision: link.revision };
          if (await form.run(() => actions.save(stored, input))) onClose();
        }}
      >
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="custom-link-title" className="text-xl font-semibold text-text">
            {title}
          </h2>
          <span className="text-sm text-text-muted">{t("customActions.required")}</span>
        </div>
        {form.general ? (
          <p role="alert" className="text-sm text-danger">
            {form.general}
          </p>
        ) : null}
        <Labelled label={`${t("customActions.links.name")} *`} error={form.errorOf("name")}>
          <input
            className={controlClass}
            maxLength={50}
            value={input.name}
            onChange={(event) => change({ name: event.target.value })}
          />
        </Labelled>
        <Labelled label={t("customActions.description")} error={form.errorOf("description")}>
          <textarea
            className={controlClass}
            rows={2}
            maxLength={250}
            value={input.description}
            onChange={(event) => change({ description: event.target.value })}
          />
        </Labelled>
        <AddressField
          module={module}
          fields={data.fields}
          value={input.url}
          error={form.errorOf("url")}
          onChange={(url) => change({ url })}
        />
        <EncodingChoice
          label={t("customActions.links.encoding")}
          value={input.encoding}
          onChange={(encoding) => change({ encoding })}
        />
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold text-text">
            {t("customActions.links.visibility")}
          </legend>
          <Checkbox isSelected isDisabled label={t("customActions.links.exposeUsers")} />
          <ProfileChoice
            label={t("customActions.links.addProfile")}
            data={data}
            value={input.profileIds}
            error={form.errorOf("profileIds")}
            onChange={(profileIds) => change({ profileIds })}
          />
        </fieldset>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" isDisabled={form.busy} onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={!complete || form.busy}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}
