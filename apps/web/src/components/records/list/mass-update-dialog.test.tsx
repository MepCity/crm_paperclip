import { addTestFields, fieldBase } from "@crm/core/customization/test-fields";
import { ValidationError } from "@crm/core/errors";
import type { FieldDefinition } from "@crm/core/records";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { MassUpdateDialog } from "./mass-update-dialog";
import { massUpdateFieldsInLayoutOrder } from "./mass-update-fields";

const ctx = {
  orgId: "org-1",
  orgSlug: "org-1",
  orgName: "Org",
  userId: "user-1",
  role: "admin" as const,
};

let fields: FieldDefinition[];
let leadSource: FieldDefinition;

beforeAll(async () => {
  const metadata = await createFixtureRecordService(ctx).getModule("Leads");
  fields = massUpdateFieldsInLayoutOrder(metadata);
  const found = fields.find((field) => field.apiName === "Lead_Source");
  if (!found) throw new Error("Expected Lead_Source in mass update fields.");
  leadSource = found;
});

function wrapper(service: ReturnType<typeof createClientRecordService>) {
  return function Provider({ children }: { children: ReactNode }) {
    return (
      <ApiProvider orgSlug={ctx.orgSlug} service={service}>
        {children}
      </ApiProvider>
    );
  };
}

afterEach(() => {
  fireEvent.keyDown(document, { key: "Escape", code: "Escape" });
  cleanup();
  vi.restoreAllMocks();
});

