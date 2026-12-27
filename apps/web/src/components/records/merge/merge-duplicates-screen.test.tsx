import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { accountsScreenDefinition } from "@/modules/accounts/definition";
import { dealsScreenDefinition } from "@/modules/deals/definition";
import { leadsScreenDefinition } from "@/modules/leads/definition";
import type { ModuleScreenDefinition } from "@/modules/types";
import { MergeDuplicatesScreen } from "./merge-duplicates-screen";

const ctx = {
  orgId: "merge-screen-org",
  orgSlug: "merge-screen-org",
  orgName: "Merge Org",
  userId: "merge-user",
  role: "admin" as const,
};

const navigation = vi.hoisted(() => ({
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
}));

function wrapper(service: ReturnType<typeof createClientRecordService>) {
  return function Provider({ children }: { children: ReactNode }) {
    return (
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        {children}
      </ApiProvider>
    );
  };
}

const paths = {
  record: (orgSlug: string, module: string, id: string) => `/${orgSlug}/${module}/${id}`,
  defaultList: (orgSlug: string, module: string) => `/${orgSlug}/${module}`,
};

const stubMergeDefinition: ModuleScreenDefinition = {
  ...leadsScreenDefinition,
  merge: {
    criterionFields: ["Email"],
    matchingColumns: ["Full_Name", "Email"],
  },
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("MergeDuplicatesScreen", () => {
  let service: ReturnType<typeof createClientRecordService>;
  let sourceId: string;

  beforeEach(async () => {
    service = createClientRecordService(createFixtureRecordService(ctx), {
      listUsers: async () => [
        { userId: ctx.userId, name: "Merge User", email: "merge@example.test" },
      ],
    });
    const views = await service.listViews("Leads");
    const view = views.find((item) => item.isDefault);
    if (!view) throw new Error("Missing default view.");
    const page = await service.list("Leads", { viewId: view.id, page: 1, perPage: 30 });
    const leadId = page.records[0]?.id;
    if (!leadId) throw new Error("Missing fixture lead.");
    sourceId = leadId;
  });

  it("opens compare with selections from two result pages", async () => {
    const extraPage1 = {
      id: "merge-page1-extra",
      fields: { Full_Name: "Page One Extra", Email: "merge-cross@test", Company: "Acme" },
    };
    const extraPage2 = {
      id: "merge-page2-extra",
      fields: { Full_Name: "Page Two Extra", Email: "merge-cross@test", Company: "Acme" },
    };
    const realList = service.list.bind(service);
    const listSpy = vi.spyOn(service, "list").mockImplementation(async (module, query) => {
      const base = await realList(module, query);
      if (query.page === 1) {
        return { ...base, records: [extraPage1], moreRecords: true };
      }
      return { ...base, records: [extraPage2], page: 2, moreRecords: false };
    });

    const user = userEvent.setup();
    render(
      <MergeDuplicatesScreen
        orgSlug={ctx.orgSlug}
        recordId={sourceId}
        definition={leadsScreenDefinition}
        paths={paths}
      />,
      { wrapper: wrapper(service) },
    );

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Find and Merge Duplicates" })).toBeTruthy(),
    );

    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(listSpy).toHaveBeenCalled());

    const matchingTable = screen.getByRole("table", { name: "Matching records" });
    await user.click(within(matchingTable).getByRole("checkbox", { name: "Page One Extra" }));

    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(within(matchingTable).getByRole("checkbox", { name: "Page Two Extra" })).toBeTruthy(),
    );
    await user.click(within(matchingTable).getByRole("checkbox", { name: "Page Two Extra" }));

    await user.click(screen.getByRole("button", { name: /^Next$/ }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Merge Records" })).toBeTruthy();
    });
    expect(document.querySelector('[data-merge-step="compare"]')).toBeTruthy();
    expect(screen.getAllByText("Page One Extra").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Page Two Extra").length).toBeGreaterThan(0);
  });

  it("renders criterion rows from a stub module merge definition", async () => {
    render(
      <MergeDuplicatesScreen
        orgSlug={ctx.orgSlug}
        recordId={sourceId}
        definition={stubMergeDefinition}
        paths={paths}
      />,
      { wrapper: wrapper(service) },
    );

    await waitFor(() => {
      const criteria = screen.getByLabelText("Search criteria");
      expect(within(criteria).getAllByRole("listitem")).toHaveLength(1);
      expect(within(criteria).queryByText("First Name")).toBeNull();
      expect(within(criteria).queryByText("Company")).toBeNull();
    });
  });

  it("folds the criteria with the keyboard and retains the draft and matching records", async () => {
    const user = userEvent.setup();
    render(
      <LanguageProvider language="tr">
        <MergeDuplicatesScreen
          orgSlug={ctx.orgSlug}
          recordId={sourceId}
          definition={leadsScreenDefinition}
          paths={paths}
        />
      </LanguageProvider>,
      { wrapper: wrapper(service) },
    );

    expect(await screen.findByRole("heading", { name: "Yinelenen Bul ve Birleştir" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Geri" }).getAttribute("href")).toBe(
      paths.record(ctx.orgSlug, "Leads", sourceId),
    );
    const [firstCriterion] = await screen.findAllByRole("listitem");
    if (!firstCriterion) throw new Error("Missing initial criterion.");
    const input = within(firstCriterion).getByRole("textbox", { name: "Değer alanı" });
    expect(screen.getAllByText("VE").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /Arama Ölçütleri/ }));
    await user.click(
      screen.getByRole("option", { name: "Aşağıdaki ölçütlerden herhangi birini eşleştir" }),
    );
    expect(screen.getAllByText("VEYA").length).toBeGreaterThan(0);
    expect(screen.queryByText("VE")).toBeNull();
    await user.clear(input);
    await user.type(input, "example.test");
    const hide = screen.getByRole("button", { name: "Sakla" });
    hide.focus();
    await user.keyboard("{Enter}");
    const show = screen.getByRole("button", { name: "Göster" });
    expect(document.activeElement).toBe(show);
    expect(show.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("textbox", { name: "Değer alanı" })).toBeNull();
    expect(screen.getByRole("table", { name: "Eşleşen kayıtlar" })).toBeTruthy();
    await user.keyboard("{Enter}");
    expect(within(firstCriterion).getByRole("textbox", { name: "Değer alanı" })).toHaveProperty(
      "value",
      "example.test",
    );
  });

  it("does not search when merge definition is missing", async () => {
    const accountViews = await service.listViews("Accounts");
    const accountView = accountViews.find((item) => item.isDefault);
    if (!accountView) throw new Error("Missing default account view.");
    const accountPage = await service.list("Accounts", {
      viewId: accountView.id,
      page: 1,
      perPage: 30,
    });
    const accountId = accountPage.records[0]?.id;
    if (!accountId) throw new Error("Missing fixture account.");

    const listSpy = vi.spyOn(service, "list");
    const definitionWithoutMerge: ModuleScreenDefinition = {
      ...accountsScreenDefinition,
      merge: undefined,
    };
    render(
      <MergeDuplicatesScreen
        orgSlug={ctx.orgSlug}
        recordId={accountId}
        definition={definitionWithoutMerge}
        paths={paths}
      />,
      { wrapper: wrapper(service) },
    );

    await waitFor(() =>
      expect(screen.getByText("Find and merge is not available for this module.")).toBeTruthy(),
    );
    expect(listSpy).not.toHaveBeenCalled();
  });

  it("resets selection to source record on Clear and new Search", async () => {
    const extraRecord = {
      id: "merge-reset-extra",
      fields: { Full_Name: "Reset Extra", Email: "reset@test", Company: "Acme" },
    };
    const realList = service.list.bind(service);
    vi.spyOn(service, "list").mockImplementation(async (module, query) => {
      const base = await realList(module, query);
      return { ...base, records: [extraRecord], moreRecords: false };
    });

    const user = userEvent.setup();
    render(
      <MergeDuplicatesScreen
        orgSlug={ctx.orgSlug}
        recordId={sourceId}
        definition={leadsScreenDefinition}
        paths={paths}
      />,
      { wrapper: wrapper(service) },
    );

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Find and Merge Duplicates" })).toBeTruthy(),
    );

    await user.click(screen.getByRole("button", { name: "Search" }));
    const matchingTable = await screen.findByRole("table", { name: "Matching records" });

    const nextButton = screen.getByRole("button", { name: /^Next$/ });
    expect(nextButton.hasAttribute("disabled")).toBe(true);

    await user.click(within(matchingTable).getByRole("checkbox", { name: "Reset Extra" }));
    expect(nextButton.hasAttribute("disabled")).toBe(false);

    await user.click(screen.getByRole("link", { name: "Clear" }));
    expect(nextButton.hasAttribute("disabled")).toBe(true);

    // Select again, then click Search to verify search resets selection
    await user.click(within(matchingTable).getByRole("checkbox", { name: "Reset Extra" }));
    expect(nextButton.hasAttribute("disabled")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(nextButton.hasAttribute("disabled")).toBe(true);
  });

  const makeDeal = async (Deal_Name: string, Stage: string, Amount: number) => {
    const account = await service.create("Accounts", { Account_Name: "Merge port" });
    const Account_Name = { module: "Accounts", id: account.id };
    const values = { Deal_Name, Stage, Amount, Account_Name, Closing_Date: "2027-01-01" };
    return (await service.create("Deals", values)).id;
  };
  const showDeal = (recordId: string) =>
    render(
      <MergeDuplicatesScreen
        orgSlug={ctx.orgSlug}
        recordId={recordId}
        definition={dealsScreenDefinition}
        paths={paths}
      />,
      { wrapper: wrapper(service) },
    );

  it("merges open deals and offers no choice for what the master always keeps", async () => {
    const name = `Quay ${crypto.randomUUID()}`;
    const master = await makeDeal(name, "Qualification", 100);
    const other = await makeDeal(name, "Needs Analysis", 250);
    await makeDeal(name, "Closed Won", 900);
    const merge = vi.spyOn(service, "merge");
    const user = userEvent.setup();
    showDeal(master);
    const criteria = await screen.findByLabelText("Search criteria");
    // The name alone finds them: every criterion but the first one goes.
    for (const _ of [1, 2])
      await user.click(
        within(criteria).getAllByRole("button", { name: "Remove criterion" })[1] as HTMLElement,
      );
    await user.click(screen.getByRole("button", { name: "Search" }));
    const table = await screen.findByRole("table", { name: "Matching records" });
    // The closed one is not offered.
    await waitFor(() => expect(within(table).getAllByRole("checkbox")).toHaveLength(2));
    for (const box of within(table).getAllByRole("checkbox"))
      if (!(box as HTMLInputElement).checked) await user.click(box);
    await user.click(screen.getByRole("button", { name: /^Next$/ }));
    await screen.findByRole("heading", { name: "Merge Records" });
    for (const fixed of ["Stage", "Closing Date", "Probability (%)", "Expected Revenue"])
      expect(screen.queryAllByRole("radio", { name: new RegExp(`${fixed.slice(0, 11)}`) })).toEqual(
        [],
      );
    const amounts = screen.getAllByRole("radio", { name: /Amount/ });
    await user.click(amounts[1] as HTMLElement);
    await user.click(screen.getByRole("button", { name: "Merge" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Merge" }),
    );
    await waitFor(() => expect(merge).toHaveBeenCalled());
    expect(merge.mock.calls[0]?.[1]).toMatchObject({
      ...{ masterId: master, duplicateIds: [other], sources: { Amount: other } },
    });
    const merged = await service.get("Deals", master);
    expect(merged.fields).toMatchObject({ Stage: "Qualification", Amount: 250 });
  });

  it("says that a closed deal cannot be merged", async () => {
    showDeal(await makeDeal("Lock", "Closed Lost", 1));
    expect(
      await screen.findByText("Only open deals can be merged. This deal is closed."),
    ).toBeTruthy();
  });
});
