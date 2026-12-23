"use client";

import { formatDate } from "@crm/core/format";
import type { AccountSecurity } from "@crm/core/security";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { AuthForm } from "@/components/auth/auth-form";
import { currentPasswordError, newPasswordError } from "@/components/auth/validation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EntryField } from "@/components/ui/entry-field";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { type AuthResult, changePassword, passwordRuleText } from "@/lib/auth-client";
import { useFormat } from "@/lib/format-context";
import {
  beginSecondFactor,
  finishSecondFactor,
  newRecoveryCodes,
  type SecondFactorAnswer,
  turnOffSecondFactor,
} from "./api";
import { QrPicture } from "./qr-picture";

const asResult = (answer: SecondFactorAnswer, failed: string): AuthResult =>
  answer.status === "success"
    ? { ok: true }
    : { ok: false, message: answer.message || failed, fieldErrors: answer.fieldErrors };

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="auth-form">
      <h3 className="text-md font-semibold">{title}</h3>
      {children}
    </section>
  );
}

export function AccountSecurityScreen({
  security,
  next,
}: {
  security: AccountSecurity;
  next: string;
}) {
  const t = useUiTranslations();
  const { mustChangePassword, secondFactor, secondFactorRequired } = security;
  return (
    <div className="flex flex-col gap-6">
      {mustChangePassword && <Alert variant="warning">{t("security.account.askPassword")}</Alert>}
      {secondFactorRequired && !secondFactor && (
        <Alert variant="warning">{t("security.account.askSecondFactor")}</Alert>
      )}
      <PasswordPart security={security} />
      <SecondFactorPart security={security} />
      {!mustChangePassword && (secondFactor || !secondFactorRequired) && (
        <p className="auth-text">
          <Link href={next} className="auth-link">
            {t("security.account.back")}
          </Link>
        </p>
      )}
    </div>
  );
}

function PasswordPart({ security }: { security: AccountSecurity }) {
  const t = useUiTranslations();
  const router = useRouter();
  // A new key empties the boxes once the password was changed.
  const [turn, setTurn] = useState(0);
  return (
    <Part title={t("security.account.password")}>
      {turn > 0 && <p role="status">{t("security.account.saved")}</p>}
      <AuthForm
        key={turn}
        label={t("security.account.password")}
        submitLabel={t("security.account.save")}
        validators={{ currentPassword: currentPasswordError, password: newPasswordError }}
        onSend={(data) =>
          changePassword(
            {
              currentPassword: String(data.get("currentPassword") ?? ""),
              newPassword: String(data.get("password") ?? ""),
            },
            t,
          )
        }
        onDone={() => {
          setTurn(turn + 1);
          router.refresh();
        }}
      >
        {(field) => (
          <>
            <EntryField
              {...field("currentPassword")}
              label={t("security.account.current")}
              type="password"
              autoComplete="current-password"
            />
            <EntryField
              {...field("password")}
              label={t("security.account.next")}
              type="password"
              autoComplete="new-password"
              description={
                security.passwordDemands.map((demand) => passwordRuleText(demand, t)).join(" · ") ||
                t("app.auth.passwordHint")
              }
            />
          </>
        )}
      </AuthForm>
    </Part>
  );
}

type Step =
  | { name: "rest" }
  | { name: "password" }
  | { name: "scan"; secret: string; uri: string }
  | { name: "renew" }
  | { name: "off" }
  | { name: "codes"; codes: string[] };

