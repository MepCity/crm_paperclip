"use client";

import { formatDateTime } from "@crm/core/format";
import {
  FUNCTION_CATEGORIES,
  type FunctionCategory,
  type FunctionSummary,
} from "@crm/core/functions/model";
import { searchKey } from "@crm/core/text";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { SettingsListSearch } from "@/components/settings/list-search";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useFormat } from "@/lib/format-context";
import { Choice } from "@/modules/automation-rules/controls";
import { HeaderFilter, PageHead, RowMenu } from "@/modules/automation-rules/list-parts";
import type { Named } from "@/modules/automation-rules/types";
import { deleteFunction } from "./actions";
import { DetailsDialog } from "./details-dialog";
import type { Result } from "./result";
import { LANGUAGE, NO_ANSWER, PageTabs, panelClass, Refusal } from "./shared";

/** The engine that runs the code; a name, so it is never translated. */
const RUNTIME = "QuickJS";

interface Sort {
  by: "modified" | "name";
  descending: boolean;
}

/** A button whose panel keeps its choices until they are taken over. */
function Panel({
  label,
  title,
  done,
  onOpen,
  onDone,
  children,
}: {
  label: string;
  title: string;
  done: string;
  onOpen: () => void;
  onDone: () => void;
  children: ReactNode;
}) {
  const t = useUiTranslations();
  const [open, setOpen] = useState(false);
  return (
    <PopoverTrigger
      isOpen={open}
      onOpenChange={(next) => {
        if (next) onOpen();
        setOpen(next);
      }}
    >
      <Button variant="secondary">{label}</Button>
      <Popover title={title} placement="bottom end">
        <div className="flex min-w-60 flex-col gap-3">
          {children}
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onPress={() => setOpen(false)}>
              {t("functions.cancel")}
            </Button>
            <Button
              onPress={() => {
                onDone();
                setOpen(false);
              }}
            >
              {done}
            </Button>
          </div>
        </div>
      </Popover>
    </PopoverTrigger>
  );
}

function SortButton({ value, onChange }: { value: Sort; onChange: (sort: Sort) => void }) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState(value);
  return (
    <Panel
      label={t("functions.sort.button")}
      title={t("functions.sort.title")}
      done={t("functions.sort.done")}
      onOpen={() => setDraft(value)}
      onDone={() => onChange(draft)}
    >
      <Choice<Sort["by"]>
        hideLabel
        label={t("functions.sort.title")}
        value={draft.by}
        options={(["modified", "name"] as const).map((id) => ({
          id,
          label: t(`functions.sort.${id}`),
        }))}
        onChange={(by) => setDraft({ ...draft, by })}
      />
      <Choice<"up" | "down">
        hideLabel
        label={t("functions.sort.direction")}
        value={draft.descending ? "down" : "up"}
        options={(["up", "down"] as const).map((id) => ({ id, label: t(`functions.sort.${id}`) }))}
        onChange={(direction) => setDraft({ ...draft, descending: direction === "down" })}
      />
    </Panel>
  );
}

function FilterButton({
  value,
  onChange,
}: {
  value: FunctionCategory | "";
  onChange: (value: FunctionCategory | "") => void;
}) {
  const t = useUiTranslations();
  // Every function is written in the one language there is, so either choice shows them all.
  const [language, setLanguage] = useState<"all" | "js">("all");
  const [draft, setDraft] = useState(value);
  return (
    <Panel
      label={t("functions.filter.button")}
      title={t("functions.filter.title")}
      done={t("functions.filter.apply")}
      onOpen={() => setDraft(value)}
      onDone={() => onChange(draft)}
    >
      <Choice<"all" | "js">
        label={t("functions.language")}
        value={language}
        options={[
          { id: "all", label: t("functions.filter.allLanguages") },
          { id: "js", label: LANGUAGE },
        ]}
        onChange={setLanguage}
      />
      <Choice<FunctionCategory | "">
        label={t("functions.category")}
        value={draft}
        options={[
          { id: "", label: t("functions.allCategories") },
          ...FUNCTION_CATEGORIES.map((id) => ({ id, label: t(`functions.categories.${id}`) })),
        ]}
        onChange={setDraft}
      />
    </Panel>
  );
}

