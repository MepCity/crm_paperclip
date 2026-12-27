import { STANDARD_WEBFORM_MODULES } from "@crm/core/webforms/types";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/i18n/client-provider";
import { ApiProvider } from "@/lib/api/client/provider";
import { render as renderUi } from "@/test/render";
import { WebformsListScreen } from "./webforms-list-screen";

const mockPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}));

const mockFetchWebforms = vi.fn();
const mockFetchAutoResponseRules = vi.fn();
const mockCreateWebform = vi.fn();

vi.mock("./api", () => ({
  fetchWebforms: (...args: unknown[]) => mockFetchWebforms(...args),
  fetchAutoResponseRules: (...args: unknown[]) => mockFetchAutoResponseRules(...args),
  createWebform: (...args: unknown[]) => mockCreateWebform(...args),
  activateWebform: vi.fn(),
  deactivateWebform: vi.fn(),
  deleteWebform: vi.fn(),
  createAutoResponseRule: vi.fn(),
  updateAutoResponseRule: vi.fn(),
  deleteAutoResponseRule: vi.fn(),
  reorderAutoResponseRules: vi.fn(),
}));

const submissions = vi.fn();
vi.mock("@/lib/api/client/fetch", async (original) => ({
  ...(await original<typeof import("@/lib/api/client/fetch")>()),
  apiFetch: (...args: unknown[]) => submissions(...args),
}));
const modules = [
  ...STANDARD_WEBFORM_MODULES.map((apiName) => ({ apiName, hasEmail: true })),
  { apiName: "CustomModule1", label: "Ölçümler", hasEmail: false },
  { apiName: "CustomModule2", label: "Machines", hasEmail: true },
];

const render = (ui: ReactElement, language: "tr" | "en" = "en") => {
  submissions.mockResolvedValue({ submissions: [], total: 0, page: 1, perPage: 20 });
  return renderUi(
    <LanguageProvider language={language}>
      <ApiProvider orgSlug="test-org">{ui}</ApiProvider>
    </LanguageProvider>,
  );
};

