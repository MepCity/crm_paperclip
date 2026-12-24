"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type React from "react";
import { useEffect, useRef } from "react";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { usePortal } from "./portal-context";
import { PORTAL_PAGES, portalModuleLabel } from "./portal-messages";

/** The one page that is no list of a module. */
const COMMISSIONS = "commissions";

/** Pages for a visitor without a session bring their own frame. */
const SIGNED_OUT_PAGE = /^\/portal\/[^/]+\/(login|accept|reset)$/;

export function PortalShell({ children }: { children: React.ReactNode }) {
  const { slug, portalName: publicName, session, loading, logout } = usePortal();
  const pathname = usePathname();
  const t = useUiTranslations();
  const language = useUiLanguage();

  const portalName = session?.portal?.name || publicName || t("publicPages.portal.defaultName");
  const modulesConfig = session?.userType?.modules;
  const enabledModules = PORTAL_PAGES.filter((mod) => modulesConfig?.[mod]?.enabled);

  const router = useRouter();
  const signedOutPage = SIGNED_OUT_PAGE.test(pathname);
  // Signing out leaves on its own; only a visitor who came without a session is sent to sign in.
  const hadSession = useRef(false);
  if (session) hadSession.current = true;
  useEffect(() => {
    if (loading || session || hadSession.current || signedOutPage) return;
    const home = `/portal/${encodeURIComponent(slug)}`;
    const wanted = `${window.location.pathname}${window.location.search}`;
    const next = wanted === home ? "" : `?next=${encodeURIComponent(wanted)}`;
    router.replace(`${home}/login${next}`);
  }, [loading, session, signedOutPage, slug, router]);

  if (signedOutPage) return <div lang={language}>{children}</div>;

  return (
    <div
      lang={language}
      className="min-h-screen flex flex-col bg-[var(--color-bg)] text-[var(--color-text)]"
    >
      {/* Top Navbar */}
      <header className="border-b border-[var(--color-border)] bg-[var(--color-surface)] shadow-xs">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link
              href={`/portal/${encodeURIComponent(slug)}`}
              className="flex items-center gap-2 text-base font-semibold text-[var(--color-text)] hover:opacity-85"
              data-testid="portal-brand-link"
            >
              <span className="flex h-7 w-7 items-center justify-center rounded bg-[var(--color-primary)] text-xs font-bold text-white">
                {t("publicPages.portal.brandInitial")}
              </span>
              <span>{portalName}</span>
            </Link>

            {/* Navigation Links */}
            {session && (
              <nav className="hidden md:flex items-center gap-1">
                <Link
                  href={`/portal/${encodeURIComponent(slug)}`}
                  className={`rounded px-3 py-1.5 text-sm font-semibold transition ${
                    pathname === `/portal/${slug}`
                      ? "bg-[var(--color-bg-muted)] text-[var(--color-text)]"
                      : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                  }`}
                >
                  {t("publicPages.portal.home")}
                </Link>
                {[...enabledModules, ...(session.commissions ? [COMMISSIONS] : [])].map((mod) => {
                  const href = `/portal/${encodeURIComponent(slug)}/${encodeURIComponent(mod)}`;
                  const isActive = pathname.startsWith(href);
                  return (
                    <Link
                      key={mod}
                      href={href}
                      className={`rounded px-3 py-1.5 text-sm font-semibold transition ${
                        isActive
                          ? "bg-[var(--color-bg-muted)] text-[var(--color-text)]"
                          : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                      }`}
                      data-testid={`portal-nav-${mod}`}
                    >
                      {mod === COMMISSIONS
                        ? t("publicPages.portal.commissions.title")
                        : portalModuleLabel(mod, t)}
                    </Link>
                  );
                })}
              </nav>
            )}
          </div>

          <div className="flex items-center gap-4">
            {loading ? (
              <span className="text-xs text-[var(--color-text-muted)]">
                {t("publicPages.portal.loading")}
              </span>
            ) : session ? (
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <div
                    className="text-xs font-semibold text-[var(--color-text)]"
                    data-testid="portal-user-name"
                  >
                    {session.user.name}
                  </div>
                  <div className="text-[11px] text-[var(--color-text-muted)]">
                    {session.user.email}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--color-text-muted)] hover:bg-[var(--color-bg-muted)] hover:text-[var(--color-text)]"
                  data-testid="portal-logout-button"
                >
                  {t("publicPages.portal.signOut")}
                </button>
              </div>
            ) : (
              <Link
                href={`/portal/${encodeURIComponent(slug)}/login`}
                className="rounded bg-[var(--color-primary)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--color-primary-hover)]"
                data-testid="portal-login-nav-link"
              >
                {t("publicPages.portal.signIn")}
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">{children}</main>

      {/* Minimal Footer */}
      <footer className="border-t border-[var(--color-border)] bg-[var(--color-surface)] py-4 text-center text-xs text-[var(--color-text-muted)]">
        <div className="mx-auto max-w-7xl px-4">
          <span>{t("publicPages.portal.footer")}</span>
        </div>
      </footer>
    </div>
  );
}
