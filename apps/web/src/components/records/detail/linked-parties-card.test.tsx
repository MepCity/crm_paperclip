import { NotFoundError } from "@crm/core/errors";
import type { ModuleRecordReference, RecordData } from "@crm/core/records";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { type ClientPermissions, PermissionsProvider } from "@/lib/access";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { LinkedPartiesCard } from "./linked-parties-card";

const api = vi.hoisted(() => ({ useRecord: vi.fn() }));
vi.mock("@/lib/api/client/hooks", async (original) => ({
  ...(await original<typeof import("@/lib/api/client/hooks")>()),
  ...api,
}));

const company: ModuleRecordReference = { module: "Accounts", id: "a-1", name: "Example Ltd" };
const person: ModuleRecordReference = { module: "Contacts", id: "c-1", name: "Person One" };
let records: Record<string, RecordData>;

beforeEach(() => {
  cleanup();
  records = {
    "a-1": {
      id: "a-1",
      fields: { Account_Name: "Example Ltd", Website: "www.example.test", Phone: "555-0100" },
    },
    "c-1": {
      id: "c-1",
      fields: {
        Full_Name: "Person One",
        Account_Name: company,
        Email: "person@example.test",
        Phone: "555-0110",
        Mobile: "555-0210",
      },
    },
  };
  api.useRecord.mockReset();
  api.useRecord.mockImplementation((_module: string, id: string) => ({
    data: records[id],
    isLoading: false,
  }));
});

const card = (fields: RecordData["fields"], closed: readonly string[] = []) =>
  render(
    <PermissionsProvider
      permissions={
        {
          modules: Object.fromEntries(closed.map((module) => [module, { view: false }])),
        } as unknown as ClientPermissions
      }
    >
      <LinkedPartiesCard
        record={{ id: "q-1", fields }}
        fields={{ company: "Account_Name", contact: "Contact_Name" }}
        orgSlug="acme"
      />
    </PermissionsProvider>,
  );
const both = { Account_Name: company, Contact_Name: person };
const headings = () => screen.queryAllByRole("heading").map((heading) => heading.textContent);
const asked = () => api.useRecord.mock.calls.map(([, id]) => id).filter(Boolean);

it("introduces the company and the contact side by side", () => {
  const { container } = card(both);
  expect(headings()).toEqual(["Accounts", "Contacts"]);
  const [first, second] = [...container.querySelectorAll<HTMLElement>(".detail-party")] as [
    HTMLElement,
    HTMLElement,
  ];
  expect(within(first).getByRole("link", { name: "Example Ltd" }).getAttribute("href")).toMatch(
    /\/Accounts\/a-1$/,
  );
  expect(within(first).getByRole("link", { name: "www.example.test" }).getAttribute("href")).toBe(
    "https://www.example.test",
  );
  expect(within(first).getByText("555-0100")).toBeTruthy();
  expect(first.querySelector("[data-contact-portrait]")).toBeNull();
  expect(second.querySelector("[data-contact-portrait]")).toBeTruthy();
  expect([...second.querySelectorAll(".detail-contact-line")].map((e) => e.textContent)).toEqual([
    "Example Ltd",
    "person@example.test",
    "555-0110",
    "555-0210",
  ]);
  expect(within(second).getByRole("link", { name: "Person One" }).getAttribute("href")).toMatch(
    /\/Contacts\/c-1$/,
  );
});

it("draws one column when only one of them is there", () => {
  card({ Account_Name: company, Contact_Name: null });
  expect(headings()).toEqual(["Accounts"]);
  cleanup();
  card({ Contact_Name: person });
  expect(headings()).toEqual(["Contacts"]);
});

it("draws only the name of a company without a website and a phone", () => {
  records["a-1"] = { id: "a-1", fields: { Account_Name: "Example Ltd", Website: " " } };
  const { container } = card({ Account_Name: company });
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(container.querySelector(".detail-contact-line")).toBeNull();
});

