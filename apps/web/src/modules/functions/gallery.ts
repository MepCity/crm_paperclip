import type { FunctionCode, FunctionInput } from "@crm/core/functions/model";

/** Ready functions an administrator can take over and change; their texts are in the catalogs. */
export const GALLERY = [
  {
    id: "daysBetween",
    apiName: "Days_Between",
    category: "standalone",
    arguments: [
      { name: "start", type: "string", value: "2026-01-01" },
      { name: "end", type: "string", value: "2026-01-31" },
    ],
    code: `const day = 24 * 60 * 60 * 1000;
return Math.round((new Date(end) - new Date(start)) / day);
`,
  },
  {
    id: "phoneFormat",
    apiName: "Phone_Format",
    category: "standalone",
    arguments: [
      { name: "phone", type: "string", value: "0 (532) 000 00 00" },
      { name: "country", type: "string", value: "90" },
    ],
    code: `const digits = String(phone ?? "").replace(/\\D/g, "").replace(/^0+/, "");
if (!digits) return "";
return "+" + (digits.startsWith(country) && digits.length > 10 ? digits : country + digits);
`,
  },
  {
    id: "markContacted",
    apiName: "Mark_Lead_Contacted",
    category: "automation",
    arguments: [{ name: "lead", type: "record", value: null }],
    code: `const { Lead_Status: status } = crm.get(lead.module, lead.id);
if (status === "Contacted") return "unchanged";
crm.update(lead.module, lead.id, { Lead_Status: "Contacted" });
return "changed";
`,
  },
  {
    id: "stageCount",
    apiName: "Count_Deals_By_Stage",
    category: "schedule",
    arguments: [],
    code: `const counts = {};
for (let page = 1; ; page++) {
  const { records, more } = crm.search("Deals", { page, perPage: 100 });
  for (const { Stage } of records) counts[Stage] = (counts[Stage] ?? 0) + 1;
  if (!more || page === 50) break;
}
log(counts);
return counts;
`,
  },
] as const satisfies readonly (Pick<FunctionInput, "apiName" | "category"> &
  Pick<FunctionCode, "code"> & {
    id: string;
    arguments: readonly FunctionCode["arguments"][number][];
  })[];
