import { describe, expect, it } from "vitest";
import type { RecordData } from "../contract";
import type { RecordHistoryEvent } from "../history";
import type { FixtureModuleStore } from "./hooks";
import { lookupRelationHistory } from "./lookup-relation-history";
import type { FixtureModuleBundle } from "./registry";

const store = (...records: RecordData[]) =>
  ({ records: new Map(records.map((record) => [record.id, record])) }) as FixtureModuleStore;
const bundle = (fields: { apiName: string; dataType: string; lookup?: { module: string } }[]) =>
  ({ metadata: { fields } }) as unknown as FixtureModuleBundle;
const bundles = {
  Accounts: bundle([
    { apiName: "Parent_Account", dataType: "lookup", lookup: { module: "Accounts" } },
  ]),
  Contacts: bundle([
    { apiName: "Account_Name", dataType: "lookup", lookup: { module: "Accounts" } },
    { apiName: "Owner", dataType: "ownerlookup", lookup: { module: "users" } },
  ]),
};
const commit = {
  actor: { id: "u-1", name: "Ada" },
  occurredAt: "2026-12-23T10:00:00.000Z",
  sequence: 7,
  source: "manual" as const,
};
const direct = (id: string, kind: RecordHistoryEvent["kind"], module = "Contacts") =>
  ({
    stream: { module, recordId: id },
    subject: { module, recordId: id },
    kind,
    mechanism: "update",
  }) as RecordHistoryEvent;
const account = (id: string): RecordData => ({ id, fields: {} });
const contact = (id: string, accountId: string | null): RecordData => ({
  id,
  fields: { Account_Name: accountId ? { module: "Accounts", id: accountId } : null },
});
const summary = (events: RecordHistoryEvent[]) =>
  events.map((e) => `${e.kind} ${e.stream.module}/${e.stream.recordId} ${e.subject.recordId}`);

describe("lookupRelationHistory", () => {
  const accounts = store(account("a-1"), account("a-2"));

  it("adds a created contact to its account's timeline with who and when", () => {
    const events = lookupRelationHistory(
      new Map([
        ["Accounts", accounts],
        ["Contacts", store()],
      ]),
      new Map([
        ["Accounts", accounts],
        ["Contacts", store(contact("c-1", "a-1"))],
      ]),
      [direct("c-1", "record_created")],
      bundles,
      commit,
      "op-1",
      1,
    );
    expect(summary(events)).toEqual(["related_record_added Accounts/a-1 c-1"]);
    expect(events[0]).toMatchObject({ actor: commit.actor, occurredAt: commit.occurredAt });
  });

  it("moves a reparented contact and removes an unlinked or deleted one", () => {
    const before = new Map([
      ["Accounts", accounts],
      ["Contacts", store(contact("c-1", "a-1"), contact("c-2", "a-2"), contact("c-3", "a-2"))],
    ]);
    const after = new Map([
      ["Accounts", accounts],
      ["Contacts", store(contact("c-1", "a-2"), contact("c-2", null))],
    ]);
    const events = lookupRelationHistory(
      before,
      after,
      [
        direct("c-1", "fields_updated"),
        direct("c-2", "fields_updated"),
        direct("c-3", "record_deleted"),
      ],
      bundles,
      commit,
      "op-2",
      3,
    );
    expect(summary(events)).toEqual([
      "related_record_removed Accounts/a-1 c-1",
      "related_record_added Accounts/a-2 c-1",
      "related_record_removed Accounts/a-2 c-2",
      "related_record_removed Accounts/a-2 c-3",
    ]);
    expect(events.map((e) => e.ordinal)).toEqual([3, 4, 5, 6]);
  });

  it("ignores updates that keep the link and events already on a parent stream", () => {
    const contacts = store(contact("c-1", "a-1"));
    const parentEvent = {
      ...direct("c-1", "related_record_added"),
      stream: { module: "Accounts", recordId: "a-1" },
    } as RecordHistoryEvent;
    const events = lookupRelationHistory(
      new Map([
        ["Accounts", accounts],
        ["Contacts", contacts],
      ]),
      new Map([
        ["Accounts", accounts],
        ["Contacts", store(contact("c-1", "a-1"))],
      ]),
      [direct("c-1", "fields_updated"), parentEvent],
      bundles,
      commit,
      "op-3",
      0,
    );
    expect(events).toEqual([]);
  });

  it("adds what a conversion creates, and nothing for a record it reuses", () => {
    const converted = (id: string, kind: "record_created" | "fields_updated") => ({
      ...direct(id, kind),
      mechanism: "convert",
    });
    const events = lookupRelationHistory(
      new Map([
        ["Accounts", accounts],
        ["Contacts", store(contact("c-2", null))],
      ]),
      new Map([
        ["Accounts", accounts],
        ["Contacts", store(contact("c-1", "a-1"), contact("c-2", "a-1"))],
      ]),
      [converted("c-1", "record_created"), converted("c-2", "fields_updated")],
      bundles,
      commit,
      "op-4",
      0,
    );
    expect(summary(events)).toEqual(["related_record_added Accounts/a-1 c-1"]);
  });
});
