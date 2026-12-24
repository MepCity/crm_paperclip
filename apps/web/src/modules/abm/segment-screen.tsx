"use client";

import {
  ABM_LIMITS,
  type AbmInput,
  type AbmSegmentPage,
  TECHNIQUES,
  techniqueLabels,
} from "@crm/core/records/abm";
import type { AbmRights, MemberQuery } from "@crm/core/records/abm-service";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import { Pagination } from "@/components/ui/pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useUiTranslations } from "@/i18n/client-provider";
import { ApiProvider } from "@/lib/api/client/provider";
import { useValueText } from "@/lib/api/client/value-text";
import { moduleRecordPath } from "@/lib/crm-paths";
import { Choice, controlClass, Labeled } from "@/modules/automation-rules/controls";
import { Problems } from "@/modules/scoring-rules/problems";
import { type AbmResult, deleteAbmSegment } from "./actions";
import { AccountsTrend, DealTrend, Shares } from "./charts";
import { MemberActions } from "./member-actions";
import { FigureTiles, panel, SegmentLabels, useFigures } from "./parts";
import { SegmentDialog } from "./segment-dialog";

const TABS = ["home", "accounts", "distribution"] as const;
export type AbmTab = (typeof TABS)[number];

/** The address of the member list with this filter. */
function addressOf(path: string, { page, search, labels }: MemberQuery): string {
  const params = new URLSearchParams({ tab: "accounts" });
  if (search) params.set("search", search);
  for (const technique of TECHNIQUES) {
    const id = labels[technique];
    if (id) params.set(technique, id);
  }
  if (page > 1) params.set("page", String(page));
  return `${path}?${params}`;
}

function MemberFilter({
  settings,
  query,
  onApply,
}: {
  settings: AbmInput;
  query: MemberQuery;
  onApply(query: MemberQuery): void;
}) {
  const t = useUiTranslations();
  const [draft, setDraft] = useState(query);
  const apply = (next: MemberQuery) => {
    setDraft(next);
    onApply({ ...next, page: 1 });
  };
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        apply(draft);
      }}
    >
      <Labeled label={t("abm.search")}>
        <input
          type="search"
          className={controlClass}
          maxLength={100}
          value={draft.search}
          onChange={(event) => setDraft({ ...draft, search: event.target.value })}
        />
      </Labeled>
      {TECHNIQUES.filter((technique) => settings[technique]).map((technique) => (
        <Choice
          key={technique}
          label={t(`abm.technique.${technique}`)}
          value={draft.labels[technique] ?? ""}
          options={[
            { id: "", label: t("abm.anyLabel") },
            ...techniqueLabels(settings, technique).map(({ id, name }) => ({ id, label: name })),
          ]}
          onChange={(id) => setDraft({ ...draft, labels: { ...draft.labels, [technique]: id } })}
        />
      ))}
      <Button type="submit">{t("abm.apply")}</Button>
      <Button variant="secondary" onPress={() => apply({ page: 1, search: "", labels: {} })}>
        {t("abm.clear")}
      </Button>
    </form>
  );
}

