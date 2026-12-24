"use client";

import Link from "next/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { usePortal } from "@/modules/external-portal/portal-context";
import { PORTAL_PAGES, portalModuleLabel } from "@/modules/external-portal/portal-messages";
import type { PortalModule } from "@/modules/external-portal/types";

const MODULE_ICONS: Record<PortalModule, string> = {
  Contacts: "👤",
  Accounts: "🏢",
  Deals: "💼",
  Cases: "🎫",
  Quotes: "📝",
  Invoices: "💳",
  Deal_Registrations: "📨",
  Leads: "🎯",
  Partner_Companies: "🤝",
  Partner_Contacts: "👤",
};

export default function PortalHomePage() {
  const { slug, session, loading } = usePortal();
  const t = useUiTranslations();

  if (loading || !session) {
    return (
      <div className="py-12 text-center text-sm text-[var(--color-text-muted)]">
        {t("publicPages.portal.homePage.loading")}
      </div>
    );
  }

  const modulesConfig = session.userType?.modules;
  const enabledModules = PORTAL_PAGES.filter((mod) => modulesConfig?.[mod]?.enabled);
  const registrations = modulesConfig?.Deal_Registrations;
  const canRegister = Boolean(registrations?.enabled && registrations.actions.create);
  const own = session.user.recordModule === "Partner_Contacts" ? "Partner_Contacts" : "Contacts";

  const canCreateCase = Boolean(
    modulesConfig?.Cases?.enabled && modulesConfig.Cases.actions.create,
  );

  return (
    <div className="space-y-8" data-testid="portal-home">
      {/* Welcome Hero */}
      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-xs sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-[var(--color-text)]">
              {t("publicPages.portal.homePage.welcome", { name: session.user.name })}
            </h1>
            <p className="mt-1 text-sm text-[var(--color-text-muted)]">
              {t("publicPages.portal.homePage.signedInTo", {
                portal: session.portal?.name || t("publicPages.portal.defaultName"),
              })}
            </p>
          </div>
          {canRegister && (
            <Link
              href={`/portal/${encodeURIComponent(slug)}/Deal_Registrations/new`}
              className="inline-flex items-center justify-center rounded bg-[var(--color-primary)] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[var(--color-primary-hover)]"
            >
              {t("publicPages.portal.registration.title")}
            </Link>
          )}
          {canCreateCase && (
            <Link
              href={`/portal/${encodeURIComponent(slug)}/Cases/new`}
              className="inline-flex items-center justify-center rounded bg-[var(--color-primary)] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[var(--color-primary-hover)]"
              data-testid="portal-home-new-case"
            >
              {t("publicPages.portal.homePage.submitNewCase")}
            </Link>
          )}
        </div>
      </div>

      {/* Enabled Modules Grid */}
      <div>
        <h2 className="mb-4 text-base font-semibold text-[var(--color-text)]">
          {t("publicPages.portal.homePage.availableModules")}
        </h2>
        {enabledModules.length === 0 && !session.commissions ? (
          <div className="rounded-lg border border-dashed border-[var(--color-border)] p-8 text-center text-sm text-[var(--color-text-muted)]">
            {t("publicPages.portal.homePage.noModules")}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {enabledModules.map((mod) => (
              <div
                key={mod}
                className="flex flex-col justify-between rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-xs transition hover:border-[var(--color-primary)]"
                data-testid={`portal-module-card-${mod}`}
              >
                <div>
                  <div className="mb-3 flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-md bg-[var(--color-bg-muted)] text-lg">
                      {MODULE_ICONS[mod]}
                    </span>
                    <h3 className="text-base font-semibold text-[var(--color-text)]">
                      {portalModuleLabel(mod, t)}
                    </h3>
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                    {t(`publicPages.portal.homePage.descriptions.${mod}`)}
                  </p>
                </div>
                <div className="mt-5 flex items-center justify-between border-t border-[var(--color-border)] pt-3">
                  <Link
                    href={`/portal/${encodeURIComponent(slug)}/${encodeURIComponent(mod)}`}
                    className="text-xs font-semibold text-[var(--color-primary)] hover:underline"
                  >
                    {t("publicPages.portal.homePage.viewRecords")}
                  </Link>
                  {mod === "Cases" && canCreateCase && (
                    <Link
                      href={`/portal/${encodeURIComponent(slug)}/Cases/new`}
                      className="text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                    >
                      {t("publicPages.portal.homePage.newShort")}
                    </Link>
                  )}
                </div>
              </div>
            ))}
            {session.commissions && (
              <div className="flex flex-col justify-between rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-xs transition hover:border-[var(--color-primary)]">
                <div>
                  <div className="mb-3 flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-md bg-[var(--color-bg-muted)] text-lg">
                      💰
                    </span>
                    <h3 className="text-base font-semibold text-[var(--color-text)]">
                      {t("publicPages.portal.commissions.title")}
                    </h3>
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                    {t("publicPages.portal.commissions.subtitle")}
                  </p>
                </div>
                <div className="mt-5 border-t border-[var(--color-border)] pt-3">
                  <Link
                    href={`/portal/${encodeURIComponent(slug)}/commissions`}
                    className="text-xs font-semibold text-[var(--color-primary)] hover:underline"
                  >
                    {t("publicPages.portal.commissions.open")}
                  </Link>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Quick Profile Summary */}
      <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-xs font-semibold text-[var(--color-text-muted)] uppercase tracking-wider">
              {t("publicPages.portal.homePage.identityProfile")}
            </div>
            <div className="text-sm font-semibold text-[var(--color-text)]">
              {session.user.name} &bull; {session.user.email}
            </div>
          </div>
          {modulesConfig?.[own]?.enabled && session.user.recordId && (
            <Link
              href={`/portal/${encodeURIComponent(slug)}/${own}/${encodeURIComponent(session.user.recordId)}`}
              className="inline-flex items-center text-xs font-semibold text-[var(--color-primary)] hover:underline"
              data-testid="portal-view-my-profile"
            >
              {t("publicPages.portal.homePage.viewProfile")}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
