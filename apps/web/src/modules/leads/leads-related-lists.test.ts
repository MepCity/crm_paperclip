import { describe, expect, it } from "vitest";
import { Icons } from "@/components/ui/icon";
import { createLeadsRelatedLists } from "./leads-related-lists";

describe("createLeadsRelatedLists", () => {
  it("defines notes, open-activities and closed-activities cards in reference order", () => {
    const lists = createLeadsRelatedLists();
    // The rail order of the reference Lead page, then the three lists offered only when used.
    expect(lists.map((card) => card.id)).toEqual([
      "notes",
      "connected-records",
      "cadences",
      "attachments",
      "products",
      "open-activities",
      "closed-activities",
      "invited-meetings",
      "emails",
      "campaigns",
      "social",
      "voice-of-the-customer",
      "webform-usage",
      "journeys",
      "ad-attribution",
    ]);
    expect(lists.map((card) => card.order)).toEqual(lists.map((_, index) => index));
    expect(lists.filter((card) => card.onlyWhenUsed).map((card) => card.id)).toEqual([
      "webform-usage",
      "journeys",
      "ad-attribution",
    ]);
    // Lists with nothing behind them stay locked in the rail.
    for (const id of ["connected-records", "invited-meetings", "voice-of-the-customer"])
      expect(["M5", "P3"]).toContain(lists.find((card) => card.id === id)?.moduleKey);

    const [notes, openActivities, closedActivities] = [
      "notes",
      "open-activities",
      "closed-activities",
    ].map((id) => lists.find((card) => card.id === id));
    expect(notes).toBeDefined();
    expect(openActivities).toBeDefined();
    expect(closedActivities).toBeDefined();
    if (!notes || !openActivities || !closedActivities) return;

    expect(notes.order).toBe(0);
    expect(notes.id).toBe("notes");
    expect(notes.title).toBe("Notes");
    expect(notes.moduleKey).toBe("M2");
    expect(notes.targetId).toBe("related-list-notes");
    expect(notes.emptyStateText).toBe("No records found");

    expect(openActivities.order).toBe(5);
    expect(openActivities.id).toBe("open-activities");
    expect(openActivities.title).toBe("Open Activities");
    expect(openActivities.moduleKey).toBe("M5");
    expect(openActivities.targetId).toBe("related-list-open-activities");

    expect(closedActivities.order).toBe(6);
    expect(closedActivities.id).toBe("closed-activities");
    expect(closedActivities.title).toBe("Closed Activities");
    expect(closedActivities.moduleKey).toBe("M5");
    expect(closedActivities.targetId).toBe("related-list-closed-activities");
  });

  it("mounts the Emails card with renderCard in rail order", () => {
    const lists = createLeadsRelatedLists();
    const emails = lists.find((card) => card.id === "emails");
    expect(emails).toBeDefined();
    expect(emails?.order).toBe(8);
    expect(emails?.title).toBe("Emails");
    expect(emails?.moduleKey).toBe("M10");
    expect(emails?.targetId).toBe("related-list-emails");
    expect(emails?.renderCard).toBeDefined();
  });

  it("adds a live Campaigns card wired to Add Campaigns", () => {
    const onAddCampaigns = () => {};
    const campaigns = createLeadsRelatedLists({ campaigns: 2 }, { onAddCampaigns }).find(
      (list) => list.id === "campaigns",
    );
    expect(campaigns?.title).toBe("Campaigns");
    expect(campaigns?.moduleKey).not.toBe("M7");
    expect(campaigns?.countBadge).toBe(2);
    expect(campaigns?.upperControls?.[0]?.label).toBe("Add Campaigns");
    expect(campaigns?.upperControls?.[0]?.onAction).toBe(onAddCampaigns);
    expect(campaigns?.railAction?.onAction).toBe(onAddCampaigns);
  });

  it("configures upper controls for open-activities and closed-activities as defined", () => {
    const [openActivities, closedActivities] = ["open-activities", "closed-activities"].map((id) =>
      createLeadsRelatedLists().find((card) => card.id === id),
    );
    expect(openActivities).toBeDefined();
    expect(closedActivities).toBeDefined();
    if (!openActivities || !closedActivities) return;

    // Open activities has Add New split-button plus view controls
    expect(openActivities.upperControls).toHaveLength(4);
    expect(openActivities.upperControls).toEqual([
      { id: "add-new", label: "Add New", type: "split-button", moduleKey: "M5" },
      { id: "column-view-open", label: "Column View", type: "select", moduleKey: "M5" },
      {
        id: "table-plus-open",
        label: "Customize",
        type: "icon-button",
        moduleKey: "M11",
        icon: Icons.tablePlus,
      },
      {
        id: "expand-open",
        label: "Expand",
        type: "icon-button",
        moduleKey: "M5",
        icon: Icons.diagonalExpand,
      },
    ]);

    // Closed activities has view controls only (no Add New)
    expect(closedActivities.upperControls).toHaveLength(3);
    expect(closedActivities.upperControls).toEqual([
      { id: "column-view-closed", label: "Column View", type: "select", moduleKey: "M5" },
      {
        id: "table-plus-closed",
        label: "Customize",
        type: "icon-button",
        moduleKey: "M11",
        icon: Icons.tablePlus,
      },
      {
        id: "expand-closed",
        label: "Expand",
        type: "icon-button",
        moduleKey: "M5",
        icon: Icons.diagonalExpand,
      },
    ]);
  });

  it("applies positive activity badges to corresponding cards", () => {
    const lists = createLeadsRelatedLists({
      openActivities: 4,
      closedActivities: 2,
    });

    const openActivities = lists.find((card) => card.id === "open-activities");
    const closedActivities = lists.find((card) => card.id === "closed-activities");

    expect(openActivities?.countBadge).toBe(4);
    expect(closedActivities?.countBadge).toBe(2);
  });

  it("edge case: suppresses countBadge when counts are zero or negative", () => {
    const zeroBadges = createLeadsRelatedLists({
      openActivities: 0,
      closedActivities: 0,
    });
    expect(zeroBadges.find((card) => card.id === "open-activities")?.countBadge).toBeUndefined();
    expect(zeroBadges.find((card) => card.id === "closed-activities")?.countBadge).toBeUndefined();

    const negativeBadges = createLeadsRelatedLists({
      openActivities: -1,
      closedActivities: -5,
    });
    expect(
      negativeBadges.find((card) => card.id === "open-activities")?.countBadge,
    ).toBeUndefined();
    expect(
      negativeBadges.find((card) => card.id === "closed-activities")?.countBadge,
    ).toBeUndefined();
  });

  it("edge case: handles partial badge options and default empty badge argument", () => {
    const defaultLists = createLeadsRelatedLists();
    expect(defaultLists.find((card) => card.id === "open-activities")?.countBadge).toBeUndefined();
    expect(
      defaultLists.find((card) => card.id === "closed-activities")?.countBadge,
    ).toBeUndefined();

    const openOnly = createLeadsRelatedLists({ openActivities: 3 });
    expect(openOnly.find((card) => card.id === "open-activities")?.countBadge).toBe(3);
    expect(openOnly.find((card) => card.id === "closed-activities")?.countBadge).toBeUndefined();

    const closedOnly = createLeadsRelatedLists({ closedActivities: 5 });
    expect(closedOnly.find((card) => card.id === "open-activities")?.countBadge).toBeUndefined();
    expect(closedOnly.find((card) => card.id === "closed-activities")?.countBadge).toBe(5);
  });

  it("edge case: provides executable renderBody functions for each card", () => {
    const lists = createLeadsRelatedLists();
    const placeholders = ["connected-records", "invited-meetings", "voice-of-the-customer"];
    for (const card of lists.filter((c) => !c.renderCard && !placeholders.includes(c.id))) {
      expect(typeof card.renderBody).toBe("function");
      if (!card.renderBody) continue;

      const renderedWithRecord = card.renderBody({
        record: { id: "lead-test-1", fields: {} },
        orgSlug: "acme",
        recordPath: () => "/crm/acme/leads/lead-test-1",
        definition: card,
      });
      expect(renderedWithRecord).toBeDefined();

      const renderedWithoutRecord = card.renderBody({
        record: undefined,
        orgSlug: "acme",
        recordPath: () => "/crm/acme/leads/lead-test-1",
        definition: card,
      });
      // The Social card is static and renders without a record.
      if (card.id === "social") expect(renderedWithoutRecord).toBeDefined();
      else expect(renderedWithoutRecord).toBeUndefined();
    }
  });
});
