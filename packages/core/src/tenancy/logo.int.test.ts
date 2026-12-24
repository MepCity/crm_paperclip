import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError } from "../errors";
import { testPng } from "../inventory-templates/testing";
import { addTestMember, createTestOrganization } from "../testing";
import {
  getOrganizationLogo,
  getOrganizationLogoVersion,
  removeOrganizationLogo,
  setOrganizationLogo,
} from "./logo";
import { LOGO_BYTES } from "./logo-limit";

/** A picture that weighs this much, whatever is in it. */
const heavy = (size: number) => {
  const png = Buffer.from(testPng());
  const data = Buffer.alloc(size - png.length);
  data.writeUInt32BE(data.length - 12);
  data.write("IDAT", 4, "latin1");
  return Buffer.concat([png.subarray(0, -12), data, png.subarray(-12)]);
};

describe("the logo of an organization", () => {
  it("is changed by administrators and seen by the members of this organization alone", async () => {
    const { ctx } = await createTestOrganization();
    const other = (await createTestOrganization()).ctx;
    const member = (await addTestMember(ctx, "member")).ctx;
    expect(await getOrganizationLogoVersion(ctx)).toBeNull();
    await expect(getOrganizationLogo(ctx)).rejects.toBeInstanceOf(NotFoundError);

    await setOrganizationLogo(ctx, testPng(1, 1));
    const first = await getOrganizationLogoVersion(member);
    expect(first).toMatch(/^\d+$/);
    await setOrganizationLogo(ctx, testPng(2, 2));
    expect(await getOrganizationLogoVersion(member)).not.toBe(first);
    const seen = await getOrganizationLogo(member);
    expect(seen.type).toBe("image/png");
    expect(Buffer.from(seen.bytes)).toEqual(Buffer.from(testPng(2, 2)));

    expect(await getOrganizationLogoVersion(other)).toBeNull();
    await expect(getOrganizationLogo(other)).rejects.toBeInstanceOf(NotFoundError);
    await expect(setOrganizationLogo(member, testPng())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(removeOrganizationLogo(member)).rejects.toBeInstanceOf(ForbiddenError);

    expect(await removeOrganizationLogo(ctx)).toBe(true);
    expect(await removeOrganizationLogo(ctx)).toBe(false);
    expect(await getOrganizationLogoVersion(member)).toBeNull();
  });

  it("takes pictures only, by what is in the file, and none that is too large", async () => {
    const { ctx } = await createTestOrganization();
    for (const text of [
      "<svg xmlns='http://www.w3.org/2000/svg'/>",
      "<html></html>",
      "%PDF-1.7",
      "GIF89a<script>",
    ])
      await expect(setOrganizationLogo(ctx, Buffer.from(text))).rejects.toMatchObject({
        fieldErrors: { file: ["picture"] },
      });
    await expect(setOrganizationLogo(ctx, testPng(9000, 9000))).rejects.toMatchObject({
      fieldErrors: { file: ["pixels"] },
    });
    for (const bytes of [new Uint8Array(), heavy(LOGO_BYTES + 1)])
      await expect(setOrganizationLogo(ctx, bytes)).rejects.toMatchObject({
        fieldErrors: { file: ["size"] },
      });
    await setOrganizationLogo(ctx, heavy(LOGO_BYTES));
    expect((await getOrganizationLogo(ctx)).bytes).toHaveLength(LOGO_BYTES);
  });
});
