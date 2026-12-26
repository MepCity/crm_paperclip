import type { LayoutDefinition } from "@crm/core/customization";
import type { FieldDefinition } from "@crm/core/records";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FieldInput } from "@/components/records/form/field-input";
import { LanguageProvider } from "@/i18n/client-provider";
import type { UiLanguage } from "@/i18n/resolve-language";
import { render } from "@/test/render";
import { FieldDialog } from "./field-dialog";
import { type FieldDraft, type FieldKind, newDraft, newOption, withKind } from "./field-draft";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const layout: LayoutDefinition = {
  id: "layout:Leads",
  label: "Standard",
  isDefault: true,
  sections: [{ id: "s1", label: "General", columnCount: 2, columns: [[], []], fields: [] }],
};

function renderDialog({
  language = "tr",
  kind = "picklist",
  options,
  onSave = vi.fn(),
  onClose = vi.fn(),
}: {
  language?: UiLanguage;
  kind?: FieldKind;
  options?: FieldDraft["options"];
  onSave?: () => void;
  onClose?: () => void;
} = {}) {
  const initial: FieldDraft = {
    ...withKind(newDraft("s1", "Leads"), kind),
    label: "Şehir",
    ...(options ? { options } : {}),
  };
  let latest = initial;
  function Harness() {
    const [draft, setDraft] = useState(initial);
    latest = draft;
    return (
      <LanguageProvider language={language}>
        <FieldDialog
          module="Leads"
          draft={draft}
          onChange={setDraft}
          fields={[]}
          layout={layout}
          busy={false}
          failure={null}
          onSave={onSave}
          onRefresh={vi.fn()}
          onClose={onClose}
        />
      </LanguageProvider>
    );
  }
  render(<Harness />);
  return {
    user: userEvent.setup(),
    onSave,
    onClose,
    getDraft: () => latest,
  };
}

function pasteText(target: HTMLElement, text: string) {
  fireEvent.paste(target, {
    clipboardData: {
      getData: () => text,
    },
  });
}

