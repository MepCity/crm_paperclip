import type { FieldDefinition, RecordData } from "@crm/core/records";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { MergeComparison, MergeComparisonHeaderActions } from "./merge-comparison";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const email: FieldDefinition = {
  apiName: "Email",
  label: "Email",
  dataType: "email",
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views: { view: true, create: true, edit: true, quickCreate: true },
};

const records: RecordData[] = [
  { id: "1", fields: { Email: "a@test" } },
  { id: "2", fields: { Email: "b@test" } },
];

test("renders the merge comparison in Turkish", () => {
  render(
    <LanguageProvider language="tr">
      <MergeComparison
        records={records}
        fields={[email]}
        masterId="1"
        fieldChoices={{ Email: "1" }}
        conflictsOnly={false}
        ownerNames={{}}
        format={{ locale: "tr-TR", timeZone: "UTC" }}
        displayNameField="Full_Name"
        onMasterChange={vi.fn()}
        onFieldChoiceChange={vi.fn()}
        onSelectAllFromRecord={vi.fn()}
        onConflictsOnlyChange={vi.fn()}
      />
      <MergeComparisonHeaderActions onCancel={vi.fn()} onMerge={vi.fn()} />
    </LanguageProvider>,
  );
  expect(screen.getByText("Yalnızca Çakışmaları Göster")).toBeTruthy();
  expect(screen.getAllByText("Tümünü Seç")).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Birleştir" })).toBeTruthy();
});
