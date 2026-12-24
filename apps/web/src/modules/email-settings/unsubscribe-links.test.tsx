import { ConflictError, ValidationError } from "@crm/core/errors";
import { unsubscribeToken } from "@crm/core/mail/merge";
import type { UnsubscribeLink } from "@crm/core/mail/unsubscribe-links";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { UnsubscribeLinks } from "./unsubscribe-links";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const ready: UnsubscribeLink = {
  id: "default",
  name: "",
  pageUrl: null,
  redirectUrl: null,
  pageText: "",
  doneText: "",
  modifiedBy: null,
  modifiedAt: null,
  revision: 0,
};

function show(language: "en" | "tr" = "en", refuse?: () => Error | undefined) {
  const links = [ready];
  const calls: [string, string, unknown][] = [];
  const fetcher = vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? "GET";
    calls.push([method, path, options?.body]);
    if (method === "GET") return { data: [...links], address: "https://crm.test/unsubscribe/" };
    const error = refuse?.();
    if (error) throw error;
    if (path.endsWith("/preview")) return { data: { page: "<p>page</p>", done: "<p>done</p>" } };
    if (method === "DELETE") {
      links.pop();
      return { data: null };
    }
    const id = "0199a000-0000-7000-8000-0000000000bb";
    links[1] = {
      ...ready,
      ...(options?.body as object),
      id,
      modifiedBy: "Ada",
      modifiedAt: "2026-12-24T10:00:00.000Z",
      revision: 1,
    };
    return { data: { id } };
  });
  render(
    <LanguageProvider language={language}>
      <UnsubscribeLinks orgSlug="acme" fetcher={fetcher as never} />
    </LanguageProvider>,
  );
  return { calls, user: userEvent.setup() };
}

it("lists the ready link, which can be used but not changed", async () => {
  const { user } = show("tr");
  const row = await screen.findByRole("row", { name: /Varsayılan/ });
  within(row).getByText("Standart sayfa");
  within(row).getByText("İletiyi görüntüle");
  expect(within(row).getAllByRole("button")).toHaveLength(1);
  await user.click(within(row).getByRole("button", { name: "Varsayılan kodu" }));
  screen.getByText(`<a href="${unsubscribeToken(null)}">Abonelikten çık</a>`);
});

it("asks for a name and for the addresses that are needed", async () => {
  const { calls, user } = show();
  await screen.findByRole("row", { name: /Default/ });
  await user.click(screen.getByRole("button", { name: "Create Unsubscribe Link" }));
  await user.click(screen.getByRole("radio", { name: "Your own page" }));
  await user.click(screen.getByRole("radio", { name: "Go to another address" }));
  await user.click(screen.getByRole("button", { name: "Save and Get Code" }));
  screen.getByText("Enter a name.");
  expect(screen.getAllByText("Enter an address.")).toHaveLength(2);
  expect(calls.filter(([method]) => method !== "GET")).toEqual([]);
});

it("creates a link with a page of one's own and then gives the code for that page", async () => {
  const { calls, user } = show();
  await screen.findByRole("row", { name: /Default/ });
  await user.click(screen.getByRole("button", { name: "Create Unsubscribe Link" }));
  await user.type(screen.getByRole("textbox", { name: /Link Name/ }), "Newsletter");
  await user.click(screen.getByRole("radio", { name: "Your own page" }));
  await user.type(
    screen.getByRole("textbox", { name: /Address of your page/ }),
    "https://example.test/leave",
  );
  await user.click(screen.getByRole("button", { name: "Save and Get Code" }));
  expect((await screen.findByRole("region", { name: "Code for your page" })).textContent).toContain(
    'action = "https://crm.test/unsubscribe/"',
  );
  expect(calls.find(([method]) => method === "POST")?.[2]).toEqual({
    name: "Newsletter",
    pageUrl: "https://example.test/leave",
    redirectUrl: null,
    pageText: "",
    doneText: "",
  });
  await user.click(screen.getByRole("button", { name: "Close" }));
  await user.click(screen.getByRole("button", { name: "Delete Newsletter" }));
  await user.click(screen.getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(screen.queryByRole("row", { name: /Newsletter/ })).toBeNull());
});

it("shows what the server refuses at its field, and a conflict below the form", async () => {
  let error: Error = new ValidationError({ name: ["There is already a link with this name."] });
  const { user } = show("en", () => error);
  await screen.findByRole("row", { name: /Default/ });
  await user.click(screen.getByRole("button", { name: "Create Unsubscribe Link" }));
  await user.type(screen.getByRole("textbox", { name: /Link Name/ }), "Newsletter");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("There is already a link with this name.");
  error = new ConflictError("Somebody else changed this link.");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Somebody else changed this link.");
});

it("previews unsaved text", async () => {
  const { calls, user } = show();
  await screen.findByRole("row", { name: /Default/ });
  await user.click(screen.getByRole("button", { name: "Create Unsubscribe Link" }));
  await user.type(screen.getByRole("textbox", { name: "Text of the page" }), "Bye");
  await user.click(screen.getByRole("button", { name: "Preview" }));
  expect((await screen.findByTitle("After unsubscribing")).getAttribute("sandbox")).toBe("");
  expect(calls.at(-1)).toEqual([
    "POST",
    "/crm/v2.2/settings/unsubscribe_links/preview",
    { pageText: "Bye", doneText: "" },
  ]);
});
