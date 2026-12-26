import { GLOBAL_MCP_SERVER, MCP_SERVERS, readMcpResource } from "@crm/core/mcp/catalogue";
import { expect, it } from "vitest";
import { english, turkish } from "@/i18n/catalogs";
import { executeToolInput, searchMcpTools } from "./progressive";
import { TOOL_GROUPS } from "./registry";
import { automation } from "./servers/automation";
import { customization } from "./servers/customization";
import { insights } from "./servers/insights";
import { operations } from "./servers/operations";

it("registers every ready-made tool once with a group in both languages", () => {
  const names = TOOL_GROUPS.flatMap(({ tools }) => tools.map(({ name }) => name));
  expect(new Set(names).size).toBe(names.length);
  for (const { tools } of [insights, operations, customization, automation])
    for (const tool of tools) expect(names).toContain(tool.name);
  for (const { mcp } of [english, turkish]) {
    expect(Object.keys(mcp.groups).sort()).toEqual(TOOL_GROUPS.map(({ key }) => key).sort());
    expect(mcp.servers.global.name).toBeTruthy();
  }
  expect(MCP_SERVERS).toHaveLength(4);
});

it("matches all search words and only searches the supplied tools", () => {
  const records = TOOL_GROUPS.find(({ key }) => key === "records")?.tools ?? [];
  expect(searchMcpTools(records, "RECORDS create").tools).toEqual(
    expect.arrayContaining([expect.objectContaining({ name: "createRecords" })]),
  );
  expect(
    searchMcpTools(
      records.filter(({ access }) => access === "read"),
      "createRecords",
    ).tools,
  ).toEqual([]);
  expect(searchMcpTools(records, "query").tools).toEqual(
    expect.arrayContaining([expect.objectContaining({ name: "executeCOQLQuery" })]),
  );
  expect(executeToolInput.safeParse({ name: "getRecords", arguments: [] }).success).toBe(false);
});

it("recognizes Global and well-formed custom URLs on the application origin", () => {
  const origin = "https://crm.example";
  const own = `custom_${"a".repeat(43)}`;
  for (const resource of [GLOBAL_MCP_SERVER, own])
    expect(readMcpResource(`${origin}/mcp/sample/${resource}`, origin)).toEqual({
      orgSlug: "sample",
      resource,
    });
  for (const address of [
    `${origin}/mcp/sample/custom_short`,
    `${origin}/mcp/sample/${own}?token=extra`,
    `${origin}/mcp/sample/${own}#extra`,
    `https://other.example/mcp/sample/${own}`,
  ])
    expect(readMcpResource(address, origin)).toBeNull();
});
