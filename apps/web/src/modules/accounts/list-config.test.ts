import { expect, test } from "vitest";
import { ACCOUNTS_SORT_FIELD_LABELS, accountsListPageConfig } from "./list-config";

test("defines Accounts identity labels and routes using the Account_Name link column", () => {
  expect(accountsListPageConfig.linkField).toBe("Account_Name");
  expect(accountsListPageConfig.linkFieldLabel).toBe("Account Name");
  expect(accountsListPageConfig.createLabel).toBe("Create Account");
  expect(accountsListPageConfig.pinnedViews).toEqual(["All Accounts", "All Locked Accounts"]);
  expect(accountsListPageConfig.phoneCall).toBe(true);
  expect(accountsListPageConfig.linkWebsite).toBe(true);
  expect(accountsListPageConfig.badgeColumn).toBe(false);
  expect(accountsListPageConfig.paths.create("sample-org", "Accounts")).toContain(
    "/tab/Accounts/create",
  );
  expect(ACCOUNTS_SORT_FIELD_LABELS).toContain("Account Name");
  expect(ACCOUNTS_SORT_FIELD_LABELS).toContain("Billing Address - City");
  expect(ACCOUNTS_SORT_FIELD_LABELS).toContain("Annual Revenue");
  expect(ACCOUNTS_SORT_FIELD_LABELS).not.toContain("Lead Status");
  expect(ACCOUNTS_SORT_FIELD_LABELS).not.toContain("Contact Name");
});
