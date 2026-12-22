import type { FeedItem } from "@crm/core/feeds";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { render } from "@/test/render";
import { textToFeedHtml } from "./feed-composer";
import { FeedItemCard } from "./feed-item-card";

vi.mock("./feed-composer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./feed-composer")>()),
  FeedComposer: () => null,
}));

afterEach(cleanup);

const post: FeedItem = {
  type: "post",
  id: "p1",
  at: "2026-01-01T10:00:00.000Z",
  author: { id: "u1", name: "Ada" },
  body: "<p>Hello team</p>",
  editedAt: null,
  mentions: [],
  record: null,
  likeCount: 2,
  likedByMe: false,
  commentCount: 0,
  comments: [],
};

function setup(item: FeedItem = post, userId = "u1") {
  const handlers = {
    onLike: vi.fn(async () => {}),
    onComment: vi.fn(async () => {}),
    onDelete: vi.fn(async () => {}),
    onDeleteComment: vi.fn(async () => {}),
  };
  render(<FeedItemCard item={item} orgSlug="acme" currentUserId={userId} {...handlers} />);
  return handlers;
}

describe("FeedItemCard", () => {
  test("shows the post and likes it", async () => {
    const h = setup();
    expect(screen.getByText("Hello team")).toBeTruthy();
    expect(screen.getByText("Ada")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Like" }));
    await waitFor(() => expect(h.onLike).toHaveBeenCalledWith(post, true));
  });

  test("asks before deleting a post and deletes only on yes (A5-28)", async () => {
    const h = setup();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Delete this post?")).toBeTruthy();
    expect(h.onDelete).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(h.onDelete).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() => expect(h.onDelete).toHaveBeenCalledWith(post));
  });

  test("asks before deleting a comment", async () => {
    const comment = {
      id: "c1",
      author: { id: "u1", name: "Ada" },
      body: "<p>First</p>",
      createdAt: "2026-01-01T11:00:00.000Z",
      editedAt: null,
      likeCount: 0,
      likedByMe: false,
    };
    const h = setup({ ...post, commentCount: 1, comments: [comment] } as FeedItem);
    const deletes = screen.getAllByRole("button", { name: "Delete" });
    await userEvent.click(deletes[deletes.length - 1] as HTMLElement);
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Delete this comment?")).toBeTruthy();
    expect(h.onDeleteComment).not.toHaveBeenCalled();
  });

  test("only the author sees delete", () => {
    setup(post, "someone-else");
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  test("renders field changes of an event", () => {
    setup({
      type: "event",
      id: "e1",
      at: "2026-01-01T10:00:00.000Z",
      actor: { id: "u2", name: "Bob" },
      eventKind: "fields_updated",
      record: { module: "Deals", id: "9", name: "Big Deal" },
      changes: [
        {
          apiName: "Stage",
          label: "Stage",
          dataType: "text",
          old: "a",
          new: "b",
          oldDisplay: "Qualification",
          newDisplay: "Negotiation",
        },
      ],
      likeCount: 0,
      likedByMe: false,
      commentCount: 0,
      comments: [],
    } as FeedItem);
    expect(screen.getByText("Stage: Qualification → Negotiation")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Big Deal" })).toBeTruthy();
  });
});

describe("textToFeedHtml", () => {
  test("escapes markup and wraps lines in paragraphs", () => {
    expect(textToFeedHtml("a <b>\n\nc")).toBe("<p>a &lt;b&gt;</p><p>c</p>");
    expect(textToFeedHtml("   ")).toBe("");
  });
});
