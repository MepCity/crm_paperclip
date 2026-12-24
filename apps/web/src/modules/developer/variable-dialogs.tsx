"use client";

import { isSecretName } from "@crm/core/functions/model";
import {
  VARIABLE_LIMITS,
  VARIABLE_TYPES,
  type Variable,
  type VariableGroup,
  type VariableType,
} from "@crm/core/variables/model";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import { apiNameOf } from "@/modules/functions/details-dialog";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER, Refusal } from "@/modules/functions/shared";
import { Uses } from "./uses";
import {
  addVariable,
  changeValues,
  changeVariable,
  loadVariableUses,
  saveGroup,
} from "./variable-actions";
import { VariableValue } from "./variable-value";

const NEW_GROUP = "new";
export const groupName = (
  t: ReturnType<typeof useUiTranslations>,
  { name, isDefault }: Pick<VariableGroup, "name" | "isDefault">,
) => (isDefault && name === "General" ? t("developer.variables.general") : name);

function usePlace() {
  const t = useUiTranslations();
  return (path: string) =>
    path === "name" ||
    path === "apiName" ||
    path === "description" ||
    path === "type" ||
    path === "value"
      ? t(`developer.common.${path}`)
      : path === "groupId"
        ? t("developer.variables.group")
        : undefined;
}

function Names({
  draft,
  named: startNamed,
  onChange,
}: {
  draft: { name: string; apiName: string; description: string };
  named: boolean;
  onChange: (change: Partial<{ name: string; apiName: string; description: string }>) => void;
}) {
  const t = useUiTranslations();
  const [named, setNamed] = useState(startNamed);
  return (
    <>
      <Labeled label={t("developer.common.name")}>
        <input
          required
          className={controlClass}
          maxLength={100}
          value={draft.name}
          onChange={({ target: { value } }) =>
            onChange({ name: value, ...(named ? {} : { apiName: apiNameOf(value) }) })
          }
        />
      </Labeled>
      <Labeled label={t("developer.common.apiName")}>
        <input
          required
          className={`${controlClass} font-mono`}
          maxLength={50}
          value={draft.apiName}
          onChange={(event) => {
            setNamed(true);
            onChange({ apiName: event.target.value });
          }}
        />
      </Labeled>
      <p className="text-sm text-text-muted">{t("developer.common.apiNameHint")}</p>
      <Labeled label={t("developer.common.description")}>
        <textarea
          className={controlClass}
          rows={2}
          maxLength={1000}
          value={draft.description}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </Labeled>
    </>
  );
}

function Buttons({ busy, onClose }: { busy: boolean; onClose: () => void }) {
  const t = useUiTranslations();
  return (
    <div className="flex justify-end gap-3">
      <Button variant="secondary" onPress={onClose}>
        {t("developer.common.cancel")}
      </Button>
      <Button type="submit" isPending={busy}>
        {t("developer.common.save")}
      </Button>
    </div>
  );
}

