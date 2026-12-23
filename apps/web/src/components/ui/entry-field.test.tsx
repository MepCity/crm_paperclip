import { cleanup, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { EntryField } from "./entry-field";

afterEach(cleanup);

test("names the field and ties hint and error to it", () => {
  render(
    <EntryField
      name="email"
      label="Email"
      type="email"
      autoComplete="username"
      description="Your work address."
      error="Enter your email."
    />,
  );
  const input = screen.getByRole("textbox", { name: "Email" });
  expect(input.getAttribute("autocomplete")).toBe("username");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  const described = (input.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent);
  expect(described).toEqual(["Your work address.", "Enter your email."]);
});

test("shows and hides the password from the keyboard and keeps what was typed", async () => {
  const user = userEvent.setup();
  render(<EntryField name="p" label="Password" type="password" autoComplete="current-password" />);
  const input = screen.getByLabelText<HTMLInputElement>("Password");
  await user.type(input, "secret");
  await user.tab();
  await user.keyboard("{Enter}");
  expect(input.type).toBe("text");
  expect(input.value).toBe("secret");
  await user.click(screen.getByRole("button", { name: "Hide password" }));
  expect(input.type).toBe("password");
});

test("says that Caps Lock is on while the password is typed, and only then", () => {
  render(<EntryField name="p" label="Password" type="password" autoComplete="new-password" />);
  const input = screen.getByLabelText("Password");
  const status = screen.getByRole("status");
  fireEvent.keyDown(input, { key: "A", modifierCapsLock: true });
  expect(status.textContent).toBe("Caps Lock is on.");
  fireEvent.keyUp(input, { key: "CapsLock", modifierCapsLock: false });
  expect(status.textContent).toBe("");
  fireEvent.keyDown(input, { key: "A", modifierCapsLock: true });
  fireEvent.blur(input);
  expect(status.textContent).toBe("");
});

test("reports an edit", () => {
  const onEdit = vi.fn();
  render(<EntryField name="n" label="Name" autoComplete="name" onEdit={onEdit} />);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "A" } });
  expect(onEdit).toHaveBeenCalledOnce();
});
