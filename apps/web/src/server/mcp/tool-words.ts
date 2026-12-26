import { FUNCTION_LIMITS, SCHEDULE_FUNCTION_LIMITS } from "@crm/core/functions/limits";
import { MAX_ARGUMENTS } from "@crm/core/functions/model";
import { english, type MessageValues, translator } from "@/i18n/catalogs";
import type { UiLanguage } from "@/i18n/resolve-language";
import type { McpTool } from "./tool";

type BuilderName = keyof typeof english.mcp.builder;

const fieldExample = {
  module: "Leads",
  fields: [
    { label: "Budget", type: "currency" },
    { label: "Category", type: "picklist", options: [{ label: "Small" }], new_section: "Details" },
  ],
};
const kioskExample = {
  start: "start",
  elements: [
    {
      kind: "screen",
      id: "start",
      name: "Welcome",
      x: 0,
      y: 0,
      items: [
        {
          kind: "text",
          id: "intro",
          text: "Welcome",
        },
      ],
      buttons: [
        {
          id: "done",
          label: "Done",
          style: "primary",
          next: null,
        },
      ],
    },
  ],
};
const wizardExample = {
  home: "start",
  screens: [
    {
      id: "start",
      name: "Lead",
      segment: "",
      x: 0,
      y: 0,
      tabOrder: "across",
      sections: [
        {
          id: "fields",
          title: "Lead",
          columns: 1,
          items: [
            {
              kind: "field",
              id: "last",
              field: "Last_Name",
            },
            {
              kind: "field",
              id: "company",
              field: "Company",
            },
          ],
        },
      ],
      buttons: [
        {
          id: "save",
          name: "Save",
          link: null,
          save: true,
          summary: "never",
          message: "",
          visibility: {
            profiles: [],
            mode: "show",
            criteria: null,
          },
          style: {
            shape: "normal",
            color: "#3366ff",
          },
          actions: [],
        },
      ],
      rules: [],
    },
  ],
};
const functionCalls = [
  "get(module,id)",
  "search(module,query)",
  "create(module,fields)",
  "update(module,id,fields)",
  "related(module,id,relatedModule,options)",
  "users()",
  "call(apiName,arguments)",
  "getVariable(name)",
  "setVariable(name,value)",
  "query(name,params)",
  "invokeUrl(request)",
  "raiseSignal(signal)",
]
  .map((call) => `crm.${call}`)
  .join(", ");

const examples: Partial<Record<BuilderName, string>> = {
  createFields: JSON.stringify(fieldExample),
  createKiosk: JSON.stringify(kioskExample),
  createWizard: JSON.stringify(wizardExample),
};

export function builderWords(name: BuilderName, language: UiLanguage = "en") {
  const t = translator(language);
  const example = examples[name];
  const values: MessageValues | undefined =
    name === "createFunctions"
      ? {
          limits: t("mcp.functionHelp", {
            ...FUNCTION_LIMITS,
            callCount: FUNCTION_LIMITS.calls,
            scheduleSeconds: SCHEDULE_FUNCTION_LIMITS.totalMs / 1000,
            scheduleCalls: SCHEDULE_FUNCTION_LIMITS.calls,
            calls: functionCalls,
            argumentsCount: MAX_ARGUMENTS,
          }),
        }
      : example
        ? { example }
        : undefined;
  return {
    title: t(`mcp.builder.${name}.title`),
    description: t(`mcp.builder.${name}.description`, values),
  };
}

export function toolWords(tool: McpTool, language: UiLanguage) {
  return Object.hasOwn(english.mcp.builder, tool.name)
    ? builderWords(tool.name as BuilderName, language)
    : { title: tool.title, description: tool.description };
}
