"use client";

import { formatDate, formatDateTime, formatNumber, formatPercent } from "@crm/core/format";
import type { AbTestView, AbVariantView } from "@crm/core/webforms/ab-model";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Spinner } from "@/components/ui/spinner";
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
import { messageOr } from "@/lib/api/client/message-or";
import { useFormat } from "@/lib/format-context";
import { AbTestEditor } from "./ab-test-editor";
import { AbPreview, AbProblem, AbStatusBadge, endingText, versionName } from "./ab-test-parts";
import { deleteAbTest, fetchAbTest, publishAbVariant, runAbAction } from "./ab-tests-api";

/** Numbers move while a test runs; a hidden tab does not ask. */
const REFRESH_MS = 30_000;

export function AbTestScreen({ orgSlug, testId }: { orgSlug: string; testId: string }) {
  const t = useUiTranslations();
  const router = useRouter();
  const [test, setTest] = useState<AbTestView>();
  const [error, setError] = useState<string>();
  const load = useCallback(async () => {
    try {
      setTest(await fetchAbTest(orgSlug, testId));
      setError(undefined);
    } catch (cause) {
      setError(messageOr(cause, t("modules.webforms.abTests.loadFailed")));
    }
  }, [orgSlug, testId, t]);
  useEffect(() => {
    void load();
  }, [load]);
  // A draft is edited here; nothing comes in from outside while somebody types.
  const live = test && test.status !== "draft" && test.status !== "launched" && !test.decidedAt;
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [live, load]);

  const list = `/crm/${orgSlug}/settings/webforms?tab=ab-tests`;
  const remove = async () => {
    await deleteAbTest(orgSlug, testId);
    router.push(list);
  };
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-6">
      <div>
        <Link href={list} className="flex w-fit items-center gap-1 text-sm">
          <Icons.arrowLeft className="size-4" aria-hidden />
          {t("modules.webforms.abTests.back")}
        </Link>
      </div>
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {!test ? (
        error ? null : (
          <Spinner className="size-6" />
        )
      ) : test.status === "draft" ? (
        <AbTestEditor
          key={test.id}
          orgSlug={orgSlug}
          test={test}
          onChange={setTest}
          onDelete={remove}
        />
      ) : (
        <AbTestResults orgSlug={orgSlug} test={test} onChange={setTest} onDelete={remove} />
      )}
    </div>
  );
}

type Asked = "pause" | "stop" | "delete" | { publish: AbVariantView };

