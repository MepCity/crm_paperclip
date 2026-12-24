import type { ClientPermissions } from "@crm/core/access";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PermissionsProvider } from "@/lib/access/permissions";
import { createClientRecordService } from "@/lib/api/client/client-record-service";
import { ApiProvider } from "@/lib/api/client/provider";
import { RelatedConditions } from "./related-conditions";

afterEach(cleanup);

it("does not offer a related module that is closed to the person", () => {
  const ctx = { orgId: "o", orgSlug: "o", orgName: "O", userId: "u", role: "admin" as const };
  const service = createClientRecordService(createFixtureRecordService(ctx), {
    listUsers: async () => [],
  });
  const modules = { Deals: { view: false }, Tasks: { view: true } };
  render(
    <ApiProvider orgSlug="o" service={service}>
      <PermissionsProvider permissions={{ modules } as unknown as ClientPermissions}>
        <RelatedConditions
          module="Contacts"
          users={[]}
          drafts={[{ id: 1, module: "", presence: "with", rows: [], complete: false }]}
          enabled
          onEnabledChange={() => {}}
          onChange={() => {}}
        />
      </PermissionsProvider>
    </ApiProvider>,
  );
  const offered = [...(screen.getByLabelText("Related module 1") as HTMLSelectElement).options].map(
    ({ value }) => value,
  );
  expect(offered).toEqual(expect.arrayContaining(["Tasks", "Notes", "Emails"]));
  expect(offered).not.toContain("Deals");
});