describe("WebformsListScreen - Empty State & Dialog Parity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchWebforms.mockResolvedValue({ webforms: [], modules });
    mockFetchAutoResponseRules.mockResolvedValue([]);
    mockCreateWebform.mockResolvedValue({ id: "new-form-123" });
  });

  afterEach(() => {
    cleanup();
  });

  it("renders empty state with a single New Form CTA, help marker, and learn more links", async () => {
    render(<WebformsListScreen orgSlug="test-org" />);

    await waitFor(() => {
      expect(screen.getByTestId("webforms-empty-state")).toBeDefined();
    });

    // Only one New Form CTA button in the empty state (no duplicate in the header)
    const newFormButtons = screen.getAllByTestId("new-form-button");
    expect(newFormButtons).toHaveLength(1);

    // Contextual help marker
    const helpMarker = screen.getByTestId("contextual-help-marker");
    expect(helpMarker).toBeDefined();
    expect(helpMarker.getAttribute("href")).toContain("/settings/webforms/help#what-is-webform");

    // Analytics and A/B test Learn more links
    const analyticsLink = screen.getByTestId("analytics-learn-more");
    expect(analyticsLink).toBeDefined();
    expect(analyticsLink.getAttribute("href")).toContain("/settings/webforms/help#analytics");

    const abTestingLink = screen.getByTestId("ab-testing-learn-more");
    expect(abTestingLink).toBeDefined();
    expect(abTestingLink.getAttribute("href")).toContain("/settings/webforms/help#ab-testing");
  });

  it("gives the module search focus and closes it before the create dialog", async () => {
    const user = userEvent.setup();
    render(<WebformsListScreen orgSlug="test-org" />);
    await user.click(await screen.findByTestId("new-form-button"));
    const trigger = screen.getByTestId("form-module-select");
    await user.click(trigger);
    expect(document.activeElement).toBe(screen.getByTestId("module-search-input"));

    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("module-menu")).toBeNull();
    expect(screen.getByTestId("form-name-input")).toBeTruthy();
    expect(document.activeElement).toBe(trigger);
  });

  it("opens dialog, focuses name input, and enforces Create gating (name + module required)", async () => {
    render(<WebformsListScreen orgSlug="test-org" />);

    await waitFor(() => {
      expect(screen.getByTestId("new-form-button")).toBeDefined();
    });

    fireEvent.click(screen.getByTestId("new-form-button"));

    // Name input is visible
    const nameInput = screen.getByTestId("form-name-input") as HTMLInputElement;
    expect(nameInput).toBeDefined();

    // Dialog initial focus on name input
    await waitFor(() => {
      expect(document.activeElement).toBe(nameInput);
    });

    const createButton = screen.getByTestId("dialog-create-button") as HTMLButtonElement;
    // Gating 1: Initially disabled (name empty, module unselected)
    expect(
      createButton.hasAttribute("disabled") ||
        createButton.getAttribute("aria-disabled") === "true",
    ).toBe(true);

    // Fill name only -> still disabled
    fireEvent.change(nameInput, { target: { value: "Lead Capture Form" } });
    expect(
      createButton.hasAttribute("disabled") ||
        createButton.getAttribute("aria-disabled") === "true",
    ).toBe(true);

    // Module dropdown starts empty with placeholder
    const moduleTrigger = screen.getByTestId("form-module-select");
    expect(moduleTrigger.textContent).toContain("Choose Module");

    // Open module menu
    fireEvent.click(moduleTrigger);
    expect(screen.getByTestId("module-menu")).toBeDefined();

    // Select module Leads
    const leadsOption = screen.getByTestId("module-option-Leads");
    expect(leadsOption).toBeDefined();
    fireEvent.click(leadsOption);

    // Now both name and module are populated -> Create is enabled
    expect(createButton.hasAttribute("disabled")).toBe(false);
    expect(createButton.getAttribute("aria-disabled")).not.toBe("true");

    // Clear name -> becomes disabled again
    fireEvent.change(nameInput, { target: { value: "   " } });
    expect(
      createButton.hasAttribute("disabled") ||
        createButton.getAttribute("aria-disabled") === "true",
    ).toBe(true);

    // Refill name -> enabled again and submit
    fireEvent.change(nameInput, { target: { value: "Lead Capture Form" } });
    expect(createButton.hasAttribute("disabled")).toBe(false);

    fireEvent.click(createButton);

    await waitFor(() => {
      expect(mockCreateWebform).toHaveBeenCalledWith("test-org", {
        name: "Lead Capture Form",
        module: "Leads",
        layout: "Standard Layout",
      });
      expect(mockPush).toHaveBeenCalledWith("/crm/test-org/settings/webforms/new-form-123");
    });
  });

  it.each([
    { language: "en", vendors: "Vendors", search: "mach", custom: "CustomModule2" },
    { language: "tr", vendors: "Tedarikçiler", search: "ölç", custom: "CustomModule1" },
  ] as const)(
    "shows eligible modules in order and searches their labels in $language",
    async ({ language, vendors, search, custom }) => {
      render(<WebformsListScreen orgSlug="test-org" />, language);

      fireEvent.click(await screen.findByTestId("new-form-button"));
      fireEvent.click(screen.getByTestId("form-module-select"));

      expect(screen.getAllByRole("option").map((option) => option.dataset.testid)).toEqual(
        modules.map(({ apiName }) => `module-option-${apiName}`),
      );
      expect(screen.getByTestId("module-option-Vendors").textContent).toBe(vendors);
      expect(screen.queryByTestId("module-option-Accounts")).toBeNull();

      fireEvent.change(screen.getByTestId("module-search-input"), { target: { value: search } });
      expect(screen.getAllByRole("option")).toEqual([
        screen.getByTestId(`module-option-${custom}`),
      ]);
    },
  );

  it("filters the form table by a searchable custom module label", async () => {
    mockFetchWebforms.mockResolvedValue({
      modules,
      webforms: [
        { id: "form-1", name: "Supplier intake", module: "Vendors", status: "draft" },
        { id: "form-2", name: "Machine intake", module: "CustomModule2", status: "draft" },
      ].map((form) => ({ ...form, createdAt: "2026-11-09T00:00:00Z" })),
    });
    render(<WebformsListScreen orgSlug="test-org" />);
    const table = await screen.findByTestId("webforms-table");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /All Modules/ }));
    const list = await screen.findByRole("listbox");
    await user.type(screen.getByRole("textbox", { name: "Search..." }), "machine");
    within(list).getByRole("option", { name: "Machines" }).focus();
    await user.keyboard("{Enter}");
    expect(within(table).getByText("Machine intake")).toBeDefined();
    expect(within(table).queryByText("Supplier intake")).toBeNull();
  });

  it("offers automatic responses only for modules with an email field", async () => {
    render(<WebformsListScreen orgSlug="test-org" initialTab="auto-response-rules" />);
    await waitFor(() => {
      expect((screen.getByTestId("new-rule-button") as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getByTestId("new-rule-button"));
    const select = screen.getByLabelText("Module", { selector: "select" });
    expect(within(select).getByRole("option", { name: "Machines" })).toBeDefined();
    expect(within(select).queryByRole("option", { name: "Ölçümler" })).toBeNull();
  });

  it("renders populated table when webforms exist", async () => {
    mockFetchWebforms.mockResolvedValue({
      modules,
      webforms: [
        {
          id: "form-1",
          name: "Website Contact Form",
          module: "Leads",
          status: "active",
          createdAt: "2026-11-09T00:00:00Z",
        },
      ],
    });

    render(<WebformsListScreen orgSlug="test-org" />);

    await waitFor(() => {
      expect(screen.getByTestId("webforms-table")).toBeDefined();
    });

    expect(screen.queryByTestId("webforms-empty-state")).toBeNull();
    expect(screen.getByText("Website Contact Form")).toBeDefined();
  });
});
