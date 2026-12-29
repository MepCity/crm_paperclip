import type { RecordData } from "@crm/core/records";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiProvider, type ClientRecordService } from "@/lib/api/client/provider";
import { render } from "@/test/render";
import { AccountContactsCardBody } from "./account-contacts-card-body";

const hookState = vi.hoisted(() => ({
  list: { data: { records: [] as RecordData[] }, isLoading: false, isError: false },
  module: { data: { fields: [] }, isLoading: false, isError: false },
  views: { data: [{ id: "contacts-default", isDefault: true }], isLoading: false, isError: false },
}));

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

vi.mock("@/lib/api/client/hooks", () => ({
  useModule: () => hookState.module,
  useUserNames: () => ({}),
  useViews: () => hookState.views,
  useView: () => ({ isLoading: false }),
  useUsers: () => ({ isLoading: false }),
  useRecordList: () => hookState.list,
}));

afterEach(() => {
  cleanup();
  hookState.list = { data: { records: [] }, isLoading: false, isError: false };
  hookState.module = { data: { fields: [] }, isLoading: false, isError: false };
  hookState.views = {
    data: [{ id: "contacts-default", isDefault: true }],
    isLoading: false,
    isError: false,
  };
});

const accountRecord: RecordData = { id: "account-1", fields: { Account_Name: "Acme" } };

describe("AccountContactsCardBody", () => {
  it("shows error state when the list request fails", () => {
    hookState.list = { data: { records: [] }, isLoading: false, isError: true };

    render(
      <AccountContactsCardBody
        accountRecord={accountRecord}
        contactRecordPath={(id) => `/acme/Contacts/${id}`}
      />,
    );

    expect(screen.getByText("Unable to load records.")).toBeTruthy();
    expect(screen.queryByText("No records found")).toBeNull();
    expect(document.querySelector('[data-part="error"]')).toBeTruthy();
  });

  it("shows empty state when the list succeeds with no rows", () => {
    render(
      <AccountContactsCardBody
        accountRecord={accountRecord}
        contactRecordPath={(id) => `/acme/Contacts/${id}`}
      />,
    );

    expect(screen.getByText("No records found")).toBeTruthy();
    expect(screen.queryByText("Unable to load records.")).toBeNull();
  });

  it("logs a call for the contact from the phone's Call control", () => {
    hookState.module = {
      data: {
        fields: [
          { apiName: "Full_Name", label: "Full Name", dataType: "text" },
          { apiName: "Email", label: "Email", dataType: "email" },
          { apiName: "Phone", label: "Phone", dataType: "phone" },
        ],
      },
      isLoading: false,
      isError: false,
    } as never;
    hookState.list = {
      data: {
        records: [
          {
            id: "contact-1",
            fields: { Full_Name: "Ada", Email: "ada@example.test", Phone: "555 0100" },
          },
        ],
      },
      isLoading: false,
      isError: false,
    };
    render(
      <ApiProvider orgSlug="acme" service={{} as ClientRecordService}>
        <AccountContactsCardBody
          accountRecord={accountRecord}
          contactRecordPath={(id) => `/acme/Contacts/${id}`}
        />
      </ApiProvider>,
    );
    expect(screen.getByRole("link", { name: "ada@example.test" }).getAttribute("href")).toBe(
      "mailto:ada@example.test",
    );
    const call = screen.getByRole("button", { name: "Call" });
    expect(call.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(call);
    expect(push).toHaveBeenCalledWith("/crm/acme/tab/Calls/create");
  });
});
