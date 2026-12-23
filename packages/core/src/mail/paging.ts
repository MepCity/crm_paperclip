import { ValidationError } from "../errors";

/** Where a page ended: the time of its last entry, and the ids that order entries of one time. */
export type MailPlace = readonly [at: string, id: string, mailboxId: string];

const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

export const placeToken = (place: MailPlace) =>
  Buffer.from(JSON.stringify(place), "utf8").toString("base64url");

export function readPlace(token: string): MailPlace {
  try {
    const place: unknown = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
    if (
      Array.isArray(place) &&
      place.length === 3 &&
      place.every((part) => typeof part === "string" && !part.includes("\u0000")) &&
      AT.test(place[0]) &&
      Number.isFinite(Date.parse(place[0]))
    )
      return place as unknown as MailPlace;
  } catch {
    // Not one of ours; refused below.
  }
  throw new ValidationError({ after: ["Unknown page."] });
}