describe("MassUpdateDialog", () => {
  it("lists only mass-update fields and keeps Update disabled until a field is chosen", async () => {
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    render(
      <MassUpdateDialog
        isOpen
        onOpenChange={() => {}}
        module="Leads"
        recordIds={["a", "b"]}
        fields={fields}
        onSuccess={() => {}}
      />,
      { wrapper: wrapper(service) },
    );
    expect(screen.getByRole("heading", { name: "Mass Update" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Update" }).getAttribute("data-disabled")).toBe(
      "true",
    );
    expect(document.querySelector("[data-part=value-placeholder]")).toBeTruthy();
  });

  it("opens with focus on Cancel when nothing was clicked", async () => {
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    render(
      <MassUpdateDialog
        isOpen
        onOpenChange={() => {}}
        module="Leads"
        recordIds={["a", "b"]}
        fields={fields}
        onSuccess={() => {}}
      />,
      { wrapper: wrapper(service) },
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  });

  it("keeps an open field choice through the focus the dialog claims on opening", async () => {
    const originalFrame = window.requestAnimationFrame;
    // A loaded machine can deliver the dialog's opening frame only after the choice list is
    // already up; that late focus move used to close the list the user had just opened.
    window.requestAnimationFrame = (callback: FrameRequestCallback) => {
      setTimeout(() => callback(performance.now()), 200);
      return 0;
    };
    try {
      const records = createFixtureRecordService(ctx);
      const service = createClientRecordService(records, {
        listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
      });
      const user = userEvent.setup();
      render(
        <MassUpdateDialog
          isOpen
          onOpenChange={() => {}}
          module="Leads"
          recordIds={["a", "b"]}
          fields={fields}
          onSuccess={() => {}}
        />,
        { wrapper: wrapper(service) },
      );
      await user.click(screen.getByRole("button", { name: "Field" }));
      const list = await screen.findByRole("listbox", { name: "Field choices" });
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(screen.getByRole("listbox", { name: "Field choices" })).toBe(list);
      await user.click(screen.getByRole("option", { name: leadSource.label }));
      expect(screen.getByRole("button", { name: leadSource.label })).toBeTruthy();
    } finally {
      window.requestAnimationFrame = originalFrame;
    }
  });

  it("shows field input after selection and calls massUpdate on success", async () => {
    const records = createFixtureRecordService(ctx);
    const massSpy = vi.spyOn(records, "massUpdate");
    const view = await records.getView("Leads", "all-leads");
    const list = await records.list("Leads", {
      viewId: "all-leads",
      page: 1,
      perPage: 10,
      fields: [...view.columns],
    });
    const ids = list.records.slice(0, 2).map((record) => record.id);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const onSuccess = vi.fn();
    const user = userEvent.setup();
    render(
      <MassUpdateDialog
        isOpen
        onOpenChange={() => {}}
        module="Leads"
        recordIds={ids}
        fields={fields}
        onSuccess={onSuccess}
      />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })),
    );
    await user.click(screen.getByRole("button", { name: "Field" }));
    await user.click(await screen.findByRole("option", { name: leadSource.label }));
    expect(screen.getByRole("button", { name: "Update" }).getAttribute("data-disabled")).toBeNull();
    await user.click(screen.getByRole("button", { name: leadSource.label }));
    await user.click(await screen.findByRole("option", { name: "Advertisement" }));
    await user.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => {
      expect(massSpy).toHaveBeenCalledWith("Leads", ids, { Lead_Source: "Advertisement" });
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("shows required message for empty required field", async () => {
    const requiredField = fields.find((field) => field.required);
    if (!requiredField) return;
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(
      <MassUpdateDialog
        isOpen
        onOpenChange={() => {}}
        module="Leads"
        recordIds={["x"]}
        fields={fields}
        onSuccess={() => {}}
      />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })),
    );
    await user.click(screen.getByRole("button", { name: "Field" }));
    await user.click(await screen.findByRole("option", { name: requiredField.label }));
    await user.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => {
      expect(screen.getByText(`${requiredField.label} cannot be empty.`)).toBeTruthy();
    });
  });

  it("clears a text field that may be empty", async () => {
    const titleField = fields.find((field) => !field.required && field.dataType === "text");
    if (!titleField) throw new Error("Expected non-required text field");
    const records = createFixtureRecordService(ctx);
    const massSpy = vi.spyOn(records, "massUpdate");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(
      <MassUpdateDialog
        isOpen
        onOpenChange={() => {}}
        module="Leads"
        recordIds={["a", "b"]}
        fields={fields}
        onSuccess={() => {}}
      />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })),
    );
    await user.click(screen.getByRole("button", { name: "Field" }));
    await user.click(await screen.findByRole("option", { name: titleField.label }));
    await user.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() =>
      expect(massSpy).toHaveBeenCalledWith("Leads", ["a", "b"], { [titleField.apiName]: null }),
    );
  });

  it("does not send lookup text that names no record", async () => {
    const lookup: FieldDefinition = {
      ...leadSource,
      apiName: "Campaign_Source",
      label: "Campaign Source",
      dataType: "lookup",
      lookup: { module: "Campaigns" },
      picklist: undefined,
    };
    const records = createFixtureRecordService(ctx);
    const massSpy = vi.spyOn(records, "massUpdate");
    const user = userEvent.setup();
    render(
      <MassUpdateDialog
        isOpen
        onOpenChange={() => {}}
        module="Deals"
        recordIds={["a"]}
        fields={[lookup]}
        onSuccess={() => {}}
      />,
      { wrapper: wrapper(createClientRecordService(records, { listUsers: async () => [] })) },
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })),
    );
    await user.click(screen.getByRole("button", { name: "Field" }));
    await user.click(await screen.findByRole("option", { name: "Campaign Source" }));
    await user.type(screen.getByRole("textbox", { name: "Campaign Source" }), "No such campaign");
    await user.click(screen.getByRole("button", { name: "Update" }));
    expect(await screen.findByText(/No matching record for "No such campaign"/)).toBeTruthy();
    expect(massSpy).not.toHaveBeenCalled();
  });

  it("clears a picklist left at -None-", async () => {
    const records = createFixtureRecordService(ctx);
    const massSpy = vi.spyOn(records, "massUpdate");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(
      <MassUpdateDialog
        isOpen
        onOpenChange={() => {}}
        module="Leads"
        recordIds={["a", "b"]}
        fields={fields}
        onSuccess={() => {}}
      />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })),
    );
    await user.click(screen.getByRole("button", { name: "Field" }));
    await user.click(await screen.findByRole("option", { name: leadSource.label }));
    await user.click(screen.getByRole("button", { name: leadSource.label }));
    await user.click(await screen.findByRole("option", { name: "-None-" }));
    await user.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() =>
      expect(massSpy).toHaveBeenCalledWith("Leads", ["a", "b"], { [leadSource.apiName]: null }),
    );
  });

  it("calls massUpdate with false when boolean field is submitted untouched", async () => {
    const booleanField = fields.find((field) => field.dataType === "boolean");
    if (!booleanField) throw new Error("Expected boolean field");
    const records = createFixtureRecordService(ctx);
    const massSpy = vi.spyOn(records, "massUpdate");
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(
      <MassUpdateDialog
        isOpen
        onOpenChange={() => {}}
        module="Leads"
        recordIds={["a", "b"]}
        fields={fields}
        onSuccess={() => {}}
      />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })),
    );
    await user.click(screen.getByRole("button", { name: "Field" }));
    await user.click(await screen.findByRole("option", { name: booleanField.label }));
    await user.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => {
      expect(massSpy).toHaveBeenCalledWith("Leads", ["a", "b"], {
        [booleanField.apiName]: false,
      });
    });
  });

  it("shows validation error from the server on the field input", async () => {
    const records = createFixtureRecordService(ctx);
    vi.spyOn(records, "massUpdate").mockRejectedValue(
      new ValidationError({ Lead_Source: ["Invalid lead source."] }),
    );
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(
      <MassUpdateDialog
        isOpen
        onOpenChange={() => {}}
        module="Leads"
        recordIds={["a"]}
        fields={fields}
        onSuccess={() => {}}
      />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })),
    );
    await user.click(screen.getByRole("button", { name: "Field" }));
    await user.click(await screen.findByRole("option", { name: leadSource.label }));
    await user.click(screen.getByRole("button", { name: leadSource.label }));
    await user.click(await screen.findByRole("option", { name: "Advertisement" }));
    await user.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => {
      expect(screen.getByText("Invalid lead source.")).toBeTruthy();
    });
  });

  it("shows a long general error above the actions without clipping action buttons", async () => {
    const longMessage =
      "The selected records could not be updated because one or more values conflict with validation rules enforced by the organization.";
    const records = createFixtureRecordService(ctx);
    vi.spyOn(records, "massUpdate").mockRejectedValue(new Error(longMessage));
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(
      <MassUpdateDialog
        isOpen
        onOpenChange={() => {}}
        module="Leads"
        recordIds={["a"]}
        fields={fields}
        onSuccess={() => {}}
      />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })),
    );
    await user.click(screen.getByRole("button", { name: "Field" }));
    await user.click(await screen.findByRole("option", { name: leadSource.label }));
    await user.click(screen.getByRole("button", { name: leadSource.label }));
    await user.click(await screen.findByRole("option", { name: "Advertisement" }));
    await user.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(longMessage);
    });
    const panel = document.querySelector(".mass-update-modal-panel");
    const update = screen.getByRole("button", { name: "Update" });
    expect(panel).toBeTruthy();
    const panelBottom = panel?.getBoundingClientRect().bottom ?? 0;
    const updateBottom = update.getBoundingClientRect().bottom;
    expect(updateBottom).toBeLessThanOrEqual(panelBottom);
  });

  it("shows a general error above the actions when mutation fails", async () => {
    const records = createFixtureRecordService(ctx);
    vi.spyOn(records, "massUpdate").mockRejectedValue(new Error("Network failed."));
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    render(
      <MassUpdateDialog
        isOpen
        onOpenChange={() => {}}
        module="Leads"
        recordIds={["a"]}
        fields={fields}
        onSuccess={() => {}}
      />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })),
    );
    await user.click(screen.getByRole("button", { name: "Field" }));
    await user.click(await screen.findByRole("option", { name: leadSource.label }));
    await user.click(screen.getByRole("button", { name: leadSource.label }));
    await user.click(await screen.findByRole("option", { name: "Advertisement" }));
    await user.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Network failed.");
    });
  });

  it("offers only values of a dependent field that fit every chosen record", async () => {
    const records = createFixtureRecordService(ctx);
    const service = createClientRecordService(records, {
      listUsers: async () => [{ userId: ctx.userId, name: "User", email: "u@example.test" }],
    });
    const user = userEvent.setup();
    const [first, second, third] = (leadSource.picklist ?? [])
      .map(({ storedValue }) => storedValue)
      .filter((value) => value !== "-None-") as [string, string, string];
    render(
      <MassUpdateDialog
        isOpen
        onOpenChange={() => {}}
        module="Leads"
        recordIds={["a", "b"]}
        fields={fields}
        records={[{ fields: { Rating: "Hot" } }, { fields: { Rating: "Cold" } }]}
        dependencies={[
          {
            parent: "Rating",
            child: "Lead_Source",
            values: { Hot: [first, second], Cold: [second, third] },
          },
        ]}
        onSuccess={() => {}}
      />,
      { wrapper: wrapper(service) },
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })),
    );
    await user.click(screen.getByRole("button", { name: "Field" }));
    await user.click(await screen.findByRole("option", { name: leadSource.label }));
    await user.click(screen.getByRole("button", { name: leadSource.label }));
    const offered = (await screen.findAllByRole("option")).map(({ textContent }) => textContent);
    const label = (value: string) =>
      leadSource.picklist?.find(({ storedValue }) => storedValue === value)?.displayValue;
    expect(offered).toContain(label(second));
    expect(offered).not.toContain(label(first));
    expect(offered).not.toContain(label(third));
  });
});

