"use client";

import { isAddressEntry } from "@crm/core/security/addresses";
import {
  ASSIGNEE_KINDS,
  type Assignee,
  type AssigneeKind,
  PASSWORD_PRESETS,
  type PasswordPreset,
  type PasswordRules,
  POLICY_LIMITS,
  type PolicyPart,
  type PolicyRules,
  presetOf,
  type SecurityPolicy,
} from "@crm/core/security/model";
import { X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useChanged, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useUiTranslations } from "@/i18n/client-provider";
import type { ActionState } from "@/lib/action";
import { Choice, controlClass, Labeled, WholeNumber } from "@/modules/automation-rules/controls";
import { saveDefaultPolicyAction, savePolicyAction } from "./actions";
import { assigneeName, type Choices } from "./security-policies-screen";

const FIRST_PASSWORD: PasswordRules = { ...PASSWORD_PRESETS.basic, maxAgeDays: 0, history: 0 };
/** Numbers while they are typed: an empty box is null. */
type Typed<T> = { [K in keyof T]: T[K] extends number | undefined ? number | null : T[K] };
type SessionDraft = {
  maxDays: number | null;
  idleMinutes: number | null;
  maxSessions: number | null;
};

export function PolicyEditor({
  orgSlug,
  policy,
  isDefault,
  address,
  choices,
  onClose,
}: {
  orgSlug: string;
  /** Null for a new one, and for a default policy nobody saved yet. */
  policy: SecurityPolicy | null;
  isDefault: boolean;
  address: string | null;
  choices: Choices;
  onClose: (saved: boolean) => void;
}) {
  const t = useUiTranslations();
  const rules = policy?.rules ?? {};
  const [name, setName] = useState(policy?.name ?? "");
  const [description, setDescription] = useState(policy?.description ?? "");
  const [assignees, setAssignees] = useState<readonly Assignee[]>(policy?.assignees ?? []);
  const [kind, setKind] = useState<AssigneeKind>("user");
  const [parts, setParts] = useState<Record<PolicyPart, boolean>>({
    password: rules.password !== undefined,
    secondFactor: rules.secondFactor !== undefined,
    addresses: rules.addresses !== undefined,
    session: rules.session !== undefined,
  });
  const [password, setPassword] = useState<Typed<PasswordRules>>(rules.password ?? FIRST_PASSWORD);
  const [custom, setCustom] = useState(presetOf(rules.password ?? FIRST_PASSWORD) === "custom");
  const [required, setRequired] = useState(rules.secondFactor?.required ?? true);
  const [addresses, setAddresses] = useState(rules.addresses?.join("\n") ?? "");
  const [session, setSession] = useState<SessionDraft>({
    maxDays: rules.session?.maxDays ?? null,
    idleMinutes: rules.session?.idleMinutes ?? null,
    maxSessions: rules.session?.maxSessions ?? null,
  });
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [changed] = useChanged([
    name,
    description,
    assignees,
    parts,
    password,
    required,
    addresses,
    session,
  ]);
  const unsaved = useUnsavedChanges(changed);
  const title = t(
    isDefault
      ? "security.policies.default"
      : policy
        ? "security.policies.edit"
        : "security.policies.new",
  );
  const entries = addresses
    .split("\n")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const strength = custom ? "custom" : presetOf(password as PasswordRules);

  function check(): string[] {
    const found: string[] = [];
    const whole = (label: string, value: number | null, min: number, max: number) => {
      // An entry that is not a number in range arrives as NaN.
      if (value === null || !(value >= min && value <= max))
        found.push(t("security.policies.numberWrong", { name: label, min, max }));
    };
    const limits = POLICY_LIMITS;
    if (parts.password) {
      const { min, max, required: most, age, history } = limits.password;
      whole(t("security.policies.minLength"), password.minLength, min, max);
      whole(t("security.policies.digits"), password.digits, 0, most);
      whole(t("security.policies.specials"), password.specials, 0, most);
      whole(t("security.policies.maxAge"), password.maxAgeDays, 0, age);
      whole(t("security.policies.history"), password.history, 0, history);
    }
    if (parts.addresses)
      for (const entry of entries)
        if (!isAddressEntry(entry)) found.push(t("security.policies.addressWrong", { entry }));
    if (parts.session) {
      const { days, idleMin, idleMax, count } = limits.session;
      const optional = (label: string, value: number | null, min: number, max: number) =>
        value === null || whole(label, value, min, max);
      optional(t("security.policies.maxDays"), session.maxDays, 1, days);
      optional(t("security.policies.idle"), session.idleMinutes, idleMin, idleMax);
      optional(t("security.policies.maxSessions"), session.maxSessions, 1, count);
    }
    return found;
  }

  async function save() {
    const found = check();
    setProblems(found);
    if (found.length) return;
    const next: PolicyRules = {
      ...(parts.password ? { password: password as PasswordRules } : {}),
      ...(parts.secondFactor ? { secondFactor: { required } } : {}),
      ...(parts.addresses ? { addresses: entries } : {}),
      ...(parts.session
        ? {
            session: Object.fromEntries(
              Object.entries(session).filter(([, value]) => value !== null),
            ),
          }
        : {}),
    };
    setBusy(true);
    const result = await (isDefault
      ? saveDefaultPolicyAction(orgSlug, next)
      : savePolicyAction(orgSlug, policy?.id ?? null, {
          name,
          description,
          assignees: [...assignees],
          rules: next,
        })
    ).catch((): ActionState => ({ status: "error", message: t("common.error") }));
    setBusy(false);
    if (result.status === "error") {
      const sentences = Object.values(result.fieldErrors ?? {}).flat();
      return setProblems(sentences.length ? [...new Set(sentences)] : [result.message]);
    }
    await unsaved.settle();
    onClose(true);
  }

  const part = (id: PolicyPart, children: ReactNode) => (
    <fieldset className="space-y-3 border-t border-border pt-4">
      <legend className="text-md font-semibold text-text">
        {t(`security.policies.part.${id}`)}
      </legend>
      <Switch
        label={t("security.policies.set")}
        aria-label={`${t(`security.policies.part.${id}`)}: ${t("security.policies.set")}`}
        isSelected={parts[id]}
        onChange={(on) => setParts({ ...parts, [id]: on })}
      />
      {parts[id] ? (
        children
      ) : (
        <p className="text-sm text-text-muted">{t("security.policies.notSet")}</p>
      )}
    </fieldset>
  );
  const note = (text: string) => <p className="text-sm text-text-muted">{text}</p>;
  const free = choices[kind].filter(
    ({ id }) => !assignees.some((one) => one.kind === kind && one.id === id),
  );

  return (
    <section
      aria-label={title}
      className="max-w-4xl space-y-6 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      <h2 className="text-xl font-semibold text-text">{title}</h2>
      {isDefault ? (
        note(t("security.policies.defaultFor"))
      ) : (
        <>
          <Labeled label={`${t("security.policies.name")} *`}>
            <input
              className={controlClass}
              value={name}
              maxLength={100}
              onChange={(event) => setName(event.target.value)}
            />
          </Labeled>
          <Labeled label={t("security.policies.description")}>
            <textarea
              className={controlClass}
              value={description}
              maxLength={500}
              rows={2}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Labeled>
          <fieldset className="space-y-2">
            <legend className="text-sm text-text-muted">{t("security.policies.for")}</legend>
            {assignees.length === 0 && note(t("security.policies.nobody"))}
            <ul className="space-y-1">
              {assignees.map((one) => {
                const label = assigneeName(one, choices, t);
                return (
                  <li key={`${one.kind}:${one.id}`} className="flex items-center gap-2 text-sm">
                    {label}
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("security.policies.remove", { name: label })}
                      onPress={() => setAssignees(assignees.filter((other) => other !== one))}
                    >
                      <X className="size-3" aria-hidden="true" />
                    </Button>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Choice
                label={t("security.policies.assigneeKind")}
                value={kind}
                options={ASSIGNEE_KINDS.map((id) => ({
                  id,
                  label: t(`security.policies.kind.${id}`),
                }))}
                onChange={setKind}
              />
              <Choice
                label={t("security.policies.add")}
                value=""
                options={[
                  { id: "", label: t("security.policies.assignee") },
                  ...free.map(({ id, name: label }) => ({ id, label })),
                ]}
                onChange={(id) => id && setAssignees([...assignees, { kind, id }])}
              />
            </div>
          </fieldset>
        </>
      )}

      {part(
        "password",
        <>
          <Choice
            label={t("security.policies.strength")}
            value={strength}
            options={(
              [...Object.keys(PASSWORD_PRESETS), "custom"] as (PasswordPreset | "custom")[]
            ).map((id) => ({ id, label: t(`security.policies.presets.${id}`) }))}
            onChange={(id) => {
              setCustom(id === "custom");
              if (id !== "custom") setPassword({ ...password, ...PASSWORD_PRESETS[id] });
            }}
          />
          <fieldset disabled={!custom} className="flex flex-wrap items-end gap-4">
            <WholeNumber
              label={t("security.policies.minLength")}
              value={password.minLength}
              min={POLICY_LIMITS.password.min}
              onChange={(minLength) => setPassword({ ...password, minLength })}
            />
            <WholeNumber
              label={t("security.policies.digits")}
              value={password.digits}
              min={0}
              onChange={(digits) => setPassword({ ...password, digits })}
            />
            <WholeNumber
              label={t("security.policies.specials")}
              value={password.specials}
              min={0}
              onChange={(specials) => setPassword({ ...password, specials })}
            />
            <label className="flex items-center gap-2 text-sm text-text">
              <input
                type="checkbox"
                checked={password.mixedCase}
                onChange={(event) => setPassword({ ...password, mixedCase: event.target.checked })}
              />
              {t("security.policies.mixedCase")}
            </label>
          </fieldset>
          <div className="flex flex-wrap gap-4">
            <WholeNumber
              label={t("security.policies.maxAge")}
              value={password.maxAgeDays}
              min={0}
              onChange={(maxAgeDays) => setPassword({ ...password, maxAgeDays })}
            />
            <WholeNumber
              label={t("security.policies.history")}
              value={password.history}
              min={0}
              onChange={(history) => setPassword({ ...password, history })}
            />
          </div>
          {note(t("security.policies.passwordNote"))}
        </>,
      )}

      {part(
        "secondFactor",
        <>
          <Choice
            label={t("security.policies.part.secondFactor")}
            value={required ? "on" : "off"}
            options={[
              { id: "on", label: t("security.policies.required") },
              { id: "off", label: t("security.policies.requiredOff") },
            ]}
            onChange={(id) => setRequired(id === "on")}
          />
          {required && note(t("security.policies.secondFactorNote"))}
          {note(t("security.policies.otherWays"))}
        </>,
      )}

      {part(
        "addresses",
        <>
          <Labeled label={t("security.policies.addressList")}>
            <textarea
              className={`${controlClass} font-mono`}
              value={addresses}
              rows={5}
              onChange={(event) => setAddresses(event.target.value)}
            />
          </Labeled>
          {note(t("security.policies.addressHint"))}
          {address ? (
            <p className="flex items-center gap-3 text-sm text-text">
              {t("security.policies.yourAddress", { address })}
              <Button
                variant="secondary"
                size="sm"
                isDisabled={entries.includes(address)}
                onPress={() => setAddresses([...entries, address].join("\n"))}
              >
                {t("security.policies.addYours")}
              </Button>
            </p>
          ) : (
            <Alert variant="warning">{t("security.policies.addressUnknown")}</Alert>
          )}
          {entries.length > 0 && (
            <Alert variant="warning">{t("security.policies.addressWarning")}</Alert>
          )}
        </>,
      )}

      {part(
        "session",
        <>
          <div className="flex flex-wrap gap-4">
            <WholeNumber
              label={t("security.policies.maxDays")}
              value={session.maxDays}
              min={1}
              onChange={(maxDays) => setSession({ ...session, maxDays })}
            />
            <WholeNumber
              label={t("security.policies.idle")}
              value={session.idleMinutes}
              min={POLICY_LIMITS.session.idleMin}
              onChange={(idleMinutes) => setSession({ ...session, idleMinutes })}
            />
            <WholeNumber
              label={t("security.policies.maxSessions")}
              value={session.maxSessions}
              min={1}
              onChange={(maxSessions) => setSession({ ...session, maxSessions })}
            />
          </div>
          {note(t("security.policies.sessionNote"))}
        </>,
      )}

      {problems.length > 0 && (
        <div role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
          <ul>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex gap-2">
        <Button isDisabled={busy || (!isDefault && !name.trim())} onPress={() => void save()}>
          {t("common.actions.save")}
        </Button>
        <Button variant="secondary" isDisabled={busy} onPress={() => onClose(false)}>
          {t("common.actions.cancel")}
        </Button>
      </div>
      {unsaved.dialog}
    </section>
  );
}
