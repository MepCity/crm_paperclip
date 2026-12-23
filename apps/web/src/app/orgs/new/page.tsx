import { SignOutButton } from "@/components/auth/sign-out-button";
import { OnboardingFrame } from "@/components/onboarding/onboarding-frame";
import { OrganizationForm } from "@/components/onboarding/organization-form";
import { getUiTranslations } from "@/i18n/request";
import { requireUser } from "@/lib/session";

export default async function NewOrganizationPage() {
  await requireUser("/orgs/new");
  const t = await getUiTranslations();

  return (
    <OnboardingFrame title={t("app.orgs.title")} tagline={t("app.auth.tagline")}>
      <div className="flex flex-col gap-4">
        <OrganizationForm />
        <SignOutButton />
      </div>
    </OnboardingFrame>
  );
}
