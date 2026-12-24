import type { VariableGroup } from "@crm/core/variables/model";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { FormatProvider } from "@/lib/format-context";
import { DEFAULT_FORMAT } from "@/lib/locale";
import { render } from "@/test/render";
import { VariablesScreen } from "./variables-screen";

const { router, actions } = vi.hoisted(() => ({
  router: { push: vi.fn(), refresh: vi.fn() },
  actions: {
    addVariable: vi.fn(),
    changeVariable: vi.fn(),
    changeValues: vi.fn(),
    removeVariable: vi.fn(),
    loadVariableUses: vi.fn(),
    saveGroup: vi.fn(),
    removeGroup: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./variable-actions", () => actions);

const base = {
  description: "",
  inTemplates: false,
  revision: 3,
  updatedAt: "2026-12-01T09:00:00.000Z",
  updatedBy: "ada",
};
const groups = [
  {
    ...base,
    id: "g",
    name: "General",
    apiName: "General",
    isDefault: true,
    variables: [
      {
        ...base,
        id: "r",
        groupId: "g",
        name: "Oran",
        apiName: "Rate",
        type: "percent",
        value: "12.5",
      },
      {
        ...base,
        id: "s",
        groupId: "g",
        name: "Slogan",
        apiName: "Slogan",
        type: "text",
        value: "Hız",
      },
    ],
  },
] as unknown as VariableGroup[];

const show = (language: "tr" | "en" = "tr", list = groups) =>
  render(
    <LanguageProvider language={language}>
      <FormatProvider
        format={{ ...DEFAULT_FORMAT, decimalSeparator: ",", groupSeparator: ".", language }}
      >
        <VariablesScreen orgSlug="acme" groups={list} users={[{ id: "ada", name: "Ada" }]} />
      </FormatProvider>
    </LanguageProvider>,
  );

beforeEach(() => {
  actions.loadVariableUses.mockResolvedValue({ ok: true, value: [] });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("lists the variables of each group and finds one by name", async () => {
  show();
  const group = screen.getByRole("region", { name: "Genel" });
  expect(within(group).getByText("%12,5")).toBeTruthy();
  expect(within(group).getByText("2 / 25 değişken")).toBeTruthy();
  await userEvent.type(screen.getByRole("searchbox"), "hiz");
  expect(screen.getByText("Eşleşen değişken yok.")).toBeTruthy();
  await userEvent.clear(screen.getByRole("searchbox"));
  await userEvent.type(screen.getByRole("searchbox"), "ORAN");
  expect(screen.queryByText("Hız")).toBeNull();
});

it("creates one and keeps a secret name out of templates", async () => {
  actions.addVariable.mockResolvedValue({
    ok: false,
    message: "x",
    fields: { apiName: ["taken"] },
  });
  show("en", [{ ...groups[0], variables: [] } as VariableGroup]);
  await userEvent.click(screen.getByRole("button", { name: "Create your first CRM variable" }));
  const dialog = await screen.findByRole("dialog");
  const box = within(dialog).getByRole("checkbox", { name: "Can be used in email templates" });
  expect(box).toHaveProperty("checked", true);
  await userEvent.type(within(dialog).getByLabelText("Name"), "Api token");
  expect(within(dialog).getByLabelText("API Name")).toHaveProperty("value", "Api_token");
  expect(box).toHaveProperty("checked", false);
  await userEvent.selectOptions(within(dialog).getByLabelText("Type"), "Number");
  await userEvent.type(within(dialog).getByLabelText("Value"), "42");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(actions.addVariable).toHaveBeenCalledWith("acme", {
      name: "Api token",
      apiName: "Api_token",
      description: "",
      type: "integer",
      groupId: "g",
      value: "42",
      inTemplates: false,
    }),
  );
  expect((await within(dialog).findByRole("alert")).textContent).toContain("API Name");
  expect(router.refresh).not.toHaveBeenCalled();
});

it("saves only the changed values of a group, with the state they were read in", async () => {
  actions.changeValues.mockResolvedValue({ ok: true, value: null });
  show();
  await userEvent.click(screen.getByRole("button", { name: "Genel grubunun değerlerini düzenle" }));
  const dialog = await screen.findByRole("dialog");
  const rate = within(dialog).getByLabelText("Oran");
  await userEvent.clear(rate);
  await userEvent.type(rate, "20,5");
  await userEvent.click(within(dialog).getByRole("button", { name: "Kaydet" }));
  await waitFor(() =>
    expect(actions.changeValues).toHaveBeenCalledWith("acme", [
      { key: "r", value: "20.5", revision: 3 },
    ]),
  );
  expect(router.refresh).toHaveBeenCalled();
});

it("says what names a variable before it is deleted", async () => {
  actions.loadVariableUses.mockResolvedValue({
    ok: true,
    value: [{ kind: "function", id: "f", name: "Fiyat" }],
  });
  actions.removeVariable.mockResolvedValue({ ok: true, value: null });
  show();
  await userEvent.click(screen.getByRole("button", { name: "Oran için diğer işlemler" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Sil" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(await within(dialog).findByRole("link", { name: "İşlev: Fiyat" })).toBeTruthy();
  await userEvent.click(within(dialog).getByRole("button", { name: "Sil" }));
  expect(actions.removeVariable).toHaveBeenCalledWith("acme", "r");
});