function Members({
  orgSlug,
  path,
  page: { settings, members, found, memberIds },
  query,
  ownerNames,
}: {
  orgSlug: string;
  path: string;
  page: AbmSegmentPage;
  query: MemberQuery;
  ownerNames: Readonly<Record<string, string>>;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const { number, money, rate } = useFigures();
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const { module } = settings.mapping.accounts;
  // An account that left the filter, or the segment, is no longer selected.
  const ids = chosen.filter(
    (id) => memberIds.includes(id) || members.some((member) => member.id === id),
  );
  const used = TECHNIQUES.map((technique, index) => ({ technique, index })).filter(
    ({ technique }) => settings[technique],
  );
  const isWhole = members.length > 0 && members.every(({ id }) => ids.includes(id));
  const toggle = (some: readonly string[], isOn: boolean) =>
    setChosen([...ids.filter((id) => !some.includes(id)), ...(isOn ? some : [])]);
  return (
    <div className={panel}>
      <MemberFilter
        settings={settings}
        query={query}
        onApply={(next) => {
          setChosen([]);
          router.push(addressOf(path, next));
        }}
      />
      <div className="flex min-h-9 flex-wrap items-center gap-3 text-sm">
        <span>{t("abm.found", { count: number(found) })}</span>
        {ids.length > 0 && (
          <>
            <strong role="status">{t("abm.selected", { count: number(ids.length) })}</strong>
            {ids.length < memberIds.length && (
              <Button variant="ghost" size="sm" onPress={() => setChosen(memberIds)}>
                {t(found > memberIds.length ? "abm.selectFirst" : "abm.selectAll", {
                  count: number(memberIds.length),
                })}
              </Button>
            )}
            <Button variant="ghost" size="sm" onPress={() => setChosen([])}>
              {t("abm.clearSelection")}
            </Button>
            <MemberActions
              orgSlug={orgSlug}
              module={module}
              ids={ids}
              hasContacts={settings.mapping.contacts?.module === "Contacts"}
              onDone={() => {
                setChosen([]);
                router.refresh();
              }}
            />
          </>
        )}
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>
              <input
                type="checkbox"
                aria-label={t("abm.selectPage")}
                checked={isWhole}
                disabled={!members.length}
                onChange={(event) =>
                  toggle(
                    members.map(({ id }) => id),
                    event.target.checked,
                  )
                }
              />
            </TableHead>
            <TableHead>{t("abm.name")}</TableHead>
            <TableHead>{t("abm.owner")}</TableHead>
            {used.map(({ technique }) => (
              <TableHead key={technique}>{t(`abm.technique.${technique}`)}</TableHead>
            ))}
            {settings.engagement && <TableHead>{t("abm.score")}</TableHead>}
            <TableHead>{t("abm.revenue")}</TableHead>
            <TableHead>{t("abm.pipeline")}</TableHead>
            <TableHead>{t("abm.wonRate")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={10} emptyMessage={t("abm.noMembers")}>
          {members.map((member) => (
            <TableRow key={member.id}>
              <TableCell>
                <input
                  type="checkbox"
                  aria-label={t("abm.select", { name: member.name })}
                  checked={ids.includes(member.id)}
                  onChange={(event) => toggle([member.id], event.target.checked)}
                />
              </TableCell>
              <TableCell>
                <Link
                  className="text-primary-hover!"
                  href={moduleRecordPath(orgSlug, module, member.id)}
                >
                  {member.name}
                </Link>
              </TableCell>
              <TableCell>{member.owner ? (ownerNames[member.owner] ?? "") : ""}</TableCell>
              {used.map(({ technique, index }) => (
                <TableCell key={technique}>
                  {techniqueLabels(settings, technique).find(
                    ({ id }) => id === member.labels[index],
                  )?.name ?? "–"}
                </TableCell>
              ))}
              {settings.engagement && <TableCell>{member.points}</TableCell>}
              <TableCell>{money(member.figures.revenue)}</TableCell>
              <TableCell>{money(member.figures.pipeline)}</TableCell>
              <TableCell>{rate(member.figures)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Pagination
        page={query.page}
        pageCount={Math.ceil(found / ABM_LIMITS.page)}
        href={(next) => addressOf(path, { ...query, page: next })}
      />
    </div>
  );
}

function Distribution({ page: { settings, distribution } }: { page: AbmSegmentPage }) {
  const t = useUiTranslations();
  const { module, industry, location } = settings.mapping.accounts;
  const valueText = useValueText(module);
  const named = (field: string | null, shares: typeof distribution.industries) =>
    field && shares
      ? shares.map((share) => ({ ...share, name: valueText(field, share.id) }))
      : null;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {TECHNIQUES.map(
        (technique) =>
          settings[technique] && (
            <Shares
              key={technique}
              title={t(`abm.technique.${technique}`)}
              shares={distribution[technique]}
            />
          ),
      )}
      <Shares title={t("abm.industries")} shares={named(industry, distribution.industries)} />
      <Shares title={t("abm.locations")} shares={named(location, distribution.locations)} />
      <Shares title={t("abm.products")} shares={distribution.products} />
    </div>
  );
}

export function AbmSegmentScreen({
  orgSlug,
  page,
  query,
  tab: firstTab,
  rights,
  ownerNames,
}: {
  orgSlug: string;
  page: AbmSegmentPage;
  query: MemberQuery;
  tab: AbmTab;
  rights: AbmRights;
  ownerNames: Readonly<Record<string, string>>;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const { settings, segment, figures, trend } = page;
  const base = `/crm/${orgSlug}/abm`;
  const path = `${base}/segments/${segment.id}`;
  const [tab, setTab] = useState<AbmTab>(firstTab);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AbmResult | null>(null);

  async function remove() {
    setDeleting(false);
    setBusy(true);
    const outcome = await deleteAbmSegment(orgSlug, segment.id).catch(
      (): AbmResult => ({ status: "error", message: t("common.error") }),
    );
    setBusy(false);
    setResult(outcome);
    if (outcome.status !== "success") return;
    router.push(base);
    router.refresh();
  }
  return (
    <ApiProvider orgSlug={orgSlug}>
      <div className="space-y-4 p-4">
        <header className={panel}>
          <Link href={base}>{t("abm.back")}</Link>
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-64 flex-1 space-y-1">
              <h2 className="text-xl font-semibold text-text">{segment.name}</h2>
              {segment.description && <p className="text-text-muted">{segment.description}</p>}
              <SegmentLabels settings={settings} labels={segment.labels} />
            </div>
            {rights.edit && (
              <Button variant="secondary" isDisabled={busy} onPress={() => setEditing(true)}>
                {t("abm.edit")}
              </Button>
            )}
            {rights.delete && (
              <Button variant="secondary" isDisabled={busy} onPress={() => setDeleting(true)}>
                {t("abm.delete")}
              </Button>
            )}
          </div>
          <Problems state={result} />
        </header>
        <Tabs selectedKey={tab} onSelectionChange={(key) => setTab(key as AbmTab)}>
          <TabList aria-label={t("abm.tabs")}>
            {TABS.map((id) => (
              <Tab key={id} id={id}>
                {t(`abm.tab.${id}`)}
              </Tab>
            ))}
          </TabList>
          <TabPanel id="home">
            <div className="space-y-4">
              <FigureTiles figures={figures} />
              <p className="text-sm text-text-muted">{t("abm.ownTotals")}</p>
              <AccountsTrend days={trend.accounts} />
              <DealTrend months={trend.deals} />
            </div>
          </TabPanel>
          <TabPanel id="accounts">
            <Members
              orgSlug={orgSlug}
              path={path}
              page={page}
              query={query}
              ownerNames={ownerNames}
            />
          </TabPanel>
          <TabPanel id="distribution">
            <Distribution page={page} />
          </TabPanel>
        </Tabs>
        {editing && (
          <SegmentDialog
            orgSlug={orgSlug}
            settings={settings}
            segment={segment}
            onClose={() => setEditing(false)}
          />
        )}
        {deleting && (
          <ConfirmDialog
            isOpen
            tone="danger"
            title={t("abm.delete")}
            message={t("abm.deleteText", { name: segment.name })}
            confirmLabel={t("abm.delete")}
            cancelLabel={t("abm.cancel")}
            onOpenChange={(open) => !open && setDeleting(false)}
            onConfirm={() => void remove()}
          />
        )}
      </div>
    </ApiProvider>
  );
}
