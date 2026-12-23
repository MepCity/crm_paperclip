// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { CompanyDetailsScreen } from "./company-details-screen";
import { fixtureCompanyDetails, fixtureCompanyDetailsPort } from "./fixture-port";
import type { CompanyDetailsPort } from "./port";

afterEach(cleanup);
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

function Screen(props: { orgSlug: string; port?: CompanyDetailsPort }) {
  return (
    <CompanyDetailsScreen
      timeZone="Europe/Istanbul"
      onSaveTimeZone={async () => ({ status: "success" })}
      {...props}
    />
  );
}

describe("CompanyDetailsScreen", () => {
  it("loads the read-only inventory with contact slots and only the evidenced locale field", async () => {
    render(<Screen orgSlug="demo" />);
    expect(screen.getByRole("status").textContent).toContain("Loading");
    await screen.findByRole("heading", { name: fixtureCompanyDetails.name });
    expect(screen.getAllByRole("term")).toHaveLength(8);
    expect(screen.getByText("Fax")).toBeDefined();
    expect(screen.getByText("Address")).toBeDefined();
    expect(screen.getByText(/\(GMT \+3:00\) Europe\/Istanbul/)).toBeDefined();
    for (const label of [
      "Edit organization details",
      "Edit access URL",
      "Learn More",
      "Get Team User License",
    ]) {
      expect(screen.getByRole("button", { name: label })).toHaveProperty("disabled", true);
    }
    expect(screen.getByRole("link", { name: "Company Details" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(screen.getByRole("link", { name: "Currencies" }).getAttribute("href")).toBe(
      "/crm/demo/settings/currencies",
    );
    expect(screen.getByRole("link", { name: "Fiscal Year" }).getAttribute("href")).toMatch(
      /settings\/fiscal-year$/,
    );
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText("Country")).toBeNull();
    expect(screen.queryByText("Date Format")).toBeNull();
    expect(screen.queryByText("Number Format")).toBeNull();
  });

  it("renders injected read data and copies its access URL without a write port", async () => {
    const user = userEvent.setup();
    const data = {
      ...fixtureCompanyDetails,
      name: "Independent Fixture",
      accessUrl: "https://example.test/local/",
    };
    const readCompanyDetails = vi.fn().mockResolvedValue(data);
    render(
      <Screen
        orgSlug="demo"
        port={{ readCompanyDetails, readOrganizationFormat: async () => null }}
      />,
    );
    await screen.findByRole("heading", { name: data.name });
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await user.click(screen.getByRole("button", { name: "Copy access URL" }));
    expect(writeText).toHaveBeenCalledWith(data.accessUrl);
    expect(await screen.findByText("Access URL copied.")).toBeDefined();
    expect(readCompanyDetails).toHaveBeenCalledTimes(1);
  });

  it("reports a clipboard failure without changing displayed data", async () => {
    const user = userEvent.setup();
    render(<Screen orgSlug="demo" />);
    await screen.findByRole("heading", { name: fixtureCompanyDetails.name });
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("Denied"));
    await user.click(screen.getByRole("button", { name: "Copy access URL" }));
    expect(await screen.findByText("Access URL could not be copied.")).toBeDefined();
    expect(screen.getByText(fixtureCompanyDetails.accessUrl)).toBeDefined();
  });

  it("shows read failures and discards stale results when the port changes", async () => {
    let resolveOld: ((value: typeof fixtureCompanyDetails) => void) | undefined;
    const oldPort: CompanyDetailsPort = {
      readOrganizationFormat: async () => null,
      readCompanyDetails: () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    };
    const failedPort: CompanyDetailsPort = {
      readOrganizationFormat: async () => null,
      readCompanyDetails: async () => {
        throw new Error("Read failed");
      },
    };
    const { rerender } = render(<Screen orgSlug="demo" port={oldPort} />);
    rerender(<Screen orgSlug="demo" port={failedPort} />);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Company details could not be loaded.",
    );
    resolveOld?.(fixtureCompanyDetails);
    await waitFor(() => expect(screen.queryByText(fixtureCompanyDetails.name)).toBeNull());
    rerender(<Screen orgSlug="demo" port={fixtureCompanyDetailsPort} />);
    await screen.findByRole("heading", { name: fixtureCompanyDetails.name });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stores the chosen time zone and keeps the choice open when saving fails", async () => {
    const user = userEvent.setup();
    const onSaveTimeZone = vi
      .fn()
      .mockResolvedValueOnce({ status: "error", message: "No" })
      .mockResolvedValueOnce({ status: "success" });
    render(
      <CompanyDetailsScreen
        orgSlug="demo"
        timeZone="Europe/Istanbul"
        onSaveTimeZone={onSaveTimeZone}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Edit time zone" }));
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Time Zone" }),
      "America/New_York",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("alert");
    expect(refresh).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Edit time zone" });
    expect(onSaveTimeZone).toHaveBeenLastCalledWith("America/New_York");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows the stored organization and saves its details through the server (A6-10)", async () => {
    const user = userEvent.setup();
    const onSaveDetails = vi.fn(async () => ({ status: "success" as const }));
    render(
      <CompanyDetailsScreen
        orgSlug="first"
        timeZone="Europe/Istanbul"
        onSaveTimeZone={async () => ({ status: "success" })}
        details={{
          ...fixtureCompanyDetails,
          name: "First Ltd",
          displayId: "org-1",
          email: null,
          accessUrl: "https://crm.local/crm/first/",
        }}
        onSaveDetails={onSaveDetails}
      />,
    );
    expect(screen.getByRole("heading", { name: "First Ltd" })).toBeDefined();
    expect(screen.queryByText("Example Company")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit organization details" }));
    const name = screen.getByRole("textbox", { name: "Company Name" });
    await user.clear(name);
    await user.type(name, "First Group");
    await user.type(screen.getByRole("textbox", { name: "Email" }), "office@first.example");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(onSaveDetails).toHaveBeenCalledWith(
        expect.objectContaining({ name: "First Group", email: "office@first.example" }),
      ),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("keeps the editor open with the server's field messages", async () => {
    const user = userEvent.setup();
    render(
      <CompanyDetailsScreen
        orgSlug="first"
        timeZone="Europe/Istanbul"
        onSaveTimeZone={async () => ({ status: "success" })}
        details={fixtureCompanyDetails}
        onSaveDetails={async () => ({
          status: "error",
          message: "Check the highlighted fields.",
          fieldErrors: { email: ["Enter a valid email address."] },
        })}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Edit organization details" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter a valid email address.")).toBeDefined();
    expect(screen.getByRole("alert").textContent).toBe("Check the highlighted fields.");
  });
});
