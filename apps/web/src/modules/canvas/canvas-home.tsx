"use client";

import {
  CANVAS_HOME_MODULE,
  type CanvasKind,
  type CanvasSummary,
  hasCanvasLayout,
} from "@crm/core/canvas/model";
import { formatDateTime } from "@crm/core/format";
import { useRouter } from "next/navigation";
import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { Menu, MenuGroup, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { TopAlignedModal } from "@/components/ui/top-aligned-modal";
import { accessName } from "@/i18n/access-names";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useFormat } from "@/lib/format-context";
import { Choice, controlClass } from "@/modules/automation-rules/controls";
import {
  copyCanvas,
  deleteCanvas,
  loadCanvas,
  renameCanvas,
  restoreCanvasVersion,
  setCanvasEnabled,
  unsyncCanvasTemplate,
} from "./actions";
import { AssignDialog, type ProfileName } from "./assign-dialog";
import { CreateDialog, type ModuleLayout } from "./create-dialog";
import { download, fromFile, toFile } from "./file";
import { OpenHomeSharing } from "./home-sharing";
import { HOME_TABS, type HomeTab } from "./home-tabs";
import { holdImport } from "./import-store";
import { designName, newDesignPath } from "./names";
import { UnsyncDialog } from "./template-mapping";
import type { CanvasResult, People } from "./types";
import { VersionsDialog } from "./versions-dialog";

export interface RuleRow {
  designId: string;
  ruleId: string;
  /** Null when the person may not see what the rule asks. */
  name: string | null;
  active: boolean;
  /** Labels of the fields in its condition. */
  fields: readonly string[];
}
export function CanvasHome({
  orgSlug,
  designs,
  rules,
  layouts,
  profiles,
  people,
  tab: firstTab,
  showRules = false,
  managesModules = true,
  managesHome = true,
}: {
  orgSlug: string;
  designs: readonly CanvasSummary[];
  rules: readonly RuleRow[];
  layouts: readonly ModuleLayout[];
  profiles: readonly ProfileName[];
  people: People;
  tab: HomeTab;
  /** The rules of all designs, opened from the link on the tabs. */
  showRules?: boolean;
  managesModules?: boolean;
  managesHome?: boolean;
}) {
  const t = useUiTranslations();
  const base = `/crm/${orgSlug}/settings/canvas`;
  const tabs = HOME_TABS.filter((id) => (id === "home" ? managesHome : managesModules));
  return (
    <section
      aria-label={t("canvas.title")}
      className="min-h-screen space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs"
    >
      {showRules ? (
        <>
          <Link href={`${base}?tab=list`}>{t("canvas.rules.back")}</Link>
          <h2 className="text-xl font-semibold text-text">{t("canvas.rules.manage")}</h2>
          <Rules orgSlug={orgSlug} rules={rules} designs={designs} />
        </>
      ) : (
        <Tabs defaultSelectedKey={tabs.includes(firstTab) ? firstTab : tabs[0]}>
          <TabList aria-label={t("canvas.title")}>
            {tabs.map((id) => (
              <Tab key={id} id={id}>
                {t(`canvas.tabs.${id}`)}
              </Tab>
            ))}
          </TabList>
          {tabs.map((id) => (
            <TabPanel key={id} id={id}>
              <div className="space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <h2 className="text-xl font-semibold text-text">{t(`canvas.headings.${id}`)}</h2>
                  {id === "list" || id === "form" || id === "print" ? (
                    <Link href={`${base}?rules=1`}>{t("canvas.rules.manage")}</Link>
                  ) : null}
                </div>
                <Designs
                  orgSlug={orgSlug}
                  kind={id}
                  designs={designs.filter((item) => item.kind === id)}
                  layouts={layouts}
                  profiles={profiles}
                  people={people}
                />
              </div>
            </TabPanel>
          ))}
        </Tabs>
      )}
    </section>
  );
}

type Asked = {
  kind: "delete" | "copy" | "rename" | "versions" | "share" | "unsync" | "disableView";
  design: CanvasSummary;
};

