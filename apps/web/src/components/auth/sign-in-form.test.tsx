import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AuthResult } from "@/lib/auth-client";
import { SignInForm } from "./sign-in-form";

const navigation = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

const auth = vi.hoisted(() => ({
  signIn: vi.fn(),
  signInSecondFactor: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
}));

vi.mock("@/lib/auth-client", () => ({
  signIn: auth.signIn,
  signInSecondFactor: auth.signInSecondFactor,
}));

afterEach(cleanup);

beforeEach(() => {
  navigation.push.mockReset();
  navigation.refresh.mockReset();
  auth.signIn.mockReset();
  auth.signInSecondFactor.mockReset();
});

async function fillValid(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByRole("textbox", { name: "Email" }), "user@example.test");
  await user.type(screen.getByLabelText("Password"), "long-password");
}

test("empty submit shows required field errors and does not call the server", async () => {
  const user = userEvent.setup();
  render(<SignInForm next="/" />);

  await user.click(screen.getByRole("button", { name: "Sign in" }));

  expect(await screen.findByText("Enter your email.")).toBeTruthy();
  expect(screen.getByText("Enter your password.")).toBeTruthy();
  expect(auth.signIn).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: "Email" }).getAttribute("aria-invalid")).toBe("true");
});

test("shows a server field error on that field", async () => {
  const user = userEvent.setup();
  auth.signIn.mockResolvedValue({
    ok: false,
    message: "Enter a valid email address.",
    fieldErrors: { email: ["Enter a valid email address."] },
  } satisfies AuthResult);
  render(<SignInForm next="/" />);
  await fillValid(user);

  await user.click(screen.getByRole("button", { name: "Sign in" }));

  const email = screen.getByRole("textbox", { name: "Email" });
  await waitFor(() => expect(email.getAttribute("aria-invalid")).toBe("true"));
  const describedBy = email.getAttribute("aria-describedby");
  expect(describedBy).toBeTruthy();
  expect(document.getElementById(describedBy as string)?.textContent).toBe(
    "Enter a valid email address.",
  );
  expect(screen.queryByRole("alert")).toBeNull();
});

test("shows a general error in an alert and keeps the password off the page", async () => {
  const user = userEvent.setup();
  auth.signIn.mockResolvedValue({
    ok: false,
    message: "Invalid email or password.",
  } satisfies AuthResult);
  render(<SignInForm next="/" />);
  await fillValid(user);

  await user.click(screen.getByRole("button", { name: "Sign in" }));

  expect((await screen.findByRole("alert")).textContent).toContain("Invalid email or password.");
  expect(document.body.textContent).not.toContain("long-password");
  expect(navigation.push).not.toHaveBeenCalled();
});

test("disables the button while submitting and blocks a second submit", async () => {
  const user = userEvent.setup();
  let release: (result: AuthResult) => void = () => {};
  const gate = new Promise<AuthResult>((resolve) => {
    release = resolve;
  });
  auth.signIn.mockReturnValue(gate);
  render(<SignInForm next="/" />);
  await fillValid(user);

  const submit = screen.getByRole("button", { name: "Sign in" });
  await user.click(submit);
  await waitFor(() => expect(submit.getAttribute("data-pending")).toBe("true"));
  expect(submit.getAttribute("aria-disabled")).toBe("true");

  await user.click(submit);
  expect(auth.signIn).toHaveBeenCalledOnce();

  await act(async () => {
    release({ ok: true });
  });
  await waitFor(() => expect(submit.getAttribute("data-pending")).toBeNull());
});

test("navigates to next and refreshes after success", async () => {
  const user = userEvent.setup();
  auth.signIn.mockResolvedValue({ ok: true } satisfies AuthResult);
  render(<SignInForm next="/dev/ui" />);
  await fillValid(user);

  await user.click(screen.getByRole("button", { name: "Sign in" }));

  await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/dev/ui"));
  expect(navigation.refresh).toHaveBeenCalledOnce();
});

test("submits from the keyboard", async () => {
  const user = userEvent.setup();
  auth.signIn.mockResolvedValue({ ok: true } satisfies AuthResult);
  render(<SignInForm next="/" />);

  await user.tab();
  await user.keyboard("user@example.test");
  await user.tab();
  await user.keyboard("long-password");
  await user.keyboard("{Enter}");

  await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/"));
  expect(auth.signIn).toHaveBeenCalledWith(
    { email: "user@example.test", password: "long-password", rememberMe: true },
    expect.any(Function),
  );
});