it("names the duplicate field in a mass update and focuses the value that was refused", async () => {
  const context = { ...ctx, orgId: "mass-update-unique" };
  const records = createFixtureRecordService(context);
  await addTestFields(context, "Leads", [
    {
      ...fieldBase,
      apiName: "External_Key",
      label: "External code",
      dataType: "text",
      unique: true,
      maxLength: 20,
    },
  ]);
  await records.create("Leads", { Last_Name: "First", Company: "Example", External_Key: "taken" });
  const target = await records.create("Leads", {
    Last_Name: "Second",
    Company: "Example",
    External_Key: "free",
  });
  const service = createClientRecordService(records, { listUsers: async () => [] });
  const onSuccess = vi.fn();
  render(
    <MassUpdateDialog
      isOpen
      onOpenChange={() => {}}
      module="Leads"
      recordIds={[target.id]}
      fields={massUpdateFieldsInLayoutOrder(await records.getModule("Leads"))}
      onSuccess={onSuccess}
    />,
    { wrapper: wrapper(service) },
  );

  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Field" }));
  await user.click(await screen.findByRole("option", { name: "External code" }));
  const value = screen.getByRole("textbox", { name: "External code" });
  await user.type(value, "taken");
  await user.click(screen.getByRole("button", { name: "Update" }));
  expect(await screen.findByText("External code: This value is already in use.")).toBeDefined();
  expect(screen.getByText("External code is already in use.")).toBeDefined();
  await waitFor(() => expect(document.activeElement).toBe(value));
  expect(onSuccess).not.toHaveBeenCalled();
  expect((await records.get("Leads", target.id)).fields.External_Key).toBe("free");
});
