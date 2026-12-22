import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { dualAddressFormRules, dualAddressModuleMetadata } from "./dual-address-form-fixture";
import { RecordFormScreen } from "./record-form-screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

function renderForm(language: "en" | "tr") {
  const ctx = {
    orgId: `label-lines-${language}`,
    orgSlug: `label-lines-${language}`,
    orgName: "Label Lines",
    userId: "form-author",
    role: "admin" as const,
  };
  const service = createClientRecordService(
    createFixtureRecordService(ctx, { listMemberIds: async () => [ctx.userId] }),
    {
      listUsers: async () => [{ userId: ctx.userId, name: "Form Author", email: "a@example.test" }],
    },
  );
  const originalGetModule = service.getModule.bind(service);
  service.getModule = async (moduleName) =>
    moduleName === dualAddressModuleMetadata.apiName
      ? dualAddressModuleMetadata
      : originalGetModule(moduleName);
  const wrap = (children: ReactNode) => (
    <LanguageProvider language={language}>{children}</LanguageProvider>
  );
  render(
    wrap(
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        <RecordFormScreen
          config={{
            module: dualAddressModuleMetadata.apiName,
            rules: dualAddressFormRules,
            paths: { detail: () => "detail", create: "create", cancel: "cancel" },
            navigate: vi.fn(),
          }}
          currentUserId={ctx.userId}
        />
      </ApiProvider>,
    ),
  );
}

test("keeps the stacked English building label lines in English", async () => {
  renderForm("en");
  expect((await screen.findAllByText("Apartment Name")).length).toBeGreaterThan(0);
});

test("shows no English building label lines in the Turkish form", async () => {
  renderForm("tr");
  await screen.findAllByRole("textbox");
  expect(screen.queryAllByText("Apartment Name")).toHaveLength(0);
  expect(screen.queryAllByText("Flat / House No./")).toHaveLength(0);
});
