// @vitest-environment jsdom
import type { RecordData } from "@crm/core/records";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { useCustomRelatedLists } from "@/components/records/detail/custom-related-lists";
import { CreateRecordsMenu } from "@/components/shell/create-records";
import { ModuleNamesProvider } from "@/i18n/client-provider";
import { resolveModuleScreenByApiName } from "@/modules/registry";
import type { ModuleScreenDefinition } from "@/modules/types";
import { render } from "@/test/render";
import { MadeModulesProvider, useOffered, useWithMadeModules } from "./made-modules-context";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ usePathname: () => "/crm/acme", useRouter: () => router }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const modules = [
  { apiName: "CustomModule1", singular: "Building", plural: "Buildings", hidden: false },
  { apiName: "CustomModule2", singular: "Yard", plural: "Yards", hidden: true },
];
const lookups = [
  { module: "CustomModule1", field: "Customer", label: "Customer", targets: ["Accounts"] },
  { module: "CustomModule1", field: "Payer", label: "Payer", targets: ["Accounts"] },
  { module: "Contacts", field: "Main", label: "Main", targets: ["CustomModule1"] },
];
const show = (node: React.ReactNode) =>
  render(
    <ModuleNamesProvider names={{ CustomModule1: { singular: "Building", plural: "Buildings" } }}>
      <MadeModulesProvider modules={modules} lookups={lookups}>
        {node}
      </MadeModulesProvider>
    </ModuleNamesProvider>,
  );

test("the create menu and pickers offer the modules that are not hidden", async () => {
  function Picker() {
    return <p>{useWithMadeModules(["Leads"]).join(" ")}</p>;
  }
  show(
    <>
      <Picker />
      <CreateRecordsMenu orgSlug="acme" />
    </>,
  );
  expect(screen.getByText("Leads CustomModule1")).toBeDefined();
  await userEvent.click(screen.getByRole("button", { name: "Create Records" }));
  const menu = within(await screen.findByRole("dialog", { name: "Create Records" }));
  expect(menu.getByText("Building")).toBeDefined();
  expect(menu.queryByText(/Yard|CustomModule/)).toBeNull();
});

test("a hidden module is offered only where it is already used", () => {
  const all = ["Leads", "CustomModule1", "CustomModule2"];
  function Picker({ used }: { used: string[] }) {
    return <p data-testid={used.join()}>{all.filter(useOffered(used)).join(" ")}</p>;
  }
  show(
    <>
      <Picker used={["new"]} />
      <Picker used={["CustomModule2"]} />
    </>,
  );
  expect(screen.getByTestId("new").textContent).toBe("Leads CustomModule1");
  expect(screen.getByTestId("CustomModule2").textContent).toBe(all.join(" "));
});

test("every added lookup gives the module it points to a related list of its own", () => {
  function Titles({ module }: { module: string }) {
    const definition = resolveModuleScreenByApiName(module) as ModuleScreenDefinition;
    const lists = useCustomRelatedLists("acme", definition, undefined as RecordData | undefined);
    return <p data-testid={module}>{lists.map(({ title }) => title).join(", ")}</p>;
  }
  show(["Accounts", "CustomModule1", "Deals"].map((name) => <Titles key={name} module={name} />));
  expect(screen.getByTestId("Accounts").textContent).toBe(
    "Buildings (Customer), Buildings (Payer)",
  );
  expect(screen.getByTestId("CustomModule1").textContent).toBe("Contacts");
  expect(screen.getByTestId("Deals").textContent).toBe("");
});
