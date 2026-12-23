"use client";

import {
  BASES,
  type Basis,
  CONSENT_METHODS,
  CONTACT_CHANNELS,
  type ConsentInput,
  REQUEST_TYPES,
  type RequestType,
} from "@crm/core/compliance/model";
import { formatDateTime, zonedDay } from "@crm/core/format";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";
import { DialogFrame, NO_ANSWER } from "@/modules/functions/shared";
import { changeBasis, createLink, writeConsent, writeRequest } from "./actions";
import { Problem } from "./problem";

interface Place {
  orgSlug: string;
  module: string;
  recordId: string;
}

/** A form in a dialog that closes once the server has stored it. */
function Form({
  title,
  submitLabel,
  children,
  onClose,
  onSaved,
  save,
}: {
  title: string;
  submitLabel?: string;
  children: ReactNode;
  onClose: () => void;
  onSaved: () => void;
  save: () => Promise<Result<unknown>>;
}) {
  const t = useUiTranslations();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  return (
    <DialogFrame title={title} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          const outcome = await save().catch(() => NO_ANSWER);
          setBusy(false);
          setResult(outcome);
          if (outcome.ok) onSaved();
        }}
      >
        {children}
        <Problem result={result} />
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isPending={busy}>
            {submitLabel ?? t("common.actions.save")}
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}

function Remark({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Labeled label={label}>
      <textarea
        className={controlClass}
        rows={3}
        maxLength={1000}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Labeled>
  );
}

