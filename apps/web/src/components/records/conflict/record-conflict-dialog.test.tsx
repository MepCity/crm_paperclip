import { RecordChangedError } from "@crm/core/errors";
import type { FieldDefinition } from "@crm/core/records";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { LanguageProvider } from "@/i18n/client-provider";
import { RecordConflictDialog } from "./record-conflict-dialog";
import { type ConflictAttempt, useRecordConflict } from "./use-record-conflict";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const field = (apiName: string, label: string, dataType: FieldDefinition["dataType"] = "text") => ({
  apiName,
  label,
  dataType,
  readOnly: false,
  required: false,
  massUpdate: false,
  unique: false,
  views: { view: true, create: true, edit: true, quickCreate: false },
});
const fields = [field("Phone", "Phone"), field("Title", "Title")];
const title = "This record changed while you were editing";

test("requires a choice for each field and uses the latest value as the new baseline", async () => {
  const onSave = vi.fn();
  const attempt: ConflictAttempt = {
    input: { Phone: "123", Title: "My title" },
    seen: { Phone: "111", Title: "Original" },
    fields,
    error: new RecordChangedError(
      { Phone: "222", Title: "Current title" },
      "editor",
      "2026-10-04T12:00:00Z",
    ),
  };
  render(
    <RecordConflictDialog
      attempt={attempt}
      ownerNames={{ editor: "Another editor" }}
      onSave={onSave}
      onBack={() => {}}
    />,
  );
  const dialog = screen.getByRole("dialog", { name: title });
  expect(dialog.textContent).toContain("Another editor");
  expect(dialog.textContent).toContain("2026");
  const save = within(dialog).getByRole("button", { name: "Save with my choices" });
  expect(save).toHaveProperty("disabled", true);
  const own = within(dialog).getByRole("radio", { name: "Use your value for Phone" });
  expect(own).toHaveProperty("checked", false);
  const user = userEvent.setup();
  await user.click(own);
  expect(save).toHaveProperty("disabled", true);
  await user.click(within(dialog).getByRole("radio", { name: "Use the current value for Title" }));
  await user.click(save);
  expect(onSave).toHaveBeenCalledWith({
    input: { Phone: "123", Title: "Current title" },
    seen: { Phone: "222", Title: "Current title" },
  });
});

