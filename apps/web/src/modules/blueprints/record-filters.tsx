"use client";

import type { BlueprintRow, RecordChoice } from "@crm/core/blueprints";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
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
import { ConditionEditor } from "@/modules/automation-rules/condition-editor";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { type ConditionDraft, conditionCriteria } from "@/modules/automation-rules/draft";
import { PageHead, Pills } from "@/modules/automation-rules/list-parts";
import type { EditorChoices } from "@/modules/automation-rules/types";
import { findBlueprintRecords, loadModuleChoices, moveBlueprintRecords } from "./actions";
import { Problem } from "./controls";
import type { BlueprintResult } from "./types";

type Mode = "include" | "exclude";
const ALL: ConditionDraft = { all: true, rows: [], pattern: "" };

/** Puts existing records into a blueprint in bulk, or takes them out of it. */
export function RecordFilters({
  orgSlug,
  blueprints,
}: {
  orgSlug: string;
  blueprints: readonly BlueprintRow[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [module, setModule] = useState("");
  const [blueprintId, setBlueprintId] = useState("");
  const [choices, setChoices] = useState<EditorChoices | null>(null);
  const [criteria, setCriteria] = useState(ALL);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<Mode>("include");
  const [found, setFound] = useState<{ records: RecordChoice[]; total: number } | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ mode: Mode; count: number } | null>(null);
  const [result, setResult] = useState<BlueprintResult<unknown> | null>(null);
  const usable = blueprints.filter(({ published }) => published);
  const blueprint = usable.find(({ id }) => id === blueprintId);

  async function call<T>(work: () => Promise<BlueprintResult<T>>): Promise<T | null> {
    setBusy(true);
    setResult(null);
    const answer = await work().catch(
      (): BlueprintResult<T> => ({ ok: false, message: t("common.error") }),
    );
    setBusy(false);
    setResult(answer);
    return answer.ok ? answer.value : null;
  }
  const reset = () => {
    setFound(null);
    setDone(null);
    setChosen(new Set());
  };
  async function chooseModule(next: string) {
    setModule(next);
    setBlueprintId("");
    setChoices(null);
    setCriteria(ALL);
    reset();
    if (next) setChoices(await call(() => loadModuleChoices(orgSlug, next)));
  }
  async function look() {
    reset();
    const answer = await call(() =>
      findBlueprintRecords(orgSlug, blueprintId, mode, conditionCriteria(criteria), search),
    );
    if (answer) setFound(answer);
  }
  async function apply() {
    const count = await call(() => moveBlueprintRecords(orgSlug, blueprintId, mode, [...chosen]));
    if (count === null) return;
    reset();
    setDone({ mode, count });
    router.refresh();
  }
  const all = found !== null && found.records.length > 0 && chosen.size === found.records.length;

  return (
    <div className="space-y-5">
      <Pills<Mode>
        label={t("blueprints.filters")}
        current={mode}
        pills={(["include", "exclude"] as const).map((id) => ({
          id,
          label: t(`blueprints.${id}`),
        }))}
        onChange={(next) => {
          setMode(next);
          setResult(null);
          reset();
        }}
      />
      <PageHead title={t(`blueprints.${mode}Title`)} />
      <p className="w-fit rounded-md border border-border bg-accent-yellow/10 p-3 text-sm">
        {t(`blueprints.${mode}Note`)}
      </p>
      <p className="text-md text-text">{t(`blueprints.${mode}Intro`)}</p>
      <Problem
        result={result}
        where={(path) => (path === "criteria" ? t("blueprints.criteria") : "")}
      />
      {done && (
        <p role="status" className="text-md text-text">
          {t(done.mode === "include" ? "blueprints.included" : "blueprints.excluded", {
            count: done.count,
          })}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-4">
        <Choice
          label={t("blueprints.module")}
          value={module}
          options={[
            { id: "", label: t("automation.chooseModule") },
            ...[...new Set(usable.map((item) => item.module))].map((id) => ({
              id,
              label: display.getModulePlural(id),
            })),
          ]}
          onChange={(next) => void chooseModule(next)}
        />
        <Choice
          label={t("blueprints.layout")}
          value="standard"
          options={[{ id: "standard", label: t("blueprints.standardLayout") }]}
          onChange={() => {}}
        />
        <Choice
          label={t("blueprints.blueprint")}
          value={blueprintId}
          options={[
            { id: "", label: t("blueprints.chooseBlueprint") },
            ...usable
              .filter((item) => item.module === module)
              .map(({ id, name }) => ({ id, label: name })),
          ]}
          onChange={(next) => {
            setBlueprintId(next);
            reset();
          }}
        />
        <Labeled label={t("blueprints.searchRecords")}>
          <input
            type="search"
            className={controlClass}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </Labeled>
      </div>
      {choices && (
        <ConditionEditor
          choices={choices}
          draft={criteria}
          count={1}
          first
          onChange={(next) => {
            setCriteria(next);
            reset();
          }}
        />
      )}
      <div className="flex flex-wrap gap-3">
        <Button
          variant="secondary"
          isDisabled={busy || !blueprint || (mode === "include" && !blueprint.enabled)}
          onPress={look}
        >
          {t("blueprints.findRecords")}
        </Button>
      </div>
      {mode === "include" && blueprint && !blueprint.enabled && (
        <p className="text-sm text-text-muted">{t("blueprints.includeOff")}</p>
      )}
      {found && (
        <div className="space-y-3">
          <p className="text-md text-text">
            {t(mode === "include" ? "blueprints.canEnter" : "blueprints.isInside", {
              count: found.total,
            })}{" "}
            {found.total > found.records.length &&
              t("blueprints.firstRecords", { count: found.records.length })}
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <input
                    type="checkbox"
                    aria-label={t("blueprints.selectAll")}
                    checked={all}
                    onChange={() =>
                      setChosen(all ? new Set() : new Set(found.records.map(({ id }) => id)))
                    }
                  />
                </TableHead>
                <TableHead>{t("blueprints.record")}</TableHead>
                <TableHead>{t("blueprints.state")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody columnCount={3} emptyMessage={t("blueprints.noRecords")}>
              {found.records.map(({ id, name, stateLabel }) => (
                <TableRow key={id}>
                  <TableCell>
                    <input
                      type="checkbox"
                      aria-label={t("blueprints.selectRecord", { name })}
                      checked={chosen.has(id)}
                      onChange={() => {
                        const next = new Set(chosen);
                        if (!next.delete(id)) next.add(id);
                        setChosen(next);
                      }}
                    />
                  </TableCell>
                  <TableCell>{name}</TableCell>
                  <TableCell>{stateLabel}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Button isDisabled={busy || chosen.size === 0} onPress={apply}>
            {t(mode === "include" ? "blueprints.includeChosen" : "blueprints.excludeChosen", {
              count: chosen.size,
            })}
          </Button>
        </div>
      )}
    </div>
  );
}