function Designs({
  orgSlug,
  kind,
  designs,
  layouts,
  profiles,
  people,
}: {
  orgSlug: string;
  kind: CanvasKind;
  designs: readonly CanvasSummary[];
  layouts: readonly ModuleLayout[];
  profiles: readonly ProfileName[];
  people: People;
}) {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const format = useFormat();
  const router = useRouter();
  const file = useRef<HTMLInputElement>(null);
  const [module, setModule] = useState("");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const home = kind === "home";
  const template = kind === "templates";
  const hasProfiles = kind === "form" || kind === "detail";
  const hasLayoutColumn = hasProfiles || kind === "list";
  const [asked, setAsked] = useState<Asked | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const base = `/crm/${orgSlug}/settings/canvas`;

  const run = async (work: () => Promise<CanvasResult<unknown>>): Promise<string | null> => {
    setBusy(true);
    setProblem(null);
    const result = await work().catch(() => null);
    setBusy(false);
    router.refresh();
    if (result?.ok) return null;
    return (result && (result.fields?.name?.[0] ?? result.message)) || t("common.error");
  };
  const quick = (work: () => Promise<CanvasResult<unknown>>) => void run(work).then(setProblem);
  const wanted = search.trim().toLocaleLowerCase("tr");
  const shown = designs.filter(
    (item) =>
      (!module || item.module === module) &&
      (!wanted || designName(t, item).toLocaleLowerCase("tr").includes(wanted)),
  );
  const modules = [...new Set(designs.map((item) => item.module))];
  const profileNames = new Map(
    profiles.map((profile) => [profile.id, accessName(profile.name, t)]),
  );

  const importFile = async (chosen: File) => {
    const read = fromFile(await chosen.text());
    if (!read || read.kind !== kind) {
      setProblem(t(read ? "canvas.import.otherKind" : "canvas.import.notOne"));
      return;
    }
    const layoutId = layouts.find((item) => item.module === read.module)?.layoutId;
    if (!home && !layoutId) {
      setProblem(t("canvas.import.noModule"));
      return;
    }
    const place = {
      kind,
      module: read.module,
      layoutId: hasCanvasLayout(kind) ? (layoutId ?? null) : null,
      listStyle: read.listStyle,
    };
    holdImport({ place, name: read.name, definition: read.definition });
    router.push(newDesignPath(orgSlug, place));
  };
  const exportDesign = async (item: CanvasSummary) => {
    setProblem(null);
    const result = await loadCanvas(orgSlug, item.id).catch(() => null);
    if (!result?.ok) {
      setProblem(result?.message ?? t("common.error"));
      return;
    }
    const name = designName(t, item);
    download(toFile(result.value, name, result.value.definition), name);
  };

  const create = () =>
    home
      ? router.push(
          newDesignPath(orgSlug, {
            kind,
            module: CANVAS_HOME_MODULE,
            layoutId: null,
            listStyle: null,
          }),
        )
      : setCreating(true);
  return (
    <div className="space-y-4">
      {kind === "detail" ? (
        <fieldset className="flex gap-2" aria-label={t("canvas.list.device")}>
          <Button size="sm" variant="secondary" aria-pressed>
            {t("canvas.list.web")}
          </Button>
          <Button size="sm" variant="ghost" isDisabled>
            {t("canvas.list.mobile")}
          </Button>
          <span className="self-center text-sm text-text-muted">{t("canvas.later.mobile")}</span>
        </fieldset>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label={t("canvas.list.search")}
          placeholder={t("canvas.list.search")}
          className={`${controlClass} w-56`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {!home && (
          <Choice
            hideLabel
            label={t("canvas.list.module")}
            value={module}
            options={[
              { id: "", label: t("canvas.list.allModules") },
              ...modules.map((id) => ({ id, label: display.getModulePlural(id) })),
            ]}
            onChange={setModule}
          />
        )}
        <div className="grow" />
        {kind === "detail" || kind === "form" ? (
          <Button
            variant="secondary"
            isDisabled={!designs.length}
            onPress={() => setAssigning(true)}
          >
            {t("canvas.assign.title")}
          </Button>
        ) : null}
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          className="hidden"
          aria-label={t("canvas.import.file")}
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            event.target.value = "";
            if (chosen) void importFile(chosen);
          }}
        />
        <Button variant="secondary" onPress={() => file.current?.click()}>
          {t("canvas.import.title")}
        </Button>
        <Button onPress={create}>{t(`canvas.new.${kind}`)}</Button>
      </div>
      {problem ? (
        <p role="alert" className="text-md text-danger">
          {problem}
        </p>
      ) : null}
      {designs.length ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("canvas.list.name")}</TableHead>
              {!home && (
                <TableHead>
                  {t(template ? "canvas.template.sample" : "canvas.list.module")}
                </TableHead>
              )}
              {hasLayoutColumn ? (
                <TableHead>
                  {t(hasCanvasLayout(kind) ? "canvas.list.layout" : "canvas.create.type")}
                </TableHead>
              ) : null}
              {hasProfiles ? <TableHead>{t("canvas.list.profiles")}</TableHead> : null}
              <TableHead>{t("canvas.list.createdBy")}</TableHead>
              <TableHead>{t("canvas.list.modified")}</TableHead>
              <TableHead>{t("canvas.list.enabled")}</TableHead>
              <TableHead>
                <span className="sr-only">{t("canvas.list.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody
            columnCount={home ? 5 : hasProfiles ? 8 : hasLayoutColumn ? 7 : 6}
            emptyMessage={t("canvas.editor.nothingFound")}
          >
            {shown.map((item) => {
              const name = designName(t, item);
              const by = item.updatedBy ? people[item.updatedBy] : undefined;
              const target = item.templateId
                ? `${base}/${item.templateId}?mode=mapping&view=${item.id}`
                : `${base}/${item.id}`;
              return (
                <TableRow key={item.id}>
                  <TableCell>
                    {item.orphaned ? name : <Link href={target}>{name}</Link>}
                    {item.templateViews?.length ? (
                      <ul className="mt-1 space-y-1 pl-3">
                        {item.templateViews.map((view) => (
                          <li key={view.id}>
                            <Link href={`${target}?mode=mapping&view=${view.id}`}>
                              {display.getModulePlural(view.module)}
                            </Link>
                            {view.publishedName ? ` · ${view.publishedName}` : null}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <span className="block text-text-muted">
                      {item.orphaned
                        ? t("canvas.list.orphaned")
                        : t("canvas.list.counts", { parts: item.parts, rules: item.rules })}
                    </span>
                  </TableCell>
                  {!home && <TableCell>{display.getModulePlural(item.module)}</TableCell>}
                  {hasLayoutColumn ? (
                    <TableCell>
                      {item.listStyle
                        ? t(`canvas.styles.${item.listStyle}`)
                        : t("canvas.list.standardLayout")}
                    </TableCell>
                  ) : null}
                  {hasProfiles ? (
                    <TableCell>
                      {item.profileIds.map((id) => profileNames.get(id) ?? "").join(", ") || (
                        <span className="text-text-muted">{t("canvas.list.nobody")}</span>
                      )}
                    </TableCell>
                  ) : null}
                  <TableCell>
                    {item.createdBy ? (
                      <>
                        {people[item.createdBy]}
                        <span className="block text-text-muted">
                          {formatDateTime(item.createdAt, format)}
                        </span>
                      </>
                    ) : (
                      t("canvas.list.readyMade")
                    )}
                  </TableCell>
                  <TableCell>
                    {item.updatedBy ? (
                      <>
                        {by}
                        <span className="block text-text-muted">
                          {formatDateTime(item.updatedAt, format)}
                        </span>
                      </>
                    ) : (
                      t("canvas.list.readyMade")
                    )}
                  </TableCell>
                  <TableCell>
                    <Switch
                      hideLabel
                      label={t("canvas.list.enable", { name })}
                      isSelected={item.enabled}
                      isDisabled={busy || Boolean(item.templateId && !item.enabled)}
                      onChange={(enabled) =>
                        item.templateId
                          ? setAsked({ kind: "disableView", design: item })
                          : quick(() => setCanvasEnabled(orgSlug, item.id, enabled, item.revision))
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <MenuTrigger>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={t("canvas.list.actionsOf", { name })}
                      >
                        ⋯
                      </Button>
                      <Menu aria-label={t("canvas.list.actionsOf", { name })}>
                        <MenuGroup>
                          <MenuItem
                            id="edit"
                            isDisabled={item.orphaned}
                            onAction={() => router.push(target)}
                          >
                            {t("common.actions.edit")}
                          </MenuItem>
                          {item.templateId ? (
                            <MenuItem
                              id="unsync"
                              onAction={() => setAsked({ kind: "unsync", design: item })}
                            >
                              {t("canvas.template.unsync")}
                            </MenuItem>
                          ) : (
                            <>
                              {template && (
                                <MenuItem
                                  id="associate"
                                  isDisabled={item.orphaned}
                                  onAction={() => router.push(`${target}?mode=associate`)}
                                >
                                  {t("canvas.template.associate")}
                                </MenuItem>
                              )}
                              {home && (
                                <MenuItem
                                  id="share"
                                  onAction={() => setAsked({ kind: "share", design: item })}
                                >
                                  {t("homePages.shareTitle")}
                                </MenuItem>
                              )}
                              {(template || home) && (
                                <MenuItem
                                  id="preview"
                                  isDisabled={item.orphaned}
                                  onAction={() => router.push(`${target}?mode=preview`)}
                                >
                                  {t("canvas.editor.preview")}
                                </MenuItem>
                              )}
                              <MenuItem
                                id="rename"
                                onAction={() => setAsked({ kind: "rename", design: item })}
                              >
                                {t("canvas.list.rename")}
                              </MenuItem>
                              <MenuItem
                                id="copy"
                                onAction={() => setAsked({ kind: "copy", design: item })}
                              >
                                {t(template ? "canvas.template.clone" : "canvas.list.copy")}
                              </MenuItem>
                              <MenuItem
                                id="versions"
                                onAction={() => setAsked({ kind: "versions", design: item })}
                              >
                                {t("canvas.versions.title")}
                              </MenuItem>
                              <MenuItem id="export" onAction={() => void exportDesign(item)}>
                                {t("canvas.list.export")}
                              </MenuItem>
                              <MenuItem
                                id="delete"
                                onAction={() => setAsked({ kind: "delete", design: item })}
                              >
                                {t("common.actions.delete")}
                              </MenuItem>
                            </>
                          )}
                        </MenuGroup>
                      </Menu>
                    </MenuTrigger>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-6 py-12 text-center">
          <h3 className="text-lg font-semibold text-text">{t(`canvas.empty.${kind}.title`)}</h3>
          <p className="max-w-lg text-md text-text-muted">{t(`canvas.empty.${kind}.text`)}</p>
          <Button onPress={create}>{t(`canvas.new.${kind}`)}</Button>
        </div>
      )}
      {creating ? (
        <CreateDialog
          orgSlug={orgSlug}
          kind={kind}
          layouts={layouts}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {assigning && (kind === "detail" || kind === "form") ? (
        <AssignDialog
          kind={kind}
          orgSlug={orgSlug}
          layouts={layouts}
          designs={designs}
          profiles={profiles}
          first={module || undefined}
          onClose={() => setAssigning(false)}
        />
      ) : null}
      {asked?.kind === "delete" ? (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={t("canvas.remove.title", { name: designName(t, asked.design) })}
          message={t(
            template
              ? "canvas.template.delete"
              : asked.design.profileIds.length
                ? "canvas.remove.inUse"
                : "canvas.remove.message",
          )}
          details={
            template ? (
              <ul>
                {asked.design.templateViews
                  ?.filter((view) => view.publishedName)
                  .map((view) => (
                    <li key={view.id}>
                      {display.getModulePlural(view.module)} · {view.publishedName}
                    </li>
                  ))}
              </ul>
            ) : undefined
          }
          confirmLabel={t("common.actions.delete")}
          cancelLabel={t("common.actions.cancel")}
          busy={busy}
          onOpenChange={(open) => !open && setAsked(null)}
          onConfirm={async () => {
            setProblem(
              await run(() => deleteCanvas(orgSlug, asked.design.id, asked.design.revision)),
            );
            setAsked(null);
          }}
        />
      ) : null}
      {asked?.kind === "copy" || asked?.kind === "rename" ? (
        <NameDialog
          title={t(asked.kind === "copy" ? "canvas.list.copy" : "canvas.list.rename")}
          first={
            asked.kind === "copy"
              ? t("canvas.list.copyName", { name: designName(t, asked.design) })
              : designName(t, asked.design)
          }
          busy={busy}
          onClose={() => setAsked(null)}
          onSave={(name) =>
            run(() =>
              asked.kind === "copy"
                ? copyCanvas(orgSlug, asked.design.id, name)
                : renameCanvas(orgSlug, asked.design.id, asked.design.revision, name),
            )
          }
        />
      ) : null}
      {asked?.kind === "share" && (
        <OpenHomeSharing
          orgSlug={orgSlug}
          id={asked.design.id}
          onClose={() => setAsked(null)}
          onSaved={() => {
            setAsked(null);
            router.refresh();
          }}
        />
      )}
      {(asked?.kind === "unsync" || asked?.kind === "disableView") && asked.design.templateId && (
        <UnsyncDialog
          name={asked.design.name}
          onClose={() => setAsked(null)}
          onSave={async (name) => {
            const parent = await loadCanvas(orgSlug, asked.design.templateId ?? "");
            if (!parent.ok) return parent.message;
            return run(() =>
              unsyncCanvasTemplate(
                orgSlug,
                parent.value.id,
                parent.value.revision,
                asked.design.id,
                name,
                asked.kind === "disableView",
              ),
            );
          }}
        />
      )}
      {asked?.kind === "versions" ? (
        <VersionsDialog
          orgSlug={orgSlug}
          id={asked.design.id}
          people={people}
          current={asked.design.revision}
          restoreLabel={t("canvas.versions.restore")}
          onClose={() => setAsked(null)}
          onChoose={(_definition, old) => {
            const { id, revision } = asked.design;
            setAsked(null);
            quick(() => restoreCanvasVersion(orgSlug, id, revision, old));
          }}
        />
      ) : null}
    </div>
  );
}

function NameDialog({
  title,
  first,
  busy,
  onSave,
  onClose,
}: {
  title: string;
  first: string;
  busy: boolean;
  /** Answers what went wrong. */
  onSave: (name: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const t = useUiTranslations();
  const [name, setName] = useState(first.slice(0, 80));
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <TopAlignedModal
      isOpen
      onOpenChange={(open) => !open && onClose()}
      aria-labelledby="canvas-name-title"
      panelStyle={{ width: "min(440px, 94vw)" }}
    >
      <form
        className="space-y-4 p-6"
        onSubmit={async (event) => {
          event.preventDefault();
          const wrong = name.trim() ? await onSave(name.trim()) : t("canvas.editor.needsName");
          if (wrong) setProblem(wrong);
          else onClose();
        }}
      >
        <h2 id="canvas-name-title" className="text-xl font-semibold text-text">
          {title}
        </h2>
        <label className="flex flex-col gap-1 text-sm text-text-muted">
          {t("canvas.list.name")}
          <input
            className={controlClass}
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {problem ? (
          <p role="alert" className="text-md text-danger">
            {problem}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onPress={onClose}>
            {t("common.actions.cancel")}
          </Button>
          <Button type="submit" isDisabled={busy}>
            {t("common.actions.save")}
          </Button>
        </div>
      </form>
    </TopAlignedModal>
  );
}

function Rules({
  orgSlug,
  rules,
  designs,
}: {
  orgSlug: string;
  rules: readonly RuleRow[];
  designs: readonly CanvasSummary[];
}): ReactNode {
  const t = useUiTranslations();
  const display = useMetadataDisplayAdapter();
  const byId = new Map(designs.map((item) => [item.id, item]));
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-md text-text-muted">{t("canvas.rules.overview")}</p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("canvas.rules.name")}</TableHead>
            <TableHead>{t("canvas.rules.design")}</TableHead>
            <TableHead>{t("canvas.list.module")}</TableHead>
            <TableHead>{t("canvas.rules.fields")}</TableHead>
            <TableHead>{t("canvas.rules.status")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={5} emptyMessage={t("canvas.rules.none")}>
          {rules.map((rule) => {
            const design = byId.get(rule.designId);
            if (!design) return null;
            const path = `/crm/${orgSlug}/settings/canvas/${design.id}`;
            return (
              <TableRow key={`${rule.designId}-${rule.ruleId}`}>
                <TableCell>
                  {rule.name === null ? (
                    <span className="text-text-muted">{t("canvas.rules.sealed")}</span>
                  ) : (
                    <Link href={`${path}?rule=${rule.ruleId}`}>{rule.name}</Link>
                  )}
                </TableCell>
                <TableCell>
                  <Link href={path}>{designName(t, design)}</Link>
                </TableCell>
                <TableCell>{display.getModulePlural(design.module)}</TableCell>
                <TableCell>
                  {rule.fields.map((label) => display.getNamedLabel(label)).join(", ")}
                </TableCell>
                <TableCell>{t(rule.active ? "canvas.rules.on" : "canvas.rules.off")}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