export function VariableDialog({
  orgSlug,
  groups,
  existing,
  onClose,
  onSaved,
  onNewGroup,
}: {
  orgSlug: string;
  groups: readonly VariableGroup[];
  existing?: Variable;
  onClose: () => void;
  onSaved: () => void;
  onNewGroup: () => void;
}) {
  const t = useUiTranslations();
  const place = usePlace();
  const [draft, setDraft] = useState({
    name: existing?.name ?? "",
    apiName: existing?.apiName ?? "",
    description: existing?.description ?? "",
    type: (existing?.type ?? "") as VariableType | "",
    groupId: existing?.groupId ?? groups[0]?.id ?? "",
    value: existing?.value ?? null,
    inTemplates: existing?.inTemplates ?? true,
  });
  const [chosen, setChosen] = useState(existing !== undefined);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<Variable> | null>(null);
  // A key or password is not offered to templates unless somebody asks for it.
  const inTemplates =
    chosen || !isSecretName(`${draft.name} ${draft.apiName}`) ? draft.inTemplates : false;
  return (
    <DialogFrame
      title={t(existing ? "developer.variables.editTitle" : "developer.variables.createTitle")}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          const { type, groupId, ...change } = { ...draft, inTemplates };
          if (!type) return;
          setBusy(true);
          const saved = await (existing
            ? changeVariable(orgSlug, existing.id, change, existing.revision)
            : addVariable(orgSlug, { ...change, type, groupId })
          ).catch(() => NO_ANSWER);
          setBusy(false);
          setResult(saved);
          if (saved.ok) onSaved();
        }}
      >
        <Refusal result={result} place={place} />
        <Names
          draft={draft}
          named={existing !== undefined}
          onChange={(change) => setDraft({ ...draft, ...change })}
        />
        {existing && <Uses orgSlug={orgSlug} load={() => loadVariableUses(orgSlug, existing.id)} />}
        <Labeled label={t("developer.common.type")}>
          <select
            required
            className={controlClass}
            disabled={existing !== undefined}
            value={draft.type}
            onChange={(event) =>
              setDraft({ ...draft, type: event.target.value as VariableType, value: null })
            }
          >
            <option value="" disabled>
              {t("developer.common.choose")}
            </option>
            {VARIABLE_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`developer.variables.types.${type}`)}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled label={t("developer.variables.group")}>
          <select
            required
            className={controlClass}
            disabled={existing !== undefined}
            value={draft.groupId}
            onChange={(event) =>
              event.target.value === NEW_GROUP
                ? onNewGroup()
                : setDraft({ ...draft, groupId: event.target.value })
            }
          >
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {groupName(t, group)}
              </option>
            ))}
            {!existing && groups.length <= VARIABLE_LIMITS.groups && (
              <option value={NEW_GROUP}>{t("developer.variables.newGroup")}</option>
            )}
          </select>
        </Labeled>
        <p className="text-sm text-text-muted">{t("developer.variables.fixedHint")}</p>
        {draft.type && (
          <VariableValue
            key={draft.type}
            label={t("developer.common.value")}
            type={draft.type}
            value={draft.value}
            onChange={(value) => setDraft((now) => ({ ...now, value }))}
          />
        )}
        <div>
          <label className="flex items-center gap-2 text-sm text-text">
            <input
              type="checkbox"
              checked={inTemplates}
              onChange={(event) => {
                setChosen(true);
                setDraft({ ...draft, inTemplates: event.target.checked });
              }}
            />
            {t("developer.variables.inTemplates")}
          </label>
          <p className="mt-1 text-sm text-text-muted">{t("developer.variables.inTemplatesHint")}</p>
        </div>
        <Buttons busy={busy} onClose={onClose} />
      </form>
    </DialogFrame>
  );
}

export function GroupDialog({
  orgSlug,
  existing,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  existing?: VariableGroup;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useUiTranslations();
  const place = usePlace();
  const [draft, setDraft] = useState({
    name: existing ? groupName(t, existing) : "",
    apiName: existing?.apiName ?? "",
    description: existing?.description ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<null> | null>(null);
  return (
    <DialogFrame
      title={t(existing ? "developer.variables.editGroup" : "developer.variables.newGroup")}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          const saved = await saveGroup(
            orgSlug,
            // The default group keeps its name in every language until somebody gives it another.
            existing && draft.name === groupName(t, existing)
              ? { ...draft, name: existing.name }
              : draft,
            existing,
          ).catch(() => NO_ANSWER);
          setBusy(false);
          setResult(saved);
          if (saved.ok) onSaved();
        }}
      >
        <Refusal result={result} place={place} />
        <Names
          draft={draft}
          named={existing !== undefined}
          onChange={(change) => setDraft({ ...draft, ...change })}
        />
        <Buttons busy={busy} onClose={onClose} />
      </form>
    </DialogFrame>
  );
}

/** All values of a group at once, as the reference edits them. */
export function ValuesDialog({
  orgSlug,
  group,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  group: VariableGroup;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useUiTranslations();
  const [values, setValues] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<null> | null>(null);
  return (
    <DialogFrame
      title={t("developer.variables.editValuesOf", { name: groupName(t, group) })}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          const changes = group.variables
            .filter(({ id }) => Object.hasOwn(values, id))
            .map(({ id, revision }) => ({ key: id, value: values[id] ?? null, revision }));
          const saved = await changeValues(orgSlug, changes).catch(() => NO_ANSWER);
          setBusy(false);
          setResult(saved);
          if (saved.ok) onSaved();
        }}
      >
        <Refusal
          result={result}
          place={(path) => group.variables.find(({ apiName }) => apiName === path)?.name}
        />
        {group.variables.map(({ id, name, type, value }) => (
          <VariableValue
            key={id}
            label={name}
            type={type}
            value={Object.hasOwn(values, id) ? (values[id] ?? null) : value}
            onChange={(next) => setValues((now) => ({ ...now, [id]: next }))}
          />
        ))}
        <Buttons busy={busy} onClose={onClose} />
      </form>
    </DialogFrame>
  );
}