export function FunctionList({
  orgSlug,
  functions,
  users,
  userId,
}: {
  orgSlug: string;
  functions: readonly FunctionSummary[];
  users: readonly Named[];
  /** Whose functions "My Functions" lists. */
  userId: string;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<FunctionCategory | "">("");
  const [view, setView] = useState<"standalone" | "unlinked" | "linked" | "mine" | "">("");
  const [sort, setSort] = useState<Sort>({ by: "modified", descending: true });
  const [creating, setCreating] = useState(false);
  const [asked, setAsked] = useState<FunctionSummary | null>(null);
  const [result, setResult] = useState<Result<null> | null>(null);
  const base = `/crm/${orgSlug}/settings/functions`;
  const wanted = searchKey(query.trim());
  const shown = functions
    .filter(
      (item) =>
        (!category || item.category === category) &&
        (!view ||
          (view === "standalone"
            ? item.category === "standalone"
            : view === "mine"
              ? item.updatedBy === userId
              : item.used === (view === "linked"))) &&
        (!wanted ||
          [item.name, item.apiName, item.description].some((text) =>
            searchKey(text).includes(wanted),
          )),
    )
    .sort(
      (a, b) =>
        (sort.by === "name"
          ? a.name.localeCompare(b.name, format.locale)
          : a.updatedAt.localeCompare(b.updatedAt)) * (sort.descending ? -1 : 1),
    );
  return (
    <section aria-label={t("functions.title")} className={panelClass}>
      <PageTabs orgSlug={orgSlug} page="functions" current="list" />
      <PageHead title={t("functions.title")} intro={t("functions.intro")} />
      <Refusal result={result} />
      <div className="flex flex-wrap items-center gap-3">
        <SettingsListSearch
          label={t("functions.search")}
          placeholder={t("common.actions.search")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <HeaderFilter
          label={t("functions.views.label")}
          all={t("functions.views.all")}
          value={view}
          options={(["standalone", "unlinked", "linked", "mine"] as const).map((id) => ({
            id,
            label: t(`functions.views.${id}`),
          }))}
          onChange={setView}
        />
        <span className="text-md text-text-muted">
          {t("functions.totalCount", { count: functions.length })}
        </span>
        <div className="grow" />
        <SortButton value={sort} onChange={setSort} />
        <FilterButton value={category} onChange={setCategory} />
        <Button size="settings" onPress={() => setCreating(true)}>
          {t("functions.create")}
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("functions.name")}</TableHead>
            <TableHead>{t("functions.apiName")}</TableHead>
            <TableHead>{t("functions.category")}</TableHead>
            <TableHead>{t("functions.language")}</TableHead>
            <TableHead>{t("functions.runtime")}</TableHead>
            <TableHead>{t("functions.modifiedBy")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("functions.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          columnCount={7}
          emptyMessage={t(functions.length ? "functions.noMatch" : "functions.empty")}
        >
          {shown.map((item) => (
            <TableRow key={item.id}>
              <TableCell>
                <Link href={`${base}/${item.id}`}>{item.name}</Link>{" "}
                {item.used && <Badge>{t("functions.connected")}</Badge>}
                {item.description && (
                  <span className="block max-w-md truncate text-sm text-text-muted">
                    {item.description}
                  </span>
                )}
              </TableCell>
              <TableCell>
                <span className="font-mono">{item.apiName}</span>
              </TableCell>
              <TableCell>{t(`functions.categories.${item.category}`)}</TableCell>
              <TableCell>{LANGUAGE}</TableCell>
              <TableCell>{RUNTIME}</TableCell>
              <TableCell>
                {users.find(({ id }) => id === item.updatedBy)?.name ?? t("functions.unknown")}
                <span className="block text-sm text-text-muted">
                  {formatDateTime(item.updatedAt, format)}
                </span>
              </TableCell>
              <TableCell>
                <RowMenu
                  name={item.name}
                  actions={[
                    {
                      id: "delete",
                      label: t("functions.delete"),
                      onAction: () => setAsked(item),
                    },
                  ]}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {creating && (
        <DetailsDialog
          orgSlug={orgSlug}
          onClose={() => setCreating(false)}
          onSaved={({ id }) => router.push(`${base}/${id}`)}
        />
      )}
      <ConfirmDialog
        tone="danger"
        title={t("functions.deleteTitle")}
        message={t("functions.deleteText", { name: asked?.name ?? "" })}
        confirmLabel={t("functions.delete")}
        cancelLabel={t("functions.cancel")}
        isOpen={asked !== null}
        onOpenChange={(open) => {
          if (!open) setAsked(null);
        }}
        onConfirm={async () => {
          if (!asked) return;
          const outcome = await deleteFunction(orgSlug, asked.id).catch(() => NO_ANSWER);
          setResult(outcome);
          if (outcome.ok) router.refresh();
        }}
      />
    </section>
  );
}
