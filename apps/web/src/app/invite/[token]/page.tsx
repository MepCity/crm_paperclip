import { getInvitationPreview, type InvitationPreview, type Session } from "@crm/core";
import { InvitationCard, type InvitationCardState } from "@/components/onboarding/invitation-card";
import { OnboardingFrame } from "@/components/onboarding/onboarding-frame";
import { translator } from "@/i18n/catalogs";
import { LanguageProvider } from "@/i18n/client-provider";
import { pageLanguage } from "@/lib/page-language";
import { hrefWithNext } from "@/lib/safe-next-path";
import { getSession } from "@/lib/session";
import { acceptInvitationAction } from "./actions";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [preview, session, language] = await Promise.all([
    getInvitationPreview(token),
    getSession(),
    pageLanguage(),
  ]);

  const t = translator(language);
  // Signed out, the invitation follows the visitor's browser language.
  return (
    <LanguageProvider language={language}>
      <div lang={language}>
        <OnboardingFrame
          title={t("app.invite.title")}
          tagline={t("app.auth.tagline")}
          languageChoice={!session}
        >
          <InvitationCard state={invitationState(preview, session, token)} />
        </OnboardingFrame>
      </div>
    </LanguageProvider>
  );
}

function invitationState(
  preview: InvitationPreview | null,
  session: Session | null,
  token: string,
): InvitationCardState {
  const signedIn = Boolean(session);
  if (!preview) return { kind: "invalid", signedIn };
  if (preview.status !== "pending") return { kind: preview.status, signedIn };

  if (!session) {
    const next = `/invite/${encodeURIComponent(token)}`;
    return {
      kind: "signed-out",
      organizationName: preview.organizationName,
      email: preview.email,
      signUpHref: hrefWithNext("/sign-up", next),
      signInHref: hrefWithNext("/sign-in", next),
    };
  }

  if (session.user.email.toLowerCase() === preview.email) {
    return {
      kind: "match",
      organizationName: preview.organizationName,
      action: acceptInvitationAction.bind(null, token),
    };
  }

  return { kind: "mismatch", email: preview.email };
}
