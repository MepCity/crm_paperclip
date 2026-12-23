import type { ReactNode } from "react";
import { APP_NAME } from "@/app-info";
import { AuthScene, AuthTitle } from "@/components/auth/auth-scene";

/** Invitation and first organization: the same frame as sign-in, which leads to them. */
export function OnboardingFrame({
  title,
  tagline,
  languageChoice = false,
  children,
}: {
  title: string;
  tagline: string;
  languageChoice?: boolean;
  children: ReactNode;
}) {
  return (
    <AuthScene name={APP_NAME} tagline={tagline} languageChoice={languageChoice}>
      <AuthTitle>{title}</AuthTitle>
      {children}
    </AuthScene>
  );
}
