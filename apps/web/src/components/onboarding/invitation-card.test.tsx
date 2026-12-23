import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { InvitationCard, type InvitationCardState } from "./invitation-card";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: false }),
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

function renderState(state: InvitationCardState) {
  render(<InvitationCard state={state} />);
}

test.each([
  ["invalid", "This invitation link is not valid."],
  ["expired", "This invitation has expired."],
  ["revoked", "This invitation has been revoked."],
  ["accepted", "This invitation has already been used."],
] as const)("a link that is %s says so and leads on", (kind, message) => {
  renderState({ kind, signedIn: false });
  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in");
  // Someone who already joined needs no new invitation.
  expect(screen.queryByText("Ask the person who invited you for a new link.") === null).toBe(
    kind === "accepted",
  );
  cleanup();

  renderState({ kind, signedIn: true });
  expect(screen.getByRole("link", { name: "Open the CRM" }).getAttribute("href")).toBe("/");
  expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
});

test("a signed-out visitor sees the organization, email and auth links", () => {
  renderState({
    kind: "signed-out",
    organizationName: "Northwind",
    email: "invitee@example.test",
    signUpHref: "/sign-up?next=%2Finvite%2Ftoken",
    signInHref: "/sign-in?next=%2Finvite%2Ftoken",
  });

  expect(screen.getByText("Northwind")).toBeTruthy();
  expect(screen.getByText("invitee@example.test")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Sign up" }).getAttribute("href")).toBe(
    "/sign-up?next=%2Finvite%2Ftoken",
  );
  expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(
    "/sign-in?next=%2Finvite%2Ftoken",
  );
});

test("a matching signed-in visitor can join the organization", () => {
  renderState({
    kind: "match",
    organizationName: "Northwind",
    action: async () => ({ status: "idle" }),
  });

  expect(screen.getByRole("button", { name: "Join Northwind" })).toBeTruthy();
});

test("a different signed-in email is told who the invitation is for", () => {
  renderState({ kind: "mismatch", email: "invitee@example.test" });

  expect(screen.getByText("This invitation was sent to invitee@example.test.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
});
