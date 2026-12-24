import type { MaskableModule } from "@crm/core/masking";
import { type MaskingSettings, NO_MASKING } from "@crm/core/masking/model";
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { FieldMaskingScreen } from "./field-masking-screen";

const { save } = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("./actions", () => ({ saveFieldMasking: save }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const field = (apiName: string, label: string, type: string) => ({ apiName, label, type });
const modules = [
  {
    module: "Leads",
    fields: [
      field("Phone", "Phone", "phone"),
      field("Annual_Revenue", "Annual Revenue", "currency"),
    ],
    copies: [{ from: "Phone", module: "Contacts", to: "Phone" }],
  },
  { module: "Contacts", fields: [field("Phone", "Phone", "phone")], copies: [] },
] as unknown as MaskableModule[];
const profiles = [
  { id: "a", name: "Administrator" },
  { id: "s", name: "Sales" },
];

function show(initial: MaskingSettings = NO_MASKING, language: "en" | "tr" = "en") {
  render(
    <LanguageProvider language={language}>
      <FieldMaskingScreen orgSlug="o" initial={initial} modules={modules} profiles={profiles} />
    </LanguageProvider>,
  );
  return userEvent.setup();
}

describe("the settings of field masks", () => {
  it("masks the last characters of a field for everybody but the chosen profiles", async () => {
    save.mockImplementation(async (_org, input, revision) => ({
      ok: true,
      settings: { ...NO_MASKING, ...input, revision: revision + 1 },
    }));
    const user = show();
    expect(screen.getByText("No field of this module is masked.")).toBeVisible();
    await user.click(screen.getByRole("checkbox", { name: "Mask the fields below" }));
    await user.selectOptions(screen.getByLabelText("Add a field"), "Phone");
    const table = within(screen.getByRole("table"));
    expect(table.getByText(/Contacts: Phone/)).toBeVisible();
    await user.selectOptions(table.getByLabelText("Mask of Phone"), "last");
    const count = table.getByLabelText("Number of masked characters of Phone");
    await user.clear(count);
    await user.type(count, "7");
    expect(table.getByText(/^\+90 555 .*\*{7}$/)).toBeVisible();
    // A conversion would hand the value on, so its target gets the same mask.
    await user.click(table.getByRole("button", { name: "Mask the copies of Phone too" }));
    expect(table.queryByRole("button", { name: "Mask the copies of Phone too" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledWith(
      "o",
      expect.objectContaining({
        enabled: true,
        fields: {
          Leads: { Phone: { style: "last", count: 7, profiles: [] } },
          Contacts: { Phone: { style: "last", count: 7, profiles: [] } },
        },
      }),
      NO_MASKING.revision,
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("shows a refusal by its field and warns of values that leave without a mask", async () => {
    save.mockResolvedValue({
      ok: false,
      message: "Check the fields.",
      fields: { "Leads.Annual_Revenue": ["A layout rule uses it."] },
    });
    const user = show();
    await user.selectOptions(screen.getByLabelText("Add a field"), "Annual_Revenue");
    // A number has only one mask.
    expect(
      within(screen.getByLabelText("Mask of Annual Revenue")).getAllByRole("option"),
    ).toHaveLength(1);
    await user.selectOptions(screen.getByLabelText("API"), "unmasked");
    expect(screen.getByText(/gets the real value/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Leads, Annual Revenue: A layout rule uses it.");
    await user.click(screen.getByRole("button", { name: "Undo changes" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("API")).toHaveValue("permission");
  });

  it("speaks Turkish", () => {
    show(NO_MASKING, "tr");
    expect(screen.getByText("Bu modülde maskeli alan yok.")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Aşağıdaki alanları maskele" })).toBeVisible();
    expect(screen.queryByText(/settings\.fieldMasking/)).toBeNull();
  });
});
