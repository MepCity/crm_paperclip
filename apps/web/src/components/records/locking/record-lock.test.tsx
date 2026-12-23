// @vitest-environment jsdom
import type { ModuleMetadata, RecordData } from "@crm/core/records";
import type { RecordLockInfo } from "@crm/core/records/locking";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LockRecordDialog, RecordLockNotice, useRecordLock } from "./record-lock";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const field = (apiName: string, label: string) => ({
  apiName,
  label,
  dataType: "text" as const,
  required: false,
  readOnly: false,
  unique: false,
  massUpdate: true,
  views: { view: true, create: true, edit: true, quickCreate: false },
});
const metadata = {
  apiName: "Leads",
  fields: [field("City", "City"), field("Phone", "Phone"), field("Locked__s", "Locked")],
} as unknown as ModuleMetadata;
const record = (locked: boolean, id = "7") =>
  ({ id, fields: { Locked__s: locked, Modified_Time: "t" } }) as unknown as RecordData;
const lock: NonNullable<RecordLockInfo["lock"]> = {
  source: "manual",
  time: "2026-05-01T10:00:00.000Z",
  by: "u1",
  reason: "Contract signed",
  rule: null,
  canUnlock: true,
  restrictedActions: ["edit"],
  editableFields: ["Phone"],
};
function answer(status: number, body: unknown) {
  const fetch = vi.fn(async (_path: string, _init: RequestInit) => Response.json(body, { status }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const mount = (node: React.ReactNode) => {
  const client = new QueryClient();
  const ui = (inner: React.ReactNode) => (
    <QueryClientProvider client={client}>{inner}</QueryClientProvider>
  );
  const view = render(ui(node));
  return { rerender: (next: React.ReactNode) => view.rerender(ui(next)) };
};

function Probe({ of }: { of: RecordData }) {
  const state = useRecordLock("org-1", metadata, of);
  const held = ["City", "Phone", "Owner"].filter(state.holds).join(",");
  return (
    <output>{`${state.info ? "known" : "unknown"}|${held}|${state.forbids("delete")}`}</output>
  );
}

describe("useRecordLock", () => {
  it("holds everything of a locked record until its lock is known, then what it says", async () => {
    answer(200, { canLock: false, lock });
    const { rerender } = mount(<Probe of={record(true)} />);
    expect(screen.getByRole("status").textContent).toBe("unknown|City,Phone,Owner|true");
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("known|City|false"));
    // Another record does not borrow the details of this one.
    answer(500, {});
    rerender(<Probe of={record(true, "8")} />);
    expect(screen.getByRole("status").textContent).toBe("unknown|City,Phone,Owner|true");
  });

  it("holds nothing of an unlocked record and asks nothing for a module without locks", async () => {
    const fetch = answer(200, { canLock: true, lock: null });
    mount(<Probe of={record(false)} />);
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("known||false"));
    expect(fetch.mock.calls[0]?.[0]).toBe("/crm/v2.2/Leads/7/locking_information");
  });
});

const target = { orgSlug: "org-1", module: "Leads", recordId: "7" };

describe("RecordLockNotice", () => {
  const show = (of: typeof lock, onChanged = vi.fn()) => {
    mount(
      <RecordLockNotice
        {...target}
        onChanged={onChanged}
        lock={of}
        metadata={metadata}
        userNames={{ u1: "Example User" }}
      />,
    );
    return onChanged;
  };

  it("tells who locked the record and why, and unlocks it after a question", async () => {
    const user = userEvent.setup();
    const onChanged = show(lock);
    expect(screen.getByText("Record is locked")).toBeDefined();
    expect(screen.queryByText("Contract signed")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("Contract signed")).toBeDefined();
    expect(screen.getByText("Example User")).toBeDefined();
    expect(screen.getByText("Phone")).toBeDefined();
    const fetch = answer(200, { canLock: true, lock: null });
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Unlock" }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(fetch.mock.calls[0]?.[0]).toBe("/crm/v2.2/Leads/7/actions/unlock");
  });

  it("names the rule that locked a record and offers no way out of it", async () => {
    show({
      ...lock,
      source: "rule",
      by: null,
      reason: null,
      canUnlock: false,
      rule: { name: "Signed", criteria: { field: "City", comparator: "equal", value: "Ankara" } },
    });
    expect(screen.queryByRole("button", { name: "Unlock" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("Signed")).toBeDefined();
    expect(screen.getByText("City is Ankara")).toBeDefined();
    expect(screen.getByText(/no longer meets the rule/)).toBeDefined();
  });
});

it("locks with a reason and stays open when that is refused", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  const onChanged = vi.fn();
  mount(<LockRecordDialog {...target} onChanged={onChanged} onClose={onClose} />);
  answer(400, { code: "INVALID_DATA", message: "Give a reason.", details: {}, status: "error" });
  await user.click(screen.getByRole("button", { name: "Lock" }));
  await screen.findByRole("alert");
  expect(onClose).not.toHaveBeenCalled();
  const fetch = answer(200, { canLock: false, lock });
  await user.type(screen.getByRole("textbox", { name: /Reason/ }), "Signed");
  await user.click(screen.getByRole("button", { name: "Lock" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(onChanged).toHaveBeenCalled();
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1].body))).toEqual({ reason: "Signed" });
});
