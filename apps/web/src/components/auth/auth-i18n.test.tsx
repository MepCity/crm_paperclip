import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { InvitationCard } from "../onboarding/invitation-card";
import { OrganizationForm } from "../onboarding/organization-form";
import { SignInForm } from "./sign-in-form";
import { emailError, newPasswordError } from "./validation";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: false }),
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/lib/auth-client", () => ({ signIn: vi.fn() }));
vi.mock("@/app/orgs/new/actions", () => ({ createOrganizationAction: vi.fn() }));

afterEach(cleanup);

function inTurkish(ui: ReactNode) {
  return render(<LanguageProvider language="tr">{ui}</LanguageProvider>);
}

test("validation messages stay English by default and follow a translator", async () => {
  expect(emailError("")).toBe("Enter your email.");
  const { translator } = await import("@/i18n/catalogs");
  expect(emailError("x", translator("tr"))).toBe("Geçerli bir e-posta adresi girin.");
  expect(newPasswordError("short", translator("tr"))).toBe("Parola en az 10 karakter olmalıdır.");
});

test("the sign-in form is fully Turkish for a Turkish visitor", async () => {
  inTurkish(<SignInForm next="/" />);
  expect(screen.getByRole("textbox", { name: "E-posta" })).toBeTruthy();
  expect(screen.getByLabelText("Parola")).toBeTruthy();
  await userEvent.setup().click(screen.getByRole("button", { name: "Oturum aç" }));
  expect(screen.getByText("E-posta adresinizi girin.")).toBeTruthy();
  expect(screen.getByText("Parolanızı girin.")).toBeTruthy();
});

test("an error already on the page follows a change of language", async () => {
  const user = userEvent.setup();
  const { rerender } = render(
    <LanguageProvider language="tr">
      <SignInForm next="/" />
    </LanguageProvider>,
  );
  await user.type(screen.getByLabelText("Parola"), "gizli-parola");
  await user.click(screen.getByRole("button", { name: "Oturum aç" }));
  expect(screen.getByText("E-posta adresinizi girin.")).toBeTruthy();
  rerender(
    <LanguageProvider language="en">
      <SignInForm next="/" />
    </LanguageProvider>,
  );
  expect(screen.getByText("Enter your email.")).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>("Password").value).toBe("gizli-parola");
});

test("invitation and organization screens render in Turkish", () => {
  inTurkish(<InvitationCard state={{ kind: "mismatch", email: "a@example.test" }} />);
  expect(screen.getByText("Bu davet a@example.test adresine gönderildi.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Oturumu kapat" })).toBeTruthy();
  cleanup();
  inTurkish(<OrganizationForm />);
  expect(screen.getByRole("button", { name: "Kuruluş oluştur" })).toBeTruthy();
  expect(screen.getByText("Kuruluşun adresinde kullanılır.")).toBeTruthy();
});
