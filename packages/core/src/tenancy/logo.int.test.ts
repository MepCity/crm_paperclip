import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError } from "../errors";
import { addTestMember, createTestOrganization } from "../testing";
import {
  getOrganizationLogo,
  getOrganizationLogoVersion,
  removeOrganizationLogo,
  setOrganizationLogo,
} from "./logo";
import { LOGO_BYTES } from "./logo-limit";

const png = (rest: string) =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.from(rest)]);

describe("the logo of an organization", () => {
  it("is changed by administrators and seen by the members of this organization alone", async () => {
    const { ctx } = await createTestOrganization();
    const other = (await createTestOrganization()).ctx;
    const member = (await addTestMember(ctx, "member")).ctx;
    expect(await getOrganizationLogoVersion(ctx)).toBeNull();
    await expect(getOrganizationLogo(ctx)).rejects.toBeInstanceOf(NotFoundError);

    await setOrganizationLogo(ctx, png("one"));
    const first = await getOrganizationLogoVersion(member);
    expect(first).toMatch(/^\d+$/);
    await setOrganizationLogo(ctx, png("two"));
    expect(await getOrganizationLogoVersion(member)).not.toBe(first);
    const seen = await getOrganizationLogo(member);
    expect(seen.type).toBe("image/png");
    expect(Buffer.from(seen.bytes)).toEqual(Buffer.from(png("two")));

    expect(await getOrganizationLogoVersion(other)).toBeNull();
    await expect(getOrganizationLogo(other)).rejects.toBeInstanceOf(NotFoundError);
    await expect(setOrganizationLogo(member, png("no"))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(removeOrganizationLogo(member)).rejects.toBeInstanceOf(ForbiddenError);

    expect(await removeOrganizationLogo(ctx)).toBe(true);
    expect(await removeOrganizationLogo(ctx)).toBe(false);
    expect(await getOrganizationLogoVersion(member)).toBeNull();
  });

  it("takes pictures only, by what is in the file, and none that is too large", async () => {
    const { ctx } = await createTestOrganization();
    for (const text of ["<svg xmlns='http://www.w3.org/2000/svg'/>", "<html></html>", "%PDF-1.7"])
      await expect(setOrganizationLogo(ctx, Buffer.from(text))).rejects.toMatchObject({
        fieldErrors: { file: ["picture"] },
      });
    for (const bytes of [new Uint8Array(), png("x".repeat(LOGO_BYTES - 7))])
      await expect(setOrganizationLogo(ctx, bytes)).rejects.toMatchObject({
        fieldErrors: { file: ["size"] },
      });
    await setOrganizationLogo(ctx, png("x".repeat(LOGO_BYTES - 8)));
    expect((await getOrganizationLogo(ctx)).bytes).toHaveLength(LOGO_BYTES);
  });
});