test("shows the Turkish copy, product and differing cells and lets Escape return to editing", async () => {
  const onBack = vi.fn();
  const base = {
    id: "row",
    Product_Name: { module: "Products", id: "product", name: "Sample product" },
    Quantity: 2,
    List_Price: 100,
  };
  const attempt: ConflictAttempt = {
    input: { Quoted_Items: [{ ...base, Quantity: 5, Net_Total: 500 }] },
    seen: { Quoted_Items: [base] },
    fields: [{ ...field("Quoted_Items", "Ürünler", "subform"), productLines: true as const }],
    error: new RecordChangedError({ Quoted_Items: [{ ...base, Quantity: 7, Net_Total: 700 }] }),
  };
  render(
    <LanguageProvider language="tr">
      <RecordConflictDialog attempt={attempt} onSave={() => {}} onBack={onBack} />
    </LanguageProvider>,
  );
  const dialog = screen.getByRole("dialog", { name: "Bu kayıt siz düzenlerken değişti" });
  expect(within(dialog).getByRole("rowheader", { name: "Sample product (satır 1)" })).toBeTruthy();
  expect(dialog.textContent).toContain("Miktar");
  expect(dialog.textContent).not.toContain("700");
  expect(within(dialog).getByRole("button", { name: "Seçimlerimle kaydet" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(within(dialog).getByRole("button", { name: "Düzenlemeye dön" })).toBeTruthy();
  const user = userEvent.setup();
  await user.tab();
  expect(dialog.contains(document.activeElement)).toBe(true);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(onBack).toHaveBeenCalledOnce());
});

test("resolves two lines of the same product independently and merges the other lines", async () => {
  const onSave = vi.fn();
  const line = (id: string, Quantity: number) => ({
    id,
    Product_Name: { module: "Products", id: "product", name: "Sample product" },
    Quantity,
    List_Price: 100,
  });
  const before = [line("a", 1), line("b", 2), line("c", 3), line("d", 4)];
  const mine = [line("a", 5), line("c", 6), line("d", 4)];
  const current = [line("a", 7), line("b", 9), line("c", 3), line("d", 8)];
  render(
    <RecordConflictDialog
      attempt={{
        input: { Quoted_Items: mine },
        seen: { Quoted_Items: before },
        fields: [{ ...field("Quoted_Items", "Products", "subform"), productLines: true as const }],
        error: new RecordChangedError({ Quoted_Items: current }),
      }}
      onBack={() => {}}
      onSave={onSave}
    />,
  );

  const first = within(screen.getByRole("radiogroup", { name: "Sample product (row 1)" }));
  const second = within(screen.getByRole("radiogroup", { name: "Sample product (row 2)" }));
  expect(first.getByText("Quantity · 5")).toBeTruthy();
  expect(first.getByText("Quantity · 7")).toBeTruthy();
  expect(second.getByText("Row removed")).toBeTruthy();
  expect(second.getByText("Quantity · 9")).toBeTruthy();
  const keepMine = first.getByRole("radio", { name: "Use your value for Sample product (row 1)" });
  const keepCurrent = second.getByRole("radio", {
    name: "Use the current value for Sample product (row 2)",
  });
  expect(keepMine).toHaveProperty("checked", false);
  expect(keepCurrent).toHaveProperty("checked", false);
  const save = screen.getByRole("button", { name: "Save with my choices" });
  const user = userEvent.setup();
  await user.click(keepMine);
  expect(save).toHaveProperty("disabled", true);
  await user.click(keepCurrent);
  expect(keepMine).toHaveProperty("checked", true);
  expect(save).toHaveProperty("disabled", false);
  await user.click(save);
  expect(onSave).toHaveBeenCalledWith({
    input: { Quoted_Items: [line("a", 5), line("c", 6), line("d", 8), line("b", 9)] },
    seen: { Quoted_Items: current },
  });
});

test("cancelling keeps the original baseline and a third change requires a fresh choice", async () => {
  const write = vi
    .fn()
    .mockRejectedValueOnce(new RecordChangedError({ Phone: "222" }))
    .mockRejectedValueOnce(new RecordChangedError({ Phone: "222" }))
    .mockRejectedValueOnce(new RecordChangedError({ Phone: "333" }))
    .mockResolvedValueOnce(true);
  function Editor() {
    const conflict = useRecordConflict();
    return (
      <>
        <Button
          onPress={() => void conflict.save({ Phone: "123" }, { Phone: "111" }, fields, write)}
        >
          Edit
        </Button>
        {conflict.dialog}
      </>
    );
  }
  render(<Editor />);
  const user = userEvent.setup();
  const edit = screen.getByRole("button", { name: "Edit" });
  await user.click(edit);
  await user.click(await screen.findByRole("button", { name: "Back to editing" }));
  await user.click(edit);
  await user.click(await screen.findByRole("radio", { name: "Use your value for Phone" }));
  await user.click(screen.getByRole("button", { name: "Save with my choices" }));
  const third = await screen.findByText("333");
  expect(third).toBeTruthy();
  expect(screen.getByRole("button", { name: "Save with my choices" })).toHaveProperty(
    "disabled",
    true,
  );
  await user.click(screen.getByRole("radio", { name: "Use your value for Phone" }));
  await user.click(screen.getByRole("button", { name: "Save with my choices" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(write.mock.calls.map(([, seen]) => seen)).toEqual([
    { Phone: "111" },
    { Phone: "111" },
    { Phone: "222" },
    { Phone: "333" },
  ]);
});
