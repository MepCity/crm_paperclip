import { assertKioskPublishable, parseKiosk } from "@crm/core/kiosks";
import { MCP_SERVERS } from "@crm/core/mcp";
import { createFixtureRecordService } from "@crm/core/records/fixture";
import { assertUsable, parseWizard } from "@crm/core/wizards";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import type { UiLanguage } from "@/i18n/resolve-language";
import { wizardFieldsOf } from "@/server/wizards";
import { TOOL_GROUPS } from "./registry";
import { toolsOf } from "./servers";
import { toolWords } from "./tool-words";

const registry = TOOL_GROUPS.flatMap(({ tools }) => tools);

describe("the MCP registry", () => {
  it("lists each tool once and includes every tool offered by a preset", () => {
    const names = registry.map(({ name }) => name);
    expect(new Set(names).size).toBe(names.length);
    for (const { name } of MCP_SERVERS)
      for (const tool of toolsOf(name)) expect(registry, tool.name).toContain(tool);
    expect(TOOL_GROUPS.map(({ key }) => key)).toEqual([
      "records",
      "notesTags",
      "modules",
      "fields",
      "layouts",
      "views",
      "rules",
      "functions",
      "buttonsLinks",
      "widgets",
      "webTabs",
      "homePages",
      "clientScripts",
      "kiosks",
      "wizards",
      "components",
      "workflow",
      "organization",
    ]);
  });

  it.each(registry)("rejects invalid input for $name", ({ input }) => {
    expect(input.safeParse({ unexpected: true }).success).toBe(false);
  });

  it.each(["en", "tr"] as const)("describes every tool completely in %s", (language) => {
    for (const tool of registry) {
      const { title, description } = toolWords(tool, language);
      expect(title, tool.name).toBeTruthy();
      expect(description, tool.name).not.toMatch(/Something went wrong|Bir sorun oluştu/);
    }
  });

  it("marks deletes as destructive", () => {
    for (const tool of registry.filter(({ name }) => name.startsWith("delete"))) {
      expect(tool.access, tool.name).toBe("execute");
      expect(tool.effect?.destructive, tool.name).toBe(true);
    }
  });

  it("accepts 100 fields and rejects 101 or mixed single and batch inputs", () => {
    const input = registry.find(({ name }) => name === "createFields")?.input;
    const fields = Array.from({ length: 100 }, (_, index) => ({
      label: `Field ${index}`,
      type: "text",
    }));
    expect(input?.safeParse({ module: "Leads", fields }).success).toBe(true);
    expect(input?.safeParse({ module: "Leads", fields: [...fields, fields[0]] }).success).toBe(
      false,
    );
    expect(input?.safeParse({ module: "Leads", fields, label: "Extra" }).success).toBe(false);
  });

  it("accepts each button action without parameters from another action", () => {
    const button = registry.find(({ name }) => name === "createCustomButton")?.input;
    const id = "91b9a37e-a41c-4f08-bac7-394173b10402";
    const base = {
      name: "Open",
      description: "",
      profileIds: [id],
      place: "row",
      layoutIds: [],
      relatedList: null,
    };
    for (const action of [
      { action: "url", url: "https://directory.example", encoding: "UTF-8" },
      { action: "webTab", webTabId: id },
      { action: "function", functionId: id, functionArguments: [] },
      { action: "kiosk", kioskId: id },
      { action: "component", componentId: id, componentArguments: {} },
    ]) {
      const result = button?.safeParse({ module: "Leads", button: { ...base, ...action } });
      expect(result?.success, JSON.stringify(result?.error?.issues)).toBe(true);
    }
  });

  it("advertises kiosk and wizard examples that pass their settings validators", async () => {
    const advertised = await list(registry);
    const example = (toolName: string, prefix: string) => {
      const description = advertised.find(({ name }) => name === toolName)?.description;
      return JSON.parse(description?.split(prefix)[1] ?? "");
    };
    const kiosk = parseKiosk(example("createKiosk", "Example: "));
    expect(() => assertKioskPublishable(kiosk, null, () => [])).not.toThrow();

    const records = createFixtureRecordService({
      orgId: "wizard-example",
      orgSlug: "wizard-example",
      orgName: "Wizard example",
      userId: "test",
      role: "admin",
    });
    const module = await records.getModule("Leads");
    const { layoutId, sections, companions, mandatory } = wizardFieldsOf(module);
    const wizard = parseWizard({
      name: "Lead wizard",
      module: module.apiName,
      layoutId,
      profiles: [],
      definition: example("createWizard", "Example for Leads: "),
    });
    expect(() =>
      assertUsable(wizard, {
        layoutId,
        fields: module.fields,
        placeable: sections.flatMap(({ fields }) => fields),
        companions,
        mandatory,
      }),
    ).not.toThrow();
  });

  async function list(tools: typeof registry, language: UiLanguage = "en") {
    const handler = createMcpHandler(
      () => {
        const server = new McpServer({ name: "settings-test", version: "1" });
        for (const tool of tools)
          server.registerTool(
            tool.name,
            {
              ...toolWords(tool, language),
              inputSchema: tool.input,
              annotations: {
                title: toolWords(tool, language).title,
                readOnlyHint: tool.access === "read",
                ...(tool.effect
                  ? {
                      destructiveHint: tool.effect.destructive,
                      idempotentHint: tool.effect.idempotent,
                    }
                  : {}),
                openWorldHint: false,
              },
            },
            async () => ({ content: [] }),
          );
        return server;
      },
      {
        onerror: (error) => {
          throw error;
        },
      },
    );
    const response = await handler.fetch(
      new Request("https://crm.example/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    const raw = await response.text();
    expect(response.ok, raw).toBe(true);
    const message = JSON.parse(/^data: (.+)$/m.exec(raw)?.[1] ?? raw);
    expect(message.error).toBeUndefined();
    return message.result.tools as { name: string; description?: string }[];
  }

  it.each(MCP_SERVERS)("keeps $name within the preset size limits", async ({ name }) => {
    const tools = await list([...toolsOf(name)]);
    expect(tools).toHaveLength(toolsOf(name).length);
    for (const tool of tools) expect(JSON.stringify(tool).length, tool.name).toBeLessThan(5_000);
    expect(JSON.stringify(tools).length).toBeLessThan(27_000);
  });

  it("keeps the Turkish customization preset within the same limits", async () => {
    const tools = await list([...toolsOf("crm-module-customization")], "tr");
    expect(tools.find(({ name }) => name === "createModules")).toHaveProperty(
      "title",
      "Modül oluştur",
    );
    for (const tool of tools) expect(JSON.stringify(tool).length, tool.name).toBeLessThan(5_000);
    expect(JSON.stringify(tools).length).toBeLessThan(27_000);
  });

  it.each(TOOL_GROUPS)("can advertise $key schemas", async ({ tools }) => {
    expect((await list([...tools])).map(({ name }) => name)).toEqual(tools.map(({ name }) => name));
  });
});
