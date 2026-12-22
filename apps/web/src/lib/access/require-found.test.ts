import { ForbiddenError, NotFoundError } from "@crm/core/errors";
import { expect, it, vi } from "vitest";
import { requireFound } from "./require-found";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const id = "00000000-0000-4000-8000-000000000001";

it("answers 404 for a malformed id without asking the store", async () => {
  const load = vi.fn();
  await expect(requireFound("nope", load)).rejects.toThrow("NEXT_NOT_FOUND");
  expect(load).not.toHaveBeenCalled();
});

it("answers 404 for an unknown id and lets everything else through", async () => {
  await expect(
    requireFound(id, async () => {
      throw new NotFoundError();
    }),
  ).rejects.toThrow("NEXT_NOT_FOUND");
  await expect(requireFound(id, async () => ({ id }))).resolves.toBeUndefined();
  await expect(
    requireFound(id, async () => {
      throw new ForbiddenError();
    }),
  ).resolves.toBeUndefined();
});