test("accepts the local username only when the server enables development login", async () => {
  const user = userEvent.setup();
  auth.signIn.mockResolvedValue({ ok: true } satisfies AuthResult);
  render(<SignInForm next="/" devLogin />);
  await user.type(screen.getByRole("textbox", { name: "Email or username" }), "admin");
  await user.type(screen.getByLabelText("Password"), "admin");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() =>
    expect(auth.signIn).toHaveBeenCalledWith(
      { email: "admin", password: "admin", rememberMe: true },
      expect.any(Function),
    ),
  );
});

test("rejects the local username in the normal sign-in form", async () => {
  const user = userEvent.setup();
  render(<SignInForm next="/" />);
  await user.type(screen.getByRole("textbox", { name: "Email" }), "admin");
  await user.type(screen.getByLabelText("Password"), "admin");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect(auth.signIn).not.toHaveBeenCalled();
});

test("moves to the first wrong field, and an error goes away while it is corrected", async () => {
  const user = userEvent.setup();
  render(<SignInForm next="/" />);
  await user.type(screen.getByLabelText("Password"), "long-password");
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  const email = screen.getByRole("textbox", { name: "Email" });
  expect(document.activeElement).toBe(email);
  await user.type(email, "u");
  expect(screen.queryByText("Enter your email.")).toBeNull();
});

test("a refusal returns to the password and does not mark a field", async () => {
  const user = userEvent.setup();
  auth.signIn.mockResolvedValue({ ok: false, message: "Invalid email or password." });
  render(<SignInForm next="/" />);
  await fillValid(user);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByRole("alert");
  expect(document.activeElement).toBe(screen.getByLabelText("Password"));
  expect(document.querySelector("[aria-invalid]")).toBeNull();
});

test("says what happens without staying signed in, and sends the choice", async () => {
  const user = userEvent.setup();
  auth.signIn.mockResolvedValue({ ok: true } satisfies AuthResult);
  render(<SignInForm next="/" />);
  await fillValid(user);
  await user.click(screen.getByRole("checkbox", { name: "Keep me signed in for 7 days" }));
  const note = screen.getByText(/signed out when you close the browser/);
  expect(
    screen
      .getByRole("checkbox", { name: "Keep me signed in for 7 days" })
      .getAttribute("aria-describedby"),
  ).toContain(note.id);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() =>
    expect(auth.signIn).toHaveBeenCalledWith(
      expect.objectContaining({ rememberMe: false }),
      expect.any(Function),
    ),
  );
});

test("a shown password is hidden again when the form is sent", async () => {
  const user = userEvent.setup();
  auth.signIn.mockReturnValue(new Promise(() => {}));
  render(<SignInForm next="/" />);
  await fillValid(user);
  await user.click(screen.getByRole("button", { name: "Show password" }));
  const password = screen.getByLabelText("Password");
  expect(password.getAttribute("type")).toBe("text");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(password.getAttribute("type")).toBe("password"));
});

test("a form sent before the scripts run posts, so no password reaches the address", () => {
  render(<SignInForm next="/" />);
  expect(screen.getByRole("form").getAttribute("method")).toBe("post");
});

test("asks for a code after the password where the account has a second step", async () => {
  const user = userEvent.setup();
  auth.signIn.mockResolvedValue({ ok: true, secondFactor: true });
  auth.signInSecondFactor
    .mockResolvedValueOnce({ ok: false, message: "The code is wrong." })
    .mockResolvedValueOnce({ ok: true });
  render(<SignInForm next="/crm/acme" />);
  await fillValid(user);
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  await user.type(await screen.findByLabelText("Code"), "123456");
  expect(navigation.push).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("Password")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect((await screen.findByRole("alert")).textContent).toContain("The code is wrong.");
  await user.clear(screen.getByLabelText("Code"));
  await user.type(screen.getByLabelText("Code"), "654321");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/crm/acme"));
  expect(auth.signInSecondFactor).toHaveBeenLastCalledWith("654321", expect.any(Function));
});

test("returns to the password with the reason when the first step has expired", async () => {
  const user = userEvent.setup();
  auth.signIn.mockResolvedValue({ ok: true, secondFactor: true });
  auth.signInSecondFactor.mockResolvedValue({
    ok: false,
    message: "Enter your password again.",
    linkInvalid: true,
  });
  render(<SignInForm next="/" />);
  await fillValid(user);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await user.type(await screen.findByLabelText("Code"), "123456");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByLabelText("Password")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("Enter your password again.");
});