export function BasisDialog({
  orgSlug,
  module,
  ids,
  current,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  module: string;
  ids: readonly string[];
  current?: { basis: Basis; note: string };
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useUiTranslations();
  const [basis, setBasis] = useState<Basis>(current?.basis ?? "not_applicable");
  const [note, setNote] = useState(current?.note ?? "");
  return (
    <Form
      title={t("compliance.basis.title")}
      onClose={onClose}
      onSaved={onSaved}
      save={() => changeBasis(orgSlug, module, [...ids], basis, note)}
    >
      {ids.length > 1 && (
        <p className="text-sm text-text">{t("compliance.basis.count", { count: ids.length })}</p>
      )}
      <fieldset className="space-y-3">
        <legend className="sr-only">{t("compliance.basis.title")}</legend>
        {BASES.map((id) => (
          <label key={id} className="flex items-start gap-2 text-md text-text">
            <input
              type="radio"
              name="basis"
              className="mt-1"
              checked={basis === id}
              onChange={() => setBasis(id)}
            />
            <span>
              {t(`compliance.bases.${id}`)}
              <span className="block text-sm text-text-muted">
                {t(`compliance.basisHelp.${id}`)}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <Remark label={t("compliance.basis.note")} value={note} onChange={setNote} />
    </Form>
  );
}

export function ConsentDialog({
  orgSlug,
  module,
  recordId,
  onClose,
  onSaved,
}: Place & { onClose: () => void; onSaved: () => void }) {
  const t = useUiTranslations();
  const { timeZone } = useFormat();
  const [today] = useState(() => zonedDay(new Date(), timeZone));
  const [input, setInput] = useState<ConsentInput>({
    status: "obtained",
    method: "paper",
    givenOn: today,
    note: "",
    channels: [],
  });
  const set = (change: Partial<ConsentInput>) => setInput({ ...input, ...change });
  return (
    <Form
      title={t("compliance.consent.title")}
      onClose={onClose}
      onSaved={onSaved}
      save={() => writeConsent(orgSlug, module, recordId, input)}
    >
      <p className="text-sm text-text-muted">{t("compliance.consent.help")}</p>
      <div className="flex flex-wrap gap-6">
        <Choice
          label={t("compliance.consent.answer")}
          value={input.status}
          options={(["obtained", "refused"] as const).map((id) => ({
            id,
            label: t(`compliance.states.${id}`),
          }))}
          onChange={(status) => set({ status })}
        />
        <Choice
          label={t("compliance.consent.method")}
          value={input.method}
          options={CONSENT_METHODS.map((id) => ({ id, label: t(`compliance.methods.${id}`) }))}
          onChange={(method) => set({ method })}
        />
        <Labeled label={t("compliance.consent.date")}>
          <input
            type="date"
            required
            max={today}
            className={controlClass}
            value={input.givenOn}
            onChange={(event) => set({ givenOn: event.target.value })}
          />
        </Labeled>
      </div>
      {input.status === "obtained" && (
        <fieldset className="space-y-2">
          <legend className="text-sm text-text-muted">{t("compliance.consent.channels")}</legend>
          {CONTACT_CHANNELS.map((channel) => (
            <Checkbox
              key={channel}
              label={t(`compliance.channels.${channel}`)}
              isSelected={input.channels.includes(channel)}
              onChange={(on) =>
                set({
                  channels: CONTACT_CHANNELS.filter((one) =>
                    one === channel ? on : input.channels.includes(one),
                  ),
                })
              }
            />
          ))}
        </fieldset>
      )}
      <Remark
        label={t("compliance.consent.note")}
        value={input.note}
        onChange={(note) => set({ note })}
      />
    </Form>
  );
}

export function RequestDialog({
  orgSlug,
  module,
  recordId,
  onClose,
  onSaved,
}: Place & { onClose: () => void; onSaved: () => void }) {
  const t = useUiTranslations();
  const [type, setType] = useState<RequestType>("access");
  const [note, setNote] = useState("");
  return (
    <Form
      title={t("compliance.requests.add")}
      onClose={onClose}
      onSaved={onSaved}
      save={() => writeRequest(orgSlug, module, recordId, type, note)}
    >
      <p className="text-sm text-text-muted">{t("compliance.requests.addHelp")}</p>
      <Choice
        label={t("compliance.requests.type")}
        value={type}
        options={REQUEST_TYPES.map((id) => ({ id, label: t(`compliance.types.${id}`) }))}
        onChange={setType}
      />
      <Remark label={t("compliance.requests.note")} value={note} onChange={setNote} />
    </Form>
  );
}

/** Makes the address for the person. No mail account can send it yet, so it is there to copy. */
export function LinkDialog({
  orgSlug,
  module,
  recordId,
  purpose,
  onClose,
}: Place & { purpose: "consent" | "request"; onClose: () => void }) {
  const t = useUiTranslations();
  const format = useFormat();
  const [language, setLanguage] = useState<"tr" | "en">(format.language === "en" ? "en" : "tr");
  const [types, setTypes] = useState<RequestType[]>([...REQUEST_TYPES]);
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const title = t(
    purpose === "consent" ? "compliance.link.consentTitle" : "compliance.link.requestTitle",
  );
  if (link)
    return (
      <DialogFrame title={title} onClose={onClose}>
        <p className="text-sm text-text">{t("compliance.link.noMail")}</p>
        <Labeled label={t("compliance.link.address")}>
          <input
            readOnly
            className={`${controlClass} w-full font-mono`}
            value={link.url}
            onFocus={(event) => event.target.select()}
          />
        </Labeled>
        <p className="text-sm text-text-muted">
          {t("compliance.link.once", { date: formatDateTime(link.expiresAt, format) })}
        </p>
        <div className="flex items-center justify-end gap-3">
          {copied && (
            <span role="status" className="text-sm text-success">
              {t("compliance.link.copied")}
            </span>
          )}
          <Button
            variant="secondary"
            onPress={() =>
              void navigator.clipboard
                .writeText(link.url)
                .then(() => setCopied(true))
                .catch(() => setCopied(false))
            }
          >
            {t("compliance.link.copy")}
          </Button>
          <Button onPress={onClose}>{t("common.actions.close")}</Button>
        </div>
      </DialogFrame>
    );
  return (
    <Form
      title={title}
      submitLabel={t("compliance.link.create")}
      onClose={onClose}
      onSaved={() => {}}
      save={async () => {
        const outcome = await createLink(orgSlug, module, recordId, { purpose, types, language });
        if (outcome.ok) setLink(outcome.value);
        return outcome;
      }}
    >
      <p className="text-sm text-text">{t("compliance.link.noMail")}</p>
      <p className="text-sm text-text-muted">{t("compliance.link.replaces")}</p>
      <Choice
        label={t("compliance.link.language")}
        value={language}
        options={(["tr", "en"] as const).map((id) => ({
          id,
          label: t(`compliance.form.languages.${id}`),
        }))}
        onChange={setLanguage}
      />
      {purpose === "request" && (
        <fieldset className="space-y-2">
          <legend className="text-sm text-text-muted">{t("compliance.link.types")}</legend>
          {REQUEST_TYPES.map((type) => (
            <Checkbox
              key={type}
              label={t(`compliance.types.${type}`)}
              isSelected={types.includes(type)}
              onChange={(on) =>
                setTypes(REQUEST_TYPES.filter((one) => (one === type ? on : types.includes(one))))
              }
            />
          ))}
        </fieldset>
      )}
    </Form>
  );
}
