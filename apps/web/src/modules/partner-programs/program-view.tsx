"use client";

import { formatDate, formatDateTime } from "@crm/core/format";
import type { MembershipEvent, PartnerStanding, ProgramView } from "@crm/core/partners";
import {
  PARTNER_LIMITS,
  type Requirement,
  type Span,
  type TierOutcome,
} from "@crm/core/partners/model";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { TextArea } from "@/components/ui/text-area";
import { TextField } from "@/components/ui/text-field";
import { useUiTranslations } from "@/i18n/client-provider";
import { moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { Choice } from "@/modules/automation-rules/controls";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER } from "@/modules/functions/shared";
import {
  addPartners,
  decideTier,
  findFreeCompanies,
  removePartner,
  setPartnerStatus,
  setProgramStatus,
} from "./actions";
import { ProgramEditor, type ProgramForm, useTargetText } from "./program-editor";
import { StatusBadge } from "./program-list";
import { FormDialog, Problem } from "./shared";

interface Question {
  title: string;
  text: string;
  confirm: string;
  work: () => Promise<Result<unknown>>;
}

/** One program: its partners and how they stand, what it asks for, and what was decided. */
export function ProgramScreen({
  orgSlug,
  view,
  form,
  children,
  extraTab,
}: {
  orgSlug: string;
  view: ProgramView;
  form: ProgramForm;
  children?: ReactNode;
  extraTab?: string;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const { program, partners } = view;
  const [adding, setAdding] = useState(false);
  const [deciding, setDeciding] = useState<PartnerStanding | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result<unknown> | null>(null);
  const run = async (work: () => Promise<Result<unknown>>) => {
    setPending(true);
    const answer = await work().catch(() => NO_ANSWER);
    setPending(false);
    setQuestion(null);
    setResult(answer);
    router.refresh();
  };
  const tierName = (id: string) => program.tiers.find((tier) => tier.id === id)?.name ?? "";
  const tiered = program.kind === "tiered";
  const tabs = ["partners", "program", ...(extraTab ? ["portal"] : []), "history"] as const;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h3 className="text-lg font-semibold text-text">{program.name}</h3>
          <StatusBadge status={program.status} />
        </div>
        <div className="flex items-center gap-4">
          <Link href={`/crm/${orgSlug}/settings/partner-programs`}>
            {t("partners.program.back")}
          </Link>
          <Button
            variant="secondary"
            isPending={pending && !question}
            onPress={() =>
              program.status === "active"
                ? setQuestion({
                    title: t("partners.program.deactivateTitle", { name: program.name }),
                    text: t("partners.program.deactivateText"),
                    confirm: t("partners.program.deactivate"),
                    work: () => setProgramStatus(orgSlug, program.id, "inactive"),
                  })
                : void run(() => setProgramStatus(orgSlug, program.id, "active"))
            }
          >
            {t(
              program.status === "active"
                ? "partners.program.deactivate"
                : "partners.program.activate",
            )}
          </Button>
        </div>
      </div>
      <Problem result={result} />
      <Tabs>
        <TabList aria-label={program.name}>
          {tabs.map((id) => (
            <Tab key={id} id={id}>
              {id === "portal"
                ? extraTab
                : t(`partners.program.tabs.${id as "partners" | "program" | "history"}`)}
            </Tab>
          ))}
        </TabList>
        <TabPanel id="partners" className="space-y-4">
          <Button onPress={() => setAdding(true)}>{t("partners.program.partner.add")}</Button>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("partners.program.partner.company")}</TableHead>
                <TableHead>
                  {t(tiered ? "partners.program.partner.tier" : "partners.program.status")}
                </TableHead>
                <TableHead>{t("partners.program.requirement.title")}</TableHead>
                {tiered && <TableHead>{t("partners.program.partner.advice")}</TableHead>}
                <TableHead>
                  <span className="sr-only">{t("partners.program.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody
              columnCount={tiered ? 5 : 4}
              emptyMessage={t("partners.program.partner.none")}
            >
              {partners.map((partner) => (
                <TableRow key={partner.companyId}>
                  <TableCell>
                    <Link href={moduleRecordPath(orgSlug, "Partner_Companies", partner.companyId)}>
                      {partner.name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {tiered && <p className="font-semibold">{tierName(partner.tierId)}</p>}
                    <StatusBadge status={partner.status} />
                    <Since day={partner.tierSince} />
                  </TableCell>
                  <TableCell>
                    <Standing partner={partner} view={view} form={form} />
                  </TableCell>
                  {tiered && (
                    <TableCell>
                      {partner.advice.kind === "keep"
                        ? t("partners.program.partner.keep")
                        : t(`partners.program.partner.${partner.advice.kind}`, {
                            tier: tierName(partner.advice.tierId),
                          })}
                    </TableCell>
                  )}
                  <TableCell>
                    <div className="flex justify-end gap-2">
                      {tiered && (
                        <Button
                          variant="secondary"
                          size="compact"
                          aria-label={t("partners.program.partner.decideFor", {
                            name: partner.name,
                          })}
                          onPress={() => setDeciding(partner)}
                        >
                          {t("partners.program.partner.decide")}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="compact"
                        aria-label={`${t(
                          partner.status === "active"
                            ? "partners.program.partner.deactivate"
                            : "partners.program.partner.activate",
                        )}: ${partner.name}`}
                        onPress={() =>
                          void run(() =>
                            setPartnerStatus(
                              orgSlug,
                              program.id,
                              partner.companyId,
                              partner.status === "active" ? "inactive" : "active",
                            ),
                          )
                        }
                      >
                        {t(
                          partner.status === "active"
                            ? "partners.program.partner.deactivate"
                            : "partners.program.partner.activate",
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="compact"
                        aria-label={`${t("partners.program.partner.remove")}: ${partner.name}`}
                        onPress={() =>
                          setQuestion({
                            title: t("partners.program.partner.removeTitle", {
                              name: partner.name,
                            }),
                            text: t("partners.program.partner.removeText"),
                            confirm: t("partners.program.partner.remove"),
                            work: () => removePartner(orgSlug, program.id, partner.companyId),
                          })
                        }
                      >
                        {t("partners.program.partner.remove")}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TabPanel>
        <TabPanel id="program">
          <ProgramEditor
            orgSlug={orgSlug}
            program={program}
            form={form}
            currency={view.currency}
            broken={view.broken}
          />
        </TabPanel>
        {extraTab && <TabPanel id="portal">{children}</TabPanel>}
        <TabPanel id="history">
          <History events={view.events} tiered={tiered} />
        </TabPanel>
      </Tabs>
      {adding && (
        <AddPartners
          orgSlug={orgSlug}
          view={view}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            router.refresh();
          }}
        />
      )}
      {deciding && (
        <Decision
          orgSlug={orgSlug}
          view={view}
          partner={deciding}
          onClose={() => setDeciding(null)}
          onSaved={() => {
            setDeciding(null);
            router.refresh();
          }}
        />
      )}
      {question && (
        <ConfirmDialog
          isOpen
          tone="danger"
          title={question.title}
          message={question.text}
          confirmLabel={question.confirm}
          cancelLabel={t("common.actions.cancel")}
          busy={pending}
          onOpenChange={(open) => {
            if (!open) setQuestion(null);
          }}
          onConfirm={() => run(question.work)}
        />
      )}
    </div>
  );
}

function Since({ day }: { day: string }) {
  const t = useUiTranslations();
  const format = useFormat();
  return (
    <p className="text-sm text-text-muted">
      {t("partners.program.partner.since", { day: formatDate(day, format) })}
    </p>
  );
}

/** The numbers of one partner in the period that is picked, tier by tier. */
function Standing({
  partner,
  view,
  form,
}: {
  partner: PartnerStanding;
  view: ProgramView;
  form: ProgramForm;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const { number, target } = useTargetText(form.modules, view.currency);
  const [chosen, setChosen] = useState("0");
  const { program } = view;
  const periods: (Span & { tiers: TierOutcome[] })[] = [partner.current, ...partner.past];
  const period = periods[Number(chosen)] ?? partner.current;
  const requirements = new Map<string, Requirement>(
    program.tiers.flatMap((tier) => tier.requirements.map((one) => [one.id, one] as const)),
  );
  if (!requirements.size)
    return (
      <p className="text-sm text-text-muted">{t("partners.program.partner.noRequirements")}</p>
    );
  const range = ({ from, to }: Span) =>
    t("partners.program.partner.currentHelp", {
      from: formatDate(from, format),
      to: formatDate(to, format),
    });
  return (
    <div className="space-y-2">
      <Choice
        hideLabel
        label={`${t("partners.program.partner.period")}: ${partner.name}`}
        value={chosen}
        options={periods.map((one, index) => ({
          id: String(index),
          label: index ? range(one) : `${t("partners.program.partner.current")} (${range(one)})`,
        }))}
        onChange={setChosen}
      />
      {period.tiers.map((outcome, index) => {
        const tier = program.tiers[index];
        if (!tier?.requirements.length) return null;
        return (
          <div key={outcome.tierId}>
            {program.kind === "tiered" && (
              <p className="font-semibold">
                {tier.name}: {t(`partners.program.partner.${outcome.met ? "met" : "notMet"}`)}
              </p>
            )}
            <ul className="text-sm">
              {outcome.requirements.map(({ requirementId, value, met }) => {
                const one = requirements.get(requirementId);
                if (!one) return null;
                return (
                  <li key={requirementId}>
                    {one.name}:{" "}
                    <span className={met ? "text-success" : "text-danger"}>
                      {value === null ? t("partners.program.partner.noValue") : number(one, value)}
                    </span>{" "}
                    <span className="text-text-muted">
                      ({target(one)}, {t(`partners.program.partner.${met ? "met" : "notMet"}`)})
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function AddPartners({
  orgSlug,
  view: { program },
  onClose,
  onSaved,
}: {
  orgSlug: string;
  view: ProgramView;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useUiTranslations();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ id: string; name: string }[] | null>(null);
  const [chosen, setChosen] = useState<ReadonlyMap<string, string>>(new Map());
  const [tier, setTier] = useState(program.tiers[0]?.id ?? "");
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(async () => {
      const answer = await findFreeCompanies(orgSlug, query).catch(() => NO_ANSWER);
      if (live) setFound(answer.ok ? answer.value : []);
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [orgSlug, query]);
  // What was ticked stays in sight when the search moves on.
  const rows = [
    ...[...chosen].map(([id, name]) => ({ id, name })),
    ...(found ?? []).filter((one) => !chosen.has(one.id)),
  ];
  return (
    <FormDialog
      title={t("partners.program.partner.add")}
      confirm={t("partners.program.partner.add")}
      ready={chosen.size > 0}
      onSave={() => addPartners(orgSlug, program.id, tier, [...chosen.keys()])}
      onClose={onClose}
      onSaved={onSaved}
    >
      {program.kind === "tiered" && (
        <div className="w-fit">
          <Choice
            label={t("partners.program.partner.startTier")}
            value={tier}
            options={program.tiers.map((one) => ({ id: one.id, label: one.name }))}
            onChange={setTier}
          />
        </div>
      )}
      <TextField label={t("partners.program.partner.search")} value={query} onChange={setQuery} />
      <div className="max-h-72 space-y-2 overflow-y-auto">
        {rows.map((one) => (
          <Checkbox
            key={one.id}
            label={one.name}
            isSelected={chosen.has(one.id)}
            onChange={(on) => {
              const next = new Map(chosen);
              if (on) next.set(one.id, one.name);
              else next.delete(one.id);
              setChosen(next);
            }}
          />
        ))}
        {found && !rows.length && (
          <p className="text-sm text-text-muted">{t("partners.program.partner.nothing")}</p>
        )}
      </div>
      {found?.length === PARTNER_LIMITS.companies && (
        <p className="text-sm text-text-muted">
          {t("partners.program.partner.more", { count: PARTNER_LIMITS.companies })}
        </p>
      )}
    </FormDialog>
  );
}

function Decision({
  orgSlug,
  view: { program },
  partner,
  onClose,
  onSaved,
}: {
  orgSlug: string;
  view: ProgramView;
  partner: PartnerStanding;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useUiTranslations();
  const [to, setTo] = useState(
    partner.advice.kind === "keep" ? partner.tierId : partner.advice.tierId,
  );
  const [note, setNote] = useState("");
  const place = (id: string) => program.tiers.findIndex((tier) => tier.id === id);
  const step = place(to) - place(partner.tierId);
  return (
    <FormDialog
      title={t("partners.program.decision.title", { name: partner.name })}
      confirm={t(`partners.program.decision.${step > 0 ? "raise" : step < 0 ? "lower" : "keep"}`)}
      onSave={() =>
        decideTier(orgSlug, program.id, partner.companyId, { from: partner.tierId, to, note })
      }
      onClose={onClose}
      onSaved={onSaved}
    >
      <p className="text-sm text-text-muted">{t("partners.program.decision.help")}</p>
      <div className="w-fit">
        <Choice
          label={t("partners.program.decision.tier")}
          value={to}
          options={program.tiers.map((tier) => ({ id: tier.id, label: tier.name }))}
          onChange={setTo}
        />
      </div>
      <TextArea
        label={t("partners.program.decision.note")}
        maxLength={PARTNER_LIMITS.note}
        value={note}
        onChange={setNote}
      />
    </FormDialog>
  );
}

function History({ events, tiered }: { events: readonly MembershipEvent[]; tiered: boolean }) {
  const t = useUiTranslations();
  const format = useFormat();
  if (!events.length)
    return <p className="text-sm text-text-muted">{t("partners.program.event.none")}</p>;
  return (
    <ul className="space-y-3">
      {events.map((event) => (
        <li key={event.id} className="border-b border-border pb-3">
          <p className="text-text">
            {t(
              `partners.program.event.${event.kind === "added" && tiered && event.to ? "addedTier" : event.kind}`,
              {
                company: event.company || t("partners.program.event.unknown"),
                from: event.from,
                to: event.to,
              },
            )}
          </p>
          {event.note && <p className="text-sm text-text">{event.note}</p>}
          <p className="text-sm text-text-muted">
            {[event.actor, formatDateTime(event.at, format)].filter(Boolean).join(", ")}
          </p>
        </li>
      ))}
    </ul>
  );
}