describe("OptionsEditor bulk add, keyboard and 300 options", () => {
  it("bulk adds in Turkish, replaces starter options, skips Turkish-case duplicates, enforces length, and restores focus on Escape and Add", async () => {
    const { user, onClose } = renderDialog({ language: "tr", kind: "picklist" });
    const bulkLink = screen.getByRole("button", { name: "Seçenekleri Toplu Olarak Ekle" });

    // Open with keyboard
    bulkLink.focus();
    await user.keyboard("{Enter}");

    const dialog = screen.getByRole("dialog", { name: "Seçenekleri Toplu Olarak Ekle" });
    const textarea = within(dialog).getByRole("textbox", {
      name: "Her seçeneği yeni bir satıra yazın.",
    });
    expect(document.activeElement).toBe(textarea);
    expect(within(dialog).getByRole("button", { name: "İptal" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Ekle" })).toHaveProperty("disabled", true);

    // Escape closes only the bulk dialog and returns focus to the link.
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Seçenekleri Toplu Olarak Ekle" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Yeni Özel Alan" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(bulkLink);

    // Reopen and refuse an option longer than 120 characters.
    await user.click(bulkLink);
    const bulkDialog = screen.getByRole("dialog", { name: "Seçenekleri Toplu Olarak Ekle" });
    const bulkArea = within(bulkDialog).getByRole("textbox", {
      name: "Her seçeneği yeni bir satıra yazın.",
    });
    fireEvent.change(bulkArea, { target: { value: `Adana\n${"x".repeat(121)}` } });
    await user.click(within(bulkDialog).getByRole("button", { name: "Ekle" }));
    expect(within(bulkDialog).getByRole("alert").textContent).toBe(
      "Her seçenek en fazla 120 karakter olabilir.",
    );

    // Fix text and add: starter empty options are replaced, blanks and duplicates dropped.
    fireEvent.change(bulkArea, {
      target: { value: "  İstanbul \n\n Ankara \n İSTANBUL \n İzmir \n" },
    });
    await user.click(within(bulkDialog).getByRole("button", { name: "Ekle" }));

    expect(screen.queryByRole("dialog", { name: "Seçenekleri Toplu Olarak Ekle" })).toBeNull();
    expect(document.activeElement).toBe(bulkLink);
    expect(screen.getByRole("status").textContent).toBe(
      "3 seçenek eklendi, 1 tekrar eden atlandı.",
    );
    expect(
      screen
        .getAllByRole<HTMLInputElement>("textbox", { name: /^Seçenek \d+$/ })
        .map((el) => el.value),
    ).toEqual(["İstanbul", "Ankara", "İzmir"]);

    // Adding again appends after existing options and reports repeated ones.
    await user.click(bulkLink);
    const again = screen.getByRole("dialog", { name: "Seçenekleri Toplu Olarak Ekle" });
    fireEvent.change(
      within(again).getByRole("textbox", { name: "Her seçeneği yeni bir satıra yazın." }),
      { target: { value: "ankara\nBursa" } },
    );
    await user.click(within(again).getByRole("button", { name: "Ekle" }));
    expect(screen.getByRole("status").textContent).toBe(
      "1 seçenek eklendi, 1 tekrar eden atlandı.",
    );
    expect(
      screen
        .getAllByRole<HTMLInputElement>("textbox", { name: /^Seçenek \d+$/ })
        .map((el) => el.value),
    ).toEqual(["İstanbul", "Ankara", "İzmir", "Bursa"]);
  });

  it("bulk adds in English for multi-select pick list and returns focus on Cancel", async () => {
    const { user } = renderDialog({
      language: "en",
      kind: "multiselectpicklist",
      options: [newOption("North")],
    });
    const bulkLink = screen.getByRole("button", { name: "Add Options in Bulk" });
    await user.click(bulkLink);

    const dialog = screen.getByRole("dialog", { name: "Add Options in Bulk" });
    expect(
      within(dialog).getByRole("textbox", { name: "Enter each option on a new line." }),
    ).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Add Options in Bulk" })).toBeNull();
    expect(document.activeElement).toBe(bulkLink);

    await user.click(bulkLink);
    const openDialog = screen.getByRole("dialog", { name: "Add Options in Bulk" });
    const textarea = within(openDialog).getByRole("textbox", {
      name: "Enter each option on a new line.",
    });
    fireEvent.change(textarea, { target: { value: "north\nSouth\nEast" } });
    await user.click(within(openDialog).getByRole("button", { name: "Add" }));

    expect(document.activeElement).toBe(bulkLink);
    expect(screen.getByRole("status").textContent).toBe("2 added, 1 skipped as repeated.");
    expect(
      screen
        .getAllByRole<HTMLInputElement>("textbox", { name: /^Option \d+$/ })
        .map((el) => el.value),
    ).toEqual(["North", "South", "East"]);
  });

  it("offers bulk add for radio fields while enforcing the 3-option limit", async () => {
    const { user, onSave } = renderDialog({ language: "tr", kind: "radio" });
    const bulkLink = screen.getByRole("button", { name: "Seçenekleri Toplu Olarak Ekle" });
    await user.click(bulkLink);

    const dialog = screen.getByRole("dialog", { name: "Seçenekleri Toplu Olarak Ekle" });
    const textarea = within(dialog).getByRole("textbox", {
      name: "Her seçeneği yeni bir satıra yazın.",
    });

    // 4 options refused in the dialog
    fireEvent.change(textarea, { target: { value: "Evet\nHayır\nBelki\nDiğer" } });
    await user.click(within(dialog).getByRole("button", { name: "Ekle" }));
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "Radyo alanında en fazla 3 seçenek olabilir.",
    );

    // 3 options accepted (replaces 2 untouched starter options)
    fireEvent.change(textarea, { target: { value: "Evet\nHayır\nBelki" } });
    await user.click(within(dialog).getByRole("button", { name: "Ekle" }));
    expect(screen.queryByRole("dialog", { name: "Seçenekleri Toplu Olarak Ekle" })).toBeNull();
    expect(
      screen
        .getAllByRole<HTMLInputElement>("textbox", { name: /^Seçenek \d+$/ })
        .map((el) => el.value),
    ).toEqual(["Evet", "Hayır", "Belki"]);

    // Pressing Enter at the 3-option limit does not submit or exceed 3 options.
    const third = screen.getByRole("textbox", { name: "Seçenek 3" });
    third.focus();
    await user.keyboard("{Enter}");
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getAllByRole("textbox", { name: /^Seçenek \d+$/ })).toHaveLength(3);
    expect(screen.getByRole("alert").textContent).toBe(
      "Radyo alanında en fazla 3 seçenek olabilir.",
    );
  });

  it("adds a new option below on Enter without submitting and handles multi-line paste in place", async () => {
    const { user, onSave } = renderDialog({
      language: "en",
      kind: "picklist",
      options: [newOption("First"), newOption("Last")],
    });
    const first = screen.getByRole("textbox", { name: "Option 1" });
    first.focus();
    await user.keyboard("{Enter}");

    expect(onSave).not.toHaveBeenCalled();
    const second = screen.getByRole("textbox", { name: "Option 2" });
    expect(document.activeElement).toBe(second);
    expect(
      screen
        .getAllByRole<HTMLInputElement>("textbox", { name: /^Option \d+$/ })
        .map((el) => el.value),
    ).toEqual(["First", "", "Last"]);

    // Pasting multiple lines into the empty middle option replaces it in place and skips repeats.
    pasteText(second, "Second\nfirst\nThird");
    expect(
      screen
        .getAllByRole<HTMLInputElement>("textbox", { name: /^Option \d+$/ })
        .map((el) => el.value),
    ).toEqual(["First", "Second", "Third", "Last"]);
    expect(screen.getByRole("status").textContent).toBe("2 added, 1 skipped as repeated.");
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Option 3" }));

    // Pasting multiple lines into a filled option inserts after it.
    pasteText(screen.getByRole("textbox", { name: "Option 1" }), "One-B\nOne-C");
    expect(
      screen
        .getAllByRole<HTMLInputElement>("textbox", { name: /^Option \d+$/ })
        .map((el) => el.value),
    ).toEqual(["First", "One-B", "One-C", "Second", "Third", "Last"]);

    // Pasting a line over 120 characters is refused without changing options.
    pasteText(screen.getByRole("textbox", { name: "Option 1" }), `Valid\n${"z".repeat(121)}`);
    expect(screen.getByRole("alert").textContent).toBe(
      "Each option can be at most 120 characters.",
    );
    expect(screen.getAllByRole("textbox", { name: /^Option \d+$/ })).toHaveLength(6);
  });

  it("offers bulk add inside subform pick list columns", async () => {
    const { user } = renderDialog({ language: "tr", kind: "subform" });
    const columnGroup = screen.getByRole("group", { name: "Alan 1" });
    await user.selectOptions(within(columnGroup).getByLabelText("Veri türü"), "Seçim Listesi");
    await user.click(
      within(columnGroup).getByRole("button", { name: "Seçenekleri Toplu Olarak Ekle" }),
    );
    const bulkDialog = screen.getByRole("dialog", { name: "Seçenekleri Toplu Olarak Ekle" });
    fireEvent.change(
      within(bulkDialog).getByRole("textbox", { name: "Her seçeneği yeni bir satıra yazın." }),
      { target: { value: "Ocak\nŞubat\nMart" } },
    );
    await user.click(within(bulkDialog).getByRole("button", { name: "Ekle" }));
    expect(
      within(columnGroup)
        .getAllByRole<HTMLInputElement>("textbox", { name: /^Seçenek \d+$/ })
        .map((el) => el.value),
    ).toEqual(["Ocak", "Şubat", "Mart"]);
  });

  it("handles 300 options smoothly in the field dialog and in form inputs", async () => {
    const { user } = renderDialog({ language: "tr", kind: "picklist" });
    const bulkLink = screen.getByRole("button", { name: "Seçenekleri Toplu Olarak Ekle" });
    await user.click(bulkLink);
    const bulkDialog = screen.getByRole("dialog", { name: "Seçenekleri Toplu Olarak Ekle" });
    const lines = Array.from({ length: 300 }, (_, i) => `Seçenek ${i + 1}`).join("\n");
    fireEvent.change(
      within(bulkDialog).getByRole("textbox", { name: "Her seçeneği yeni bir satıra yazın." }),
      { target: { value: lines } },
    );
    await user.click(within(bulkDialog).getByRole("button", { name: "Ekle" }));

    const inputs = screen.getAllByRole<HTMLInputElement>("textbox", { name: /^Seçenek \d+$/ });
    expect(inputs).toHaveLength(300);

    // Editing one option in a 300-option dialog stays fast.
    const editStart = performance.now();
    fireEvent.change(inputs[0] as HTMLInputElement, { target: { value: "Adana" } });
    fireEvent.change(inputs[0] as HTMLInputElement, { target: { value: "Adana Merkez" } });
    expect(performance.now() - editStart).toBeLessThan(200);
    expect((screen.getByRole("textbox", { name: "Seçenek 1" }) as HTMLInputElement).value).toBe(
      "Adana Merkez",
    );

    cleanup();

    // Choosing from 300 options in a form (pick list and multi-select) works quickly.
    const picklistOptions = Array.from({ length: 300 }, (_, i) => ({
      displayValue: `İlçe ${i + 1}`,
      storedValue: `ilce_${i + 1}`,
    }));
    const picklistField: FieldDefinition = {
      apiName: "District",
      label: "İlçe",
      dataType: "picklist",
      required: false,
      readOnly: false,
      unique: false,
      massUpdate: true,
      views: { view: true, create: true, edit: true, quickCreate: false },
      picklist: picklistOptions,
    };
    const multiField: FieldDefinition = {
      ...picklistField,
      apiName: "Districts",
      label: "İlçeler",
      dataType: "multiselectpicklist",
      acceptsJsonArray: true,
    };
    function FormHarness() {
      const [single, setSingle] = useState<string | null>(null);
      const [multi, setMulti] = useState<string[] | null>(null);
      return (
        <LanguageProvider language="tr">
          <FieldInput
            field={picklistField}
            value={single}
            searchable
            onChange={(value) => setSingle(value as string | null)}
          />
          <FieldInput
            field={multiField}
            value={multi}
            onChange={(value) => setMulti(value as string[] | null)}
          />
        </LanguageProvider>
      );
    }
    render(<FormHarness />);
    await user.click(screen.getByRole("button", { name: "İlçe" }));
    const search = screen.getByRole("textbox", { name: "Ara" });
    fireEvent.change(search, { target: { value: "ilce 250" } });
    await user.click(screen.getByRole("option", { name: "İlçe 250" }));
    expect(screen.getByRole("button", { name: "İlçe" }).textContent).toContain("İlçe 250");

    await user.click(screen.getByRole("button", { name: "İlçeler" }));
    const multiSearch = screen.getByRole("textbox", { name: "İlçeler içinde ara" });
    fireEvent.change(multiSearch, { target: { value: "ilce 250" } });
    await user.click(screen.getByRole("option", { name: "İlçe 250" }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: /İlçeler/ }).textContent).toContain("İlçe 250");
  });
});
