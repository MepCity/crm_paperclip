// @vitest-environment jsdom
import type { CustomizationField, LayoutDefinition } from "@crm/core/customization";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { LayoutEditor } from "./layout-editor";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const email: CustomizationField = {
  id: "field:Email",
  apiName: "Email",
  label: "Email",
  dataType: "email",
  required: true,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views: { view: true, create: true, edit: true, quickCreate: true },
  lifecycle: "active",
};

const layout: LayoutDefinition = {
  id: "layout:standard",
  label: "",
  isDefault: true,
  sections: [],
};

test("renders the layout editor in Turkish", () => {
  render(
    <LanguageProvider language="tr">
      <LayoutEditor
        orgSlug="acme"
        module="Leads"
        initialLayout={layout}
        fields={[email]}
        initialRevision="v1:0"
        onCancel={vi.fn()}
      />
    </LanguageProvider>,
  );
  expect(screen.getByRole("heading", { name: "Standart Düzeni" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Düzeni Kaydet" })).toBeTruthy();
  expect(screen.getByText("Kullanılabilir Alanlar")).toBeTruthy();
});
