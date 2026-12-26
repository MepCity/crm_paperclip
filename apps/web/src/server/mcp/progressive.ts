import { z } from "zod";
import { defineTool, fittingRows, type McpTool } from "./tool";

export const executeToolInput = z.strictObject({
  name: z.string().min(1).max(128),
  arguments: z.record(z.string(), z.unknown()),
});

export const PROGRESSIVE_NAMES = ["searchTools", "getToolDetails", "executeTool"] as const;

export function searchMcpTools(tools: readonly McpTool[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = tools.filter(({ name, title, description }) => {
    const text = `${name} ${title} ${description}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  return {
    tools: matches.slice(0, 25).map(({ name, title, description }) => ({
      name,
      title,
      description: description.slice(0, 240),
    })),
    more: matches.length > 25,
  };
}

export function progressiveTools(usable: readonly McpTool[]): readonly McpTool[] {
  return [
    defineTool({
      name: PROGRESSIVE_NAMES[0],
      title: "Search tools",
      description:
        "Find tools by words in their names, titles or descriptions. Refine the query if there are more matches.",
      access: "read",
      input: z.strictObject({ query: z.string().trim().min(1).max(200) }),
      run: async (_context, { query }) => searchMcpTools(usable, query),
    }),
    defineTool({
      name: PROGRESSIVE_NAMES[1],
      title: "Get tool details",
      description:
        "Read descriptions and input schemas before calling tools. Names must match the search results.",
      access: "read",
      input: z.strictObject({ names: z.array(z.string().min(1).max(128)).min(1).max(10) }),
      run: async (_context, { names }) => {
        const details = usable
          .filter(({ name }) => names.includes(name))
          .map((tool) => ({
            name: tool.name,
            title: tool.title,
            description: tool.description,
            inputSchema: z.toJSONSchema(tool.input, { io: "input", unrepresentable: "any" }),
          }));
        const { rows, cut } = fittingRows(details);
        return { tools: rows, more: cut };
      },
    }),
    defineTool({
      name: PROGRESSIVE_NAMES[2],
      title: "Execute a tool",
      description:
        "Call one tool by name. Pass an object matching the input schema from getToolDetails.",
      access: "execute",
      input: executeToolInput,
      // A valid call is routed to the named tool before the SDK dispatches it.
      run: async () => {
        throw new Error("Missing tool dispatch");
      },
    }),
  ];
}