it("draws and asks for nothing without either, or when both are restricted", () => {
  expect(card({ Account_Name: null }).container.firstChild).toBeNull();
  const hidden = { module: "Accounts", id: "restricted:hidden", name: "No access" };
  expect(card({ Account_Name: hidden, Contact_Name: hidden }).container.firstChild).toBeNull();
  expect(asked()).toEqual([]);
});

it("waits for both, and leaves out the one that could not be read", () => {
  api.useRecord.mockImplementation((module: string, id: string) => ({
    data: module === "Accounts" ? records[id] : undefined,
    isLoading: module === "Contacts",
  }));
  expect(card(both).container.firstChild).toBeNull();
  cleanup();
  delete records["c-1"];
  api.useRecord.mockImplementation((_: string, id: string) => ({
    data: records[id],
    isLoading: false,
  }));
  card(both);
  expect(headings()).toEqual(["Accounts"]);
});

it("draws nothing it read before once the server refuses it", () => {
  const refuse = (...ids: string[]) =>
    api.useRecord.mockImplementation((_: string, id: string) => ({
      data: records[id],
      isLoading: false,
      isError: ids.includes(id),
    }));
  refuse("c-1");
  card(both);
  expect(headings()).toEqual(["Accounts"]);
  expect(screen.queryByText("Person One")).toBeNull();
  cleanup();
  refuse("a-1");
  card(both);
  expect(headings()).toEqual(["Contacts"]);
  // Neither as the employer of the contact.
  expect(screen.queryByText("Example Ltd")).toBeNull();
  cleanup();
  refuse("a-1", "c-1");
  expect(card(both).container.firstChild).toBeNull();
});

it("forgets a cached person when the next read finds the record closed", async () => {
  const { useRecord } =
    await vi.importActual<typeof import("@/lib/api/client/hooks")>("@/lib/api/client/hooks");
  api.useRecord.mockImplementation(useRecord);
  let closed = false;
  const get = vi.fn(async (_: string, id: string) => {
    if (closed && id === "c-1") throw new NotFoundError();
    return records[id];
  });
  const page = (shown: boolean) => (
    <ApiProvider orgSlug="acme" service={{ get } as unknown as ClientRecordService}>
      {shown ? (
        <LinkedPartiesCard
          record={{ id: "q-1", fields: both }}
          fields={{ company: "Account_Name", contact: "Contact_Name" }}
          orgSlug="acme"
        />
      ) : null}
    </ApiProvider>
  );
  const { rerender } = render(page(true));
  expect(await screen.findByText("person@example.test")).toBeTruthy();
  rerender(page(false));
  closed = true;
  rerender(page(true));
  await waitFor(() => expect(screen.queryByText("person@example.test")).toBeNull());
  expect(headings()).toEqual(["Accounts"]);
});

it("neither asks for nor draws a module the reader may not view", () => {
  card(both, ["Accounts"]);
  expect(headings()).toEqual(["Contacts"]);
  expect(asked()).toEqual(["c-1"]);
  // The contact names its company, but there is nowhere to go.
  expect(screen.getByText("Example Ltd").closest("a")).toBeNull();
  cleanup();
  api.useRecord.mockClear();
  expect(card(both, ["Accounts", "Contacts"]).container.firstChild).toBeNull();
  expect(asked()).toEqual([]);
});

it("shows masks as plain text, and nothing of a closed field", () => {
  records["a-1"] = {
    id: "a-1",
    fields: { Account_Name: "Example Ltd", Website: "www.ex*******", Phone: "555-0***" },
  };
  records["c-1"] = {
    id: "c-1",
    fields: { Full_Name: "Person One", Email: "per***************", Mobile: "555-****" },
  };
  const { container } = card(both);
  for (const mask of ["www.ex*******", "555-0***", "per***************", "555-****"])
    expect(screen.getByText(mask).closest("a, button")).toBeNull();
  expect(container.querySelectorAll(".detail-contact-line")).toHaveLength(4);
});