function SecondFactorPart({ security }: { security: AccountSecurity }) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const [step, setStep] = useState<Step>({ name: "rest" });
  const { secondFactor, secondFactorRequired } = security;
  const rest = () => setStep({ name: "rest" });
  const cancel = (
    <Button variant="ghost" onPress={rest}>
      {t("common.actions.cancel")}
    </Button>
  );
  const title = t("security.account.secondFactor");

  if (step.name === "codes")
    return (
      <Part title={title}>
        <h4 className="font-semibold">{t("security.account.codesTitle")}</h4>
        <p className="auth-text">{t("security.account.codesText")}</p>
        <ul className="grid gap-1 font-mono" data-testid="recovery-codes">
          {step.codes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <Button
          onPress={() => {
            rest();
            router.refresh();
          }}
        >
          {t("security.account.codesDone")}
        </Button>
      </Part>
    );
  if (step.name === "password")
    return (
      <Part title={title}>
        <AuthForm
          key="password"
          label={title}
          submitLabel={t("security.account.setUp")}
          validators={{ password: currentPasswordError }}
          focusOnRefusal="password"
          onSend={async (data) => {
            const answer = await beginSecondFactor(String(data.get("password") ?? ""));
            if (answer.status === "success")
              setStep({ name: "scan", secret: answer.secret, uri: answer.uri });
            return asResult(answer, t("security.account.failed"));
          }}
          onDone={() => undefined}
        >
          {(field) => (
            <>
              <p className="auth-text">{t("security.account.start")}</p>
              <EntryField
                {...field("password")}
                label={t("app.auth.password")}
                type="password"
                autoComplete="current-password"
              />
            </>
          )}
        </AuthForm>
        {cancel}
      </Part>
    );
  if (step.name === "scan")
    return (
      <Part title={title}>
        <p className="auth-text">{t("security.account.scan")}</p>
        <QrPicture text={step.uri} label={t("security.account.qr")} />
        <p className="auth-text">
          {t("security.account.key")}:{" "}
          <code data-testid="second-factor-key" className="break-all">
            {step.secret.replace(/(.{4})(?=.)/g, "$1 ")}
          </code>
        </p>
        <p className="auth-text">
          <a href={step.uri} className="auth-link">
            {t("security.account.openApp")}
          </a>
        </p>
        <AuthForm
          key="scan"
          label={title}
          submitLabel={t("security.account.turnOn")}
          validators={{
            code: (value, translate) => (value.trim() ? null : translate("security.signIn.enter")),
          }}
          focusOnRefusal="code"
          onSend={async (data) => {
            const answer = await finishSecondFactor(String(data.get("code") ?? ""));
            if (answer.status === "success") setStep({ name: "codes", codes: answer.codes });
            return asResult(answer, t("security.account.failed"));
          }}
          onDone={() => undefined}
        >
          {(field) => (
            <EntryField
              {...field("code")}
              label={t("security.account.code")}
              autoComplete="one-time-code"
            />
          )}
        </AuthForm>
        {cancel}
      </Part>
    );
  if (step.name === "renew" || step.name === "off") {
    const renewing = step.name === "renew";
    return (
      <Part title={title}>
        <p className="auth-text">
          {t(renewing ? "security.account.newCodesText" : "security.account.turnOffText")}
        </p>
        <AuthForm
          key={step.name}
          label={t(renewing ? "security.account.newCodes" : "security.account.turnOff")}
          submitLabel={t(renewing ? "security.account.make" : "security.account.turnOff")}
          validators={{
            password: currentPasswordError,
            code: (value, translate) => (value.trim() ? null : translate("security.signIn.enter")),
          }}
          focusOnRefusal="code"
          onSend={async (data) => {
            const typed = [String(data.get("password")), String(data.get("code"))] as const;
            if (renewing) {
              const answer = await newRecoveryCodes(...typed);
              if (answer.status === "success") setStep({ name: "codes", codes: answer.codes });
              return asResult(answer, t("security.account.failed"));
            }
            const answer = await turnOffSecondFactor(...typed);
            if (answer.status === "success") rest();
            return asResult(answer, t("security.account.failed"));
          }}
          onDone={() => router.refresh()}
        >
          {(field) => (
            <>
              <EntryField
                {...field("password")}
                label={t("app.auth.password")}
                type="password"
                autoComplete="current-password"
              />
              <EntryField
                {...field("code")}
                label={t("security.account.code")}
                autoComplete="one-time-code"
                description={t("security.account.codeHint")}
              />
            </>
          )}
        </AuthForm>
        {cancel}
      </Part>
    );
  }
  return (
    <Part title={title}>
      {secondFactor ? (
        <>
          <p className="auth-text">
            {t("security.account.on", { date: formatDate(secondFactor.since, format) })}
          </p>
          <p className="auth-text">
            {t("security.account.left", { count: secondFactor.recoveryCodesLeft })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onPress={() => setStep({ name: "renew" })}>
              {t("security.account.newCodes")}
            </Button>
            <Button
              variant="secondary"
              isDisabled={secondFactorRequired}
              onPress={() => setStep({ name: "off" })}
            >
              {t("security.account.turnOff")}
            </Button>
          </div>
          {secondFactorRequired && <p className="auth-text">{t("security.account.kept")}</p>}
          <p className="auth-text">{t("security.account.lost")}</p>
        </>
      ) : (
        <>
          <p className="auth-text">{t("security.account.off")}</p>
          <Button onPress={() => setStep({ name: "password" })}>
            {t("security.account.setUp")}
          </Button>
        </>
      )}
    </Part>
  );
}
