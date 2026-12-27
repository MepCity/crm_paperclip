"use client";

import { type ClientScript, EVENT_NAMES, type ScriptPage } from "@crm/core/client-code/model";
import { formatDateTime } from "@crm/core/format";
import { searchKey } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IntroPage } from "@/components/ui/intro-page";
import { Link } from "@/components/ui/link";
import { SettingsIllustration } from "@/components/ui/settings-illustration";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { controlClass } from "@/modules/automation-rules/controls";
import { PageHead, RowMenu } from "@/modules/automation-rules/list-parts";
import type { Named } from "@/modules/automation-rules/types";
import type { Result } from "@/modules/functions/result";
import { Moment, NO_ANSWER, panelClass, Refusal } from "@/modules/functions/shared";
import { deleteScript, saveScript, setScriptActive } from "./actions";
import { ScriptDetails } from "./script-details";
import { CodeOff, CodeTabs, MasterSwitch } from "./settings-shared";

export function ScriptList({
  orgSlug,
  scripts,
  users,
  enabled,
  createFor,
}: {
  orgSlug: string;
  scripts: readonly Omit<ClientScript, "code">[];
  users: readonly Named[];
  enabled: boolean;
  /** The page that asked for a new script; opens the dialog at once. */
  createFor?: { module: string; page: ScriptPage };
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(createFor !== undefined);
  const [asked, setAsked] = useState<Pick<ClientScript, "id" | "name"> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const base = `/crm/${orgSlug}/settings/client-script`;
  const wanted = searchKey(query.trim());
  const shown = scripts.filter(
    ({ name, description }) =>
      !wanted || [name, description].some((text) => searchKey(text).includes(wanted)),
  );
  return (
    <section aria-label={t("clientCode.scripts.title")} className={panelClass}>
      <CodeTabs orgSlug={orgSlug} current="scripts" />
      {scripts.length > 0 && (
        <PageHead title={t("clientCode.scripts.title")} intro={t("clientCode.scripts.intro")} />
      )}
      <CodeOff enabled={enabled} />
      <Refusal result={result} />
      {scripts.length === 0 ? (
        <IntroPage
          layout="settings"
          heading={t("clientCode.scripts.title")}
          text={t("clientCode.scripts.intro")}
          illustration={<SettingsIllustration kind="scripts" />}
        >
          <span className="sr-only">{t("clientCode.scripts.empty")}</span>
          <Button onPress={() => setCreating(true)}>{t("clientCode.scripts.create")}</Button>
        </IntroPage>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="search"
              aria-label={t("clientCode.scripts.search")}
              placeholder={t("clientCode.scripts.search")}
              className={controlClass}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="grow" />
            <Button onPress={() => setCreating(true)}>{t("clientCode.scripts.create")}</Button>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("clientCode.scripts.name")}</TableHead>
                <TableHead>{t("clientCode.scripts.module")}</TableHead>
                <TableHead>{t("clientCode.scripts.page")}</TableHead>
                <TableHead>{t("clientCode.scripts.event")}</TableHead>
                <TableHead>{t("clientCode.scripts.lastFailure")}</TableHead>
                <TableHead>{t("functions.modifiedBy")}</TableHead>
                <TableHead>{t("clientCode.scripts.status")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("functions.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody columnCount={8} emptyMessage={t("clientCode.scripts.noMatch")}>
              {shown.map((script) => (
                <TableRow key={script.id}>
                  <TableCell>
                    <Link href={`${base}/${script.id}`}>{script.name}</Link>
                    {script.description && (
                      <span className="block max-w-md truncate text-sm text-text-muted">
                        {script.description}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {script.module ? display.getModulePlural(script.module) : "—"}
                  </TableCell>
                  <TableCell>{t(`clientCode.pages.${script.page}`)}</TableCell>
                  <TableCell>
                    {EVENT_NAMES[script.event]}
                    {script.field && (
                      <span className="block text-sm text-text-muted">{script.field}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {script.lastFailure ? (
                      <>
                        <Moment at={script.lastFailure.at} />
                        <span className="block max-w-xs break-words text-sm text-danger">
                          {t(`clientCode.failure.${script.lastFailure.reason}`)}{" "}
                          {script.lastFailure.message}
                        </span>
                      </>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>
                    {users.find(({ id }) => id === script.updatedBy)?.name ??
                      t("functions.unknown")}
                    <span className="block text-sm text-text-muted">
                      {formatDateTime(script.updatedAt, format)}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Switch
                      hideLabel
                      label={t("clientCode.activeOf", { name: script.name })}
                      isSelected={script.active}
                      isDisabled={busy !== null}
                      onChange={async (active) => {
                        setBusy(script.id);
                        const answer = await setScriptActive(orgSlug, script.id, active).catch(
                          () => NO_ANSWER,
                        );
                        setBusy(null);
                        setResult(answer);
                        if (answer.ok) router.refresh();
                      }}
                    />
                  </TableCell>
                  <TableCell>
                    <RowMenu
                      name={script.name}
                      actions={[
                        {
                          id: "delete",
                          label: t("functions.delete"),
                          onAction: () => setAsked(script),
                        },
                      ]}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
      <MasterSwitch orgSlug={orgSlug} enabled={enabled} />
      {creating && (
        <ScriptDetails
          orgSlug={orgSlug}
          start={createFor}
          onClose={() => setCreating(false)}
          onDone={async (input) => {
            const answer = await saveScript(orgSlug, input);
            if (answer.ok) router.push(`${base}/${answer.value.id}`);
            return answer;
          }}
        />
      )}
      <ConfirmDialog
        tone="danger"
        title={t("clientCode.scripts.deleteTitle")}
        message={t("clientCode.scripts.deleteText", { name: asked?.name ?? "" })}
        confirmLabel={t("functions.delete")}
        cancelLabel={t("functions.cancel")}
        isOpen={asked !== null}
        onOpenChange={(open) => {
          if (!open) setAsked(null);
        }}
        onConfirm={async () => {
          if (!asked) return;
          const answer = await deleteScript(orgSlug, asked.id).catch(() => NO_ANSWER);
          setResult(answer);
          if (answer.ok) router.refresh();
        }}
      />
    </section>
  );
}
