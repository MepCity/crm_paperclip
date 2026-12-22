import { listMembers, userNameMap } from "@crm/core";
import { getAccessSnapshot } from "@crm/core/access";
import type { OrgContext } from "@crm/core/records";
import { createFixtureRecycleBinService } from "@crm/core/records/fixture";

import { recordWriteObserver } from "./records";

export function getRecycleBinService(context: OrgContext) {
  return createFixtureRecycleBinService(context, {
    access: () => getAccessSnapshot(context),
    userNames: () => userNameMap(context),
    listMemberIds: async () => (await listMembers(context)).map((member) => member.userId),
    writeObserver: recordWriteObserver(context),
  });
}