function AbTestResults({
  orgSlug,
  test,
  onChange,
  onDelete,
}: {
  orgSlug: string;
  test: AbTestView;
  onChange: (test: AbTestView) => void;
  onDelete: () => Promise<void>;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const adapter = useMetadataDisplayAdapter();
  const [asked, setAsked] = useState<Asked>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<AbVariantView>();

  const act = async (work: () => Promise<AbTestView | undefined>) => {
    setBusy(true);
    setError(undefined);
    try {
      const next = await work();
      setAsked(undefined);
      if (next) onChange(next);
    } catch (cause) {
      setError(messageOr(cause, t("modules.webforms.abTests.actionFailed")));
    } finally {
      setBusy(false);
    }
  };
  const run = (action: "stop" | "pause" | "resume") => () =>
    act(() => runAbAction(orgSlug, test.id, action));

  const { variants } = test;
  const visitors = variants.reduce((sum, variant) => sum + variant.visitors, 0);
  const best = test.decidedAt ? test.winnerId : test.leaderId;
  const running = test.status === "running" || test.status === "paused";
  const percent = (value: number | null) => (value === null ? "—" : formatPercent(value, format));
  const fields = [
    ...new Map(
      variants
        .flatMap((variant) => variant.fields)
        .filter((field) => !field.hidden)
        .map((field) => [field.fieldApiName, field] as const),
    ).values(),
  ];
  const publishing = typeof asked === "object" ? asked.publish : undefined;
  const question = typeof asked === "object" ? ("publish" as const) : asked;

  const details: [string, string][] = [
    [t("modules.webforms.abTests.form"), test.formName],
    [t("modules.webforms.abTests.sample"), formatPercent(test.samplePercent / 100, format)],
    [t("modules.webforms.abTests.end"), endingText(t, test, format)],
    [
      t(
        test.startedAt
          ? "modules.webforms.abTests.started"
          : "modules.webforms.abTests.startsPlanned",
      ),
      test.startedAt
        ? formatDateTime(test.startedAt, format)
        : formatDate(test.startAt ?? test.startOn, format),
    ],
    [t("modules.webforms.abTests.startedBy"), test.startedBy ?? "—"],
    ...(test.endedAt
      ? ([
          [t("modules.webforms.abTests.ended"), formatDateTime(test.endedAt, format)],
          ...(test.endReason
            ? [
                [
                  t("modules.webforms.abTests.reason"),
                  t(`modules.webforms.abTests.reasons.${test.endReason}`),
                ],
              ]
            : []),
        ] as [string, string][])
      : test.endAt
        ? ([[t("modules.webforms.abTests.latestEnd"), formatDateTime(test.endAt, format)]] as [
            string,
            string,
          ][])
        : []),
    [
      t("modules.webforms.abTests.launching"),
      !test.autoLaunch
        ? t("modules.webforms.abTests.byHand")
        : test.minConversion === null
          ? t("modules.webforms.abTests.automatic")
          : t("modules.webforms.abTests.automaticFrom", {
              rate: formatPercent(test.minConversion / 100, format),
            }),
    ],
  ];

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold text-text">{test.name}</h1>
        <AbStatusBadge status={test.status} />
        <div className="ml-auto flex gap-2">
          {test.status === "running" ? (
            <Button variant="secondary" onPress={() => setAsked("pause")}>
              {t("modules.webforms.abTests.pause")}
            </Button>
          ) : null}
          {test.status === "paused" ? (
            <Button variant="primary" onPress={run("resume")} isDisabled={busy || !test.formActive}>
              {t("modules.webforms.abTests.resume")}
            </Button>
          ) : null}
          {running ? (
            <Button variant="danger" onPress={() => setAsked("stop")}>
              {t("modules.webforms.abTests.stop")}
            </Button>
          ) : null}
          {test.status === "scheduled" ? (
            <Button variant="secondary" onPress={run("stop")} isDisabled={busy}>
              {t("modules.webforms.abTests.backToDraft")}
            </Button>
          ) : null}
          {running ? null : (
            <Button variant="ghost" onPress={() => setAsked("delete")}>
              {t("common.actions.delete")}
            </Button>
          )}
        </div>
      </div>
      {error && !asked ? <Alert variant="danger">{error}</Alert> : null}
      <AbProblem test={test} />
      {test.status === "paused" ? (
        <Alert variant="warning">
          {t(
            test.pausedByForm
              ? "modules.webforms.abTests.pausedByForm"
              : "modules.webforms.abTests.pausedText",
          )}
        </Alert>
      ) : null}
      {test.status === "scheduled" ? (
        <Alert>
          {t("modules.webforms.abTests.scheduledText", {
            date: formatDate(test.startAt, format),
          })}
        </Alert>
      ) : null}
      {test.status === "completed" ? (
        <Alert>
          {t(
            !test.decidedAt
              ? "modules.webforms.abTests.counting"
              : test.winnerId
                ? "modules.webforms.abTests.chooseLaunch"
                : "modules.webforms.abTests.noWinner",
          )}
        </Alert>
      ) : null}
      {test.status === "launched" ? (
        <Alert variant="success">
          {t("modules.webforms.abTests.launchedText", {
            name: versionName(
              t,
              variants.find((variant) => variant.id === test.launchedId) ?? {
                position: 0,
                name: "",
              },
            ),
            date: formatDateTime(test.launchedAt, format),
          })}
        </Alert>
      ) : null}

      <Table>
        <TableHeader>
          <tr>
            <TableHead>{t("modules.webforms.abTests.version")}</TableHead>
            <TableHead>{t("modules.webforms.abTests.share")}</TableHead>
            <TableHead>{t("modules.webforms.abTests.visitors")}</TableHead>
            <TableHead>{t("modules.webforms.abTests.submissions")}</TableHead>
            <TableHead>{t("modules.webforms.abTests.conversion")}</TableHead>
            <TableHead>{t("modules.webforms.abTests.improvement")}</TableHead>
            <TableHead>{t("modules.webforms.abTests.abandon")}</TableHead>
            <TableHead>{t("modules.webforms.abTests.complete")}</TableHead>
            <TableHead>{t("modules.webforms.list.table.actions")}</TableHead>
          </tr>
        </TableHeader>
        <TableBody>
          {variants.map((variant) => (
            <TableRow key={variant.id}>
              <TableCell>
                <span className="flex items-center gap-2 font-semibold">
                  {versionName(t, variant)}
                  {variant.id === best ? (
                    <Badge variant="success">
                      {t(
                        test.decidedAt
                          ? "modules.webforms.abTests.winner"
                          : "modules.webforms.abTests.leading",
                      )}
                    </Badge>
                  ) : null}
                </span>
              </TableCell>
              <TableCell>{formatPercent(variant.share / 100, format)}</TableCell>
              <TableCell>
                {formatNumber(variant.visitors, format)}
                {visitors ? ` (${percent(variant.visitors / visitors)})` : ""}
              </TableCell>
              <TableCell>{formatNumber(variant.submissions, format)}</TableCell>
              <TableCell>{percent(variant.rates.conversion)}</TableCell>
              <TableCell>{percent(variant.rates.improvement)}</TableCell>
              <TableCell>{percent(variant.rates.abandon)}</TableCell>
              <TableCell>{percent(variant.rates.complete)}</TableCell>
              <TableCell>
                <span className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t("modules.webforms.abTests.previewOf", {
                      name: versionName(t, variant),
                    })}
                    onPress={() => setShown(variant)}
                  >
                    {t("modules.webforms.abTests.preview")}
                  </Button>
                  {test.status === "completed" && test.decidedAt ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={t("modules.webforms.abTests.publishOf", {
                        name: versionName(t, variant),
                      })}
                      onPress={() => setAsked({ publish: variant })}
                    >
                      {t("modules.webforms.abTests.publish")}
                    </Button>
                  ) : null}
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <h2 className="text-md font-semibold text-text">
        {t("modules.webforms.abTests.fieldRates")}
      </h2>
      <p className="text-sm text-text-muted">{t("modules.webforms.abTests.fieldRatesText")}</p>
      <Table>
        <TableHeader>
          <tr>
            <TableHead>{t("modules.webforms.abTests.field")}</TableHead>
            {variants.map((variant) => (
              <TableHead key={variant.id}>{versionName(t, variant)}</TableHead>
            ))}
          </tr>
        </TableHeader>
        <TableBody>
          {fields.map((field) => (
            <TableRow key={field.fieldApiName}>
              <TableCell>
                {adapter.getFieldLabel(test.formModule, {
                  apiName: field.fieldApiName,
                  label: field.label,
                })}
              </TableCell>
              {variants.map((variant) => (
                <TableCell key={variant.id}>
                  {variant.submissions &&
                  variant.fields.some((one) => one.fieldApiName === field.fieldApiName)
                    ? percent((variant.filled[field.fieldApiName] ?? 0) / variant.submissions)
                    : "—"}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <h2 className="text-md font-semibold text-text">{t("modules.webforms.abTests.details")}</h2>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
        {details.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-text-muted">{label}</dt>
            <dd className="text-text">{value}</dd>
          </div>
        ))}
      </dl>

      {question ? (
        <ConfirmDialog
          isOpen
          onOpenChange={(open) => !open && setAsked(undefined)}
          tone={question === "pause" || question === "publish" ? "default" : "danger"}
          title={t(`modules.webforms.abTests.ask.${question}.title`)}
          message={t(`modules.webforms.abTests.ask.${question}.text`, {
            name: publishing ? versionName(t, publishing) : test.name,
          })}
          confirmLabel={t(`modules.webforms.abTests.ask.${question}.confirm`)}
          cancelLabel={t("common.actions.cancel")}
          errorMessage={error}
          busy={busy}
          onConfirm={() =>
            publishing
              ? act(() => publishAbVariant(orgSlug, test.id, publishing.id))
              : asked === "delete"
                ? act(async () => {
                    await onDelete();
                    return undefined;
                  })
                : run(asked as "pause" | "stop")()
          }
        />
      ) : null}
      {shown ? (
        <AbPreview
          orgSlug={orgSlug}
          testId={test.id}
          name={versionName(t, shown)}
          design={shown}
          onClose={() => setShown(undefined)}
        />
      ) : null}
    </>
  );
}
