import type { FieldDefinition } from "@crm/core/records";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/render";
import { LeadStatusRibbonSection } from "./lead-status-ribbon-section";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const update = vi.hoisted(() => ({ mutateAsync: vi.fn(), isPending: false }));
vi.mock("@/lib/api/client/hooks", () => ({ useUpdateRecord: () => update }));

const field = {
  apiName: "Lead_Status",
  label: "Lead Status",
  dataType: "picklist",
  required: false,
  readOnly: false,
  massUpdate: true,
  unique: false,
  views: { view: true, create: true, edit: true, quickCreate: false },
  picklist: [
    { storedValue: "Not Contacted", displayValue: "Not Contacted" },
    { storedValue: "Contacted", displayValue: "Contacted" },
  ],
} as unknown as FieldDefinition;

function setup(value: string | null = "Not Contacted", readOnly = false) {
  const onValueChange = vi.fn();
  render(
    <LeadStatusRibbonSection
      module="Leads"
      recordId="lead-1"
      field={field}
      value={value}
      onValueChange={onValueChange}
      readOnly={readOnly}
    />,
  );
  return onValueChange;
}

afterEach(() => {
  cleanup();
  update.mutateAsync.mockReset();
  update.isPending = false;
});

describe("LeadStatusRibbonSection", () => {
  it("shows the current status in a menu button and the other stages as buttons", () => {
    setup("Not Contacted");
    expect(screen.getByRole("button", { name: "Choose lead status" }).textContent).toContain(
      "Not Contacted",
    );
    expect(screen.getByRole("button", { name: "Contacted" })).toBeTruthy();
    expect(document.querySelector('[aria-current="step"]')?.textContent).toContain("Not Contacted");
  });

  it.each([null, "Not Contacted"])("saves a step with one click while %s is set", async (value) => {
    update.mutateAsync.mockResolvedValue({});
    const onValueChange = setup(value);
    fireEvent.click(screen.getByRole("button", { name: "Contacted" }));
    await waitFor(() =>
      expect(update.mutateAsync).toHaveBeenCalledWith({
        id: "lead-1",
        input: { Lead_Status: "Contacted" },
        seen: { Lead_Status: value },
      }),
    );
    expect(onValueChange).toHaveBeenCalledWith("Contacted");
  });

  it("rolls back and shows an alert when saving fails", async () => {
    update.mutateAsync.mockRejectedValue(new Error("boom"));
    const onValueChange = setup(null);
    fireEvent.click(screen.getByRole("button", { name: "Contacted" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Unable to update lead status.");
    expect(onValueChange).toHaveBeenCalledWith(null);
  });

  it("sends one update for two clicks that arrive before the first is saved", async () => {
    let finish = () => {};
    update.mutateAsync.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    setup();
    const step = screen.getByRole("button", { name: "Contacted" });
    fireEvent.click(step);
    fireEvent.click(step);
    expect(update.mutateAsync).toHaveBeenCalledTimes(1);
    finish();
  });

  it("asks before it saves, once, and says why it was refused", async () => {
    const beforeSave = vi.fn().mockRejectedValue(new Error("Closed today."));
    render(
      <LeadStatusRibbonSection
        module="Leads"
        recordId="lead-1"
        field={field}
        value="Not Contacted"
        onValueChange={vi.fn()}
        beforeSave={beforeSave}
      />,
    );
    const step = screen.getByRole("button", { name: "Contacted" });
    fireEvent.click(step);
    fireEvent.click(step);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(beforeSave).toHaveBeenCalledExactlyOnceWith({ Lead_Status: "Contacted" });
    expect(update.mutateAsync).not.toHaveBeenCalled();
  });

  it("offers nothing to a viewer who may not change the status", () => {
    setup("Not Contacted", true);
    for (const button of screen.getAllByRole("button"))
      expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Contacted" }));
    expect(update.mutateAsync).not.toHaveBeenCalled();
  });

  it("does not show an alert initially", () => {
    setup();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
