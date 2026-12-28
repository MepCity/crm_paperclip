import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { writeRecordCreatePrefill } from "@/lib/records/record-create-prefill";
import { dealsScreenDefinition } from "./deals/definition";
import { ModuleFormClient } from "./module-form-client";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/api/client/hooks", () => ({
  useHomeCurrency: () => ({ data: { symbol: "$" } }),
}));

vi.mock("@/components/records/form/record-form-screen", () => ({
  RecordFormScreen: (props: {
    config: {
      createPrefill?: Record<string, unknown>;
      paths: { cancel: string };
      navigate: (path: string) => void;
    };
  }) => (
    <div data-testid="record-form-screen" data-cancel={props.config.paths.cancel}>
      <span data-testid="prefill-account">
        {(props.config.createPrefill?.Account_Name as { name?: string })?.name ?? "none"}
      </span>
      <button type="button" onClick={() => props.config.navigate(props.config.paths.cancel)}>
        Cancel
      </button>
    </div>
  ),
}));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  navigation.push.mockClear();
  vi.restoreAllMocks();
});

test("consumes session prefill and passes it to RecordFormScreen", () => {
  writeRecordCreatePrefill("test-org", {
    module: "Deals",
    fields: {
      Account_Name: { module: "Accounts", id: "500000000000000000", name: "Account 001" },
    },
  });

  render(
    <ModuleFormClient
      orgSlug="test-org"
      definition={dealsScreenDefinition}
      currentUserId="user-1"
    />,
  );

  expect(screen.getByTestId("prefill-account").textContent).toBe("Account 001");
});

test("a create opened from a record's card cancels back to that record", () => {
  writeRecordCreatePrefill("test-org", {
    module: "Deals",
    fields: {},
    returnTo: "/crm/test-org/tab/Leads/200000000000000005",
  });
  render(
    <ModuleFormClient
      orgSlug="test-org"
      definition={dealsScreenDefinition}
      currentUserId="user-1"
    />,
  );
  expect(screen.getByTestId("record-form-screen").dataset.cancel).toBe(
    "/crm/test-org/tab/Leads/200000000000000005",
  );
});

test("cancel returns to the referring page if the list had not written session context", () => {
  const listPath = "/crm/test-org/tab/Deals/list";
  vi.spyOn(document, "referrer", "get").mockReturnValue(
    `${window.location.origin}${listPath}?per_page=10&page=2`,
  );
  render(
    <ModuleFormClient
      orgSlug="test-org"
      definition={dealsScreenDefinition}
      currentUserId="user-1"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(navigation.push).toHaveBeenCalledWith(`${listPath}?page=2&per_page=10`);
});
