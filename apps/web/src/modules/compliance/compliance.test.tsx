import {
  type ComplianceSettings,
  NO_COMPLIANCE,
  NO_HEALTH,
  NOT_RESTRICTED,
} from "@crm/core/compliance/model";
import { act, cleanup, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { render } from "@/test/render";
import { ComplianceScreen } from "./compliance-screen";
import { useHandover } from "./handover";
import { PrivacySection } from "./privacy-section";
import type { Overview, Privacy } from "./types";

const { router, actions, saveBlob } = vi.hoisted(() => ({
  saveBlob: vi.fn(),
  router: { push: vi.fn(), refresh: vi.fn() },
  actions: {
    saveSettings: vi.fn(),
    saveHealth: vi.fn(),
    loadOverview: vi.fn(),
    loadOverviewRecords: vi.fn(),
    finishRequest: vi.fn(),
    changeBasis: vi.fn(),
    writeConsent: vi.fn(),
    createLink: vi.fn(),
    writeRequest: vi.fn(),
    changeStopped: vi.fn(),
    readPerson: vi.fn(),
    loadErase: vi.fn(),
    erase: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => actions);
vi.mock("@/lib/save-blob", () => ({ saveBlob }));

const on: ComplianceSettings = { ...NO_COMPLIANCE, enabled: true, modules: ["Leads"], revision: 1 };
const field = (apiName: string, label: string) => ({ apiName, label, dataType: "text" }) as never;
const modules = [
  { module: "Leads", fields: [field("Phone", "Phone"), field("City", "City")] },
  { module: "Contacts", fields: [] },
];
const health = { ...NO_HEALTH };
const nobody: Overview = { modules: [], requests: [], erasures: [] };
const inLanguage = (language: "tr" | "en", node: ReactNode) =>
  render(<LanguageProvider language={language}>{node}</LanguageProvider>);
const show = (initial = on, overview = nobody, language: "tr" | "en" = "tr") =>
  inLanguage(
    language,
    <ComplianceScreen
      orgSlug="acme"
      initial={initial}
      modules={modules}
      overview={overview}
      users={{ u: "Ada" }}
      health={health}
      healthFields={[{ module: "Leads", fields: [field("Pulse", "Pulse")] }]}
    />,
  );

beforeEach(() => {
  actions.saveSettings.mockImplementation(async (_org, input, revision) => ({
    ok: true,
    value: { ...input, revision: revision + 1 },
  }));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** Both areas stay mounted, so each has a button of its own. */
const saveButton = (area: string, name: string) =>
  within(screen.getByRole("tabpanel", { name: area })).getByRole("button", { name });

describe("settings", () => {
  it("explains itself while off and turns on for the usual modules", async () => {
    show(NO_COMPLIANCE);
    const section = screen.getByRole("region", { name: "Uyumluluk Ayarları" });
    const tablist = within(section).getByRole("tablist");
    expect(screen.queryByRole("heading", { name: "Uyumluluk Ayarları" })).toBeNull();
    const intro = screen.getByText(/KVKK ve GDPR/);
    const heading = screen.getByRole("heading", { name: "GDPR Uyumluluğu ayarlarını etkinleştir" });
    expect(tablist.compareDocumentPosition(intro) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(intro.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section.querySelectorAll("[data-illustration]")).toHaveLength(3);
    expect(screen.getByRole("heading", { name: "Veri Toplama" })).toBeDefined();
    const enable = screen.getByRole("button", { name: "GDPR Uyumluluğunu Etkinleştir" });
    expect(enable.className).toContain("bg-success");
    expect(enable.parentElement?.className).toContain("items-center");
    await userEvent.click(enable);
    expect(actions.saveSettings).toHaveBeenCalledWith(
      "acme",
      expect.objectContaining({ enabled: true, modules: ["Leads", "Contacts", "Vendors"] }),
      0,
    );
    expect(await screen.findByRole("tab", { name: "İzin Formu" })).toBeDefined();
  });

  it("marks fields and limits a way out", async () => {
    show(on, nobody, "en");
    await userEvent.click(screen.getByRole("tab", { name: "Preferences" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Kind of Phone" }), [
      "sensitive",
    ]);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Export to files" }), [
      "sensitive",
    ]);
    expect(screen.getByText("1 of 30 fields marked")).toBeDefined();
    await userEvent.click(saveButton("GDPR Compliance", "Save"));
    expect(actions.saveSettings.mock.calls[0]?.[1]).toMatchObject({
      fields: { Leads: { Phone: "sensitive" } },
      limits: { export: "sensitive", api: "none" },
    });
    expect(await screen.findByText("The settings were saved.")).toBeDefined();
  });

  it("says in words which part was refused", async () => {
    actions.saveSettings.mockResolvedValue({
      ok: false,
      message: null,
      fields: { "forms.tr.purpose": ["required"] },
    });
    show();
    await userEvent.click(screen.getByRole("tab", { name: "İzin Formu" }));
    await userEvent.clear(screen.getByRole("textbox", { name: /işlenme amacı/ }));
    await userEvent.click(saveButton("GDPR Uyumluluğu", "Kaydet"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Türkçe, Verilerin işlenme amacı: Boş bırakılamaz.",
    );
  });

  it("opens the records behind a number and finishes a request", async () => {
    const zero = <T extends string>(...keys: T[]) =>
      Object.fromEntries(keys.map((key) => [key, 0])) as Record<T, number>;
    const overview = {
      modules: [
        {
          module: "Leads",
          records: 3,
          stopped: 0,
          bases: { ...zero("not_applicable"), consent: 2 },
          consents: { pending: 2 },
        },
      ],
      requests: [
        {
          id: "7",
          module: "Leads",
          recordId: "9",
          name: "Zeynep",
          type: "export",
          via: "link",
          note: "Lütfen",
          status: "open",
          createdBy: null,
          createdAt: "2026-12-01T09:00:00.000Z",
          closedBy: null,
          closedAt: null,
        },
      ],
      erasures: [],
    } as unknown as Overview;
    actions.loadOverviewRecords.mockResolvedValue({
      ok: true,
      value: { total: 2, records: [{ id: "9", name: "Zeynep" }] },
    });
    actions.finishRequest.mockResolvedValue({ ok: true, value: null });
    actions.loadOverview.mockResolvedValue({ ok: true, value: { ...overview, requests: [] } });
    show(on, overview);
    await userEvent.click(screen.getByRole("button", { name: /Açık rıza \(onay\), 2/ }));
    expect(actions.loadOverviewRecords).toHaveBeenCalledWith("acme", "Leads", { basis: "consent" });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("2 kaydın ilk 1 tanesi gösteriliyor.")).toBeDefined();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Tamamlandı" }));
    expect(await screen.findByText("Açık talep yok.")).toBeDefined();
  });
});

describe("health data", () => {
  it.each([
    ["tr", "HIPAA Uyumluluğu", "Sağlık verisi ayarlarını etkinleştir", "Dışa aktarmayı kısıtla"],
    ["en", "HIPAA Compliance", "Enable health data settings", "Restrict export"],
  ] as const)("has its limits ready only once it is on (%s)", async (language, tab, main, one) => {
    actions.saveHealth.mockImplementation(async (_org, input, revision) => ({
      ok: true,
      value: { ...input, revision: revision + 1 },
    }));
    // It does not need the rest of the area.
    show(NO_COMPLIANCE, nobody, language);
    await userEvent.click(screen.getByRole("tab", { name: tab }));
    const limits = () => screen.getAllByRole<HTMLInputElement>("switch").slice(1);
    expect(limits()).toHaveLength(4);
    expect(limits().every(({ disabled, checked }) => disabled && !checked)).toBe(true);
    const save = screen.getByRole("button", { name: language === "tr" ? "Kaydet" : "Save" });
    expect(save.hasAttribute("disabled")).toBe(true);
    await userEvent.click(screen.getByRole("switch", { name: main }));
    await userEvent.click(screen.getByRole("switch", { name: one }));
    await userEvent.click(save);
    expect(actions.saveHealth).toHaveBeenCalledWith(
      "acme",
      { enabled: true, ownApps: false, thirdParty: false, api: false, export: true },
      0,
    );
    expect(save.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/Pulse/)).toBeDefined();
  });
});

const privacy: Privacy = {
  source: "webform",
  normal: 2,
  sensitive: 1,
  basis: "consent",
  note: "",
  stopped: null,
  consent: {
    state: "pending",
    expiresAt: null,
    givenOn: null,
    method: null,
    channels: [],
    shared: true,
  },
  restricted: NOT_RESTRICTED,
  requests: [],
  history: [
    {
      id: "1",
      kind: "basis",
      detail: { from: "not_applicable", to: "consent" },
      actorId: "u",
      at: "2026-12-01T09:00:00.000Z",
    },
  ],
  manages: true,
};
const onChanged = vi.fn();
const section = (value: Privacy) =>
  inLanguage(
    "tr",
    <PrivacySection
      orgSlug="acme"
      module="Leads"
      recordId="9"
      privacy={value}
      editHref="/edit"
      listHref="/list"
      users={{ u: "Ada" }}
      onChanged={onChanged}
    />,
  );

describe("the section on a record", () => {
  it("shows where the person stands and leaves administration to its managers", () => {
    section({ ...privacy, manages: false });
    expect(screen.getByText("Web formu")).toBeDefined();
    expect(screen.getByText("1 hassas, 2 kişisel")).toBeDefined();
    expect(screen.getByText("Dayanak değişti: Belirlenmedi → Açık rıza (onay)")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Kişiyi Sil" })).toBeNull();
    expect(screen.queryByRole("button", { name: "İşlemeye Kapat" })).toBeNull();
  });

  it("makes a link to copy and says that nothing is sent", async () => {
    actions.createLink.mockResolvedValue({
      ok: true,
      value: { url: "https://crm.example.test/privacy/abc", expiresAt: "2027-01-01T09:00:00.000Z" },
    });
    section(privacy);
    await userEvent.click(screen.getByRole("button", { name: "Onay Bağlantısı Oluştur" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/e-posta sağlayıcısı yok/)).toBeDefined();
    await userEvent.click(within(dialog).getByRole("button", { name: "Bağlantı Oluştur" }));
    expect(await screen.findByDisplayValue("https://crm.example.test/privacy/abc")).toBeDefined();
  });

  it("erases only after the list was seen and confirmed", async () => {
    actions.loadErase.mockResolvedValue({
      ok: true,
      value: {
        people: [
          { module: "Leads", id: "9", name: "Zeynep", deleted: false },
          { module: "Contacts", id: "4", name: "Zeynep", deleted: true },
        ],
        activities: 3,
        canBlock: true,
      },
    });
    actions.erase.mockResolvedValue({
      ok: true,
      value: {
        records: 2,
        notes: 1,
        attachments: 0,
        unlinked: 3,
        filesLeft: 0,
        mentions: [{ module: "Tasks", id: "5", name: "Zeynep’i ara" }],
      },
    });
    section(privacy);
    await userEvent.click(screen.getByRole("button", { name: "Kişiyi Sil" }));
    const button = await screen.findByRole("button", { name: "Kalıcı Olarak Sil" });
    expect(screen.getByText(/geri dönüşüm kutusunda\)/)).toBeDefined();
    expect(button.hasAttribute("disabled")).toBe(true);
    await userEvent.click(screen.getByRole("checkbox", { name: /geri alınamayacağını/ }));
    await userEvent.click(button);
    expect(actions.erase).toHaveBeenCalledWith("acme", "Leads", "9", { block: true, expected: 2 });
    expect(await screen.findByRole("link", { name: "Zeynep’i ara" })).toBeDefined();
    // The button that had the focus is gone; the dialog takes the focus back a moment later.
    await waitFor(() =>
      expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/list"));
  });
});

it("downloads decimal formula values in the original ungrouped CSV format", async () => {
  actions.readPerson.mockResolvedValue({
    ok: true,
    value: [
      {
        module: "Leads",
        fields: [
          {
            apiName: "Computed",
            label: "Computed",
            dataType: "double",
            formula: { expression: "81250", blank: "zero" },
          },
        ],
        values: { Computed: 81250 },
      },
    ],
  });
  const { result } = renderHook(() => useHandover("acme", {}));
  await act(async () => {
    await result.current("Leads", "record", "export");
  });
  expect(saveBlob).toHaveBeenCalledOnce();
  const file = saveBlob.mock.calls[0]?.[0] as Blob;
  const contents = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsText(file);
  });
  expect(contents.trimEnd().endsWith(",Computed,81250")).toBe(true);
});
