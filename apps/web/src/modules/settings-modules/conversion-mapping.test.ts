import { expect, it } from "vitest";
import {
  type ConversionTargetData,
  currentPairs,
  mappingChanges,
  withPair,
} from "./conversion-mapping";

const field = (apiName: string) => ({ apiName, label: apiName, custom: false });
const target: ConversionTargetData = {
  module: "Contacts",
  defaults: { Phone: "Phone", Title: "Designation", Gone: "Fax" },
  custom: { Title: null, Zone: "Area" },
  fields: ["Phone", "Title", "Zone", "Mobile"].map(field),
  fits: {},
};

it("stores only what differs from the built-in mapping", () => {
  const pairs = currentPairs(target);
  expect(pairs).toEqual({ Phone: "Phone", Zone: "Area" });
  expect(mappingChanges(target, pairs)).toEqual({ Title: null, Zone: "Area" });
  // The lead's phone moves to the mobile field; clearing the area gives the zone up.
  const moved = withPair(withPair(pairs, "Phone", "Mobile"), "Area", "");
  expect(moved).toEqual({ Mobile: "Phone" });
  expect(mappingChanges(target, moved)).toEqual({ Phone: null, Title: null, Mobile: "Phone" });
  // A target field takes one value: the new lead field replaces the old one.
  expect(withPair(pairs, "Area", "Phone")).toEqual({ Phone: "Area" });
});
