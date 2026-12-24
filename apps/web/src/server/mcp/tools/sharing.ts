import {
  catalogueNameOf,
  getModuleDefaults,
  listGroups,
  listRoleNames,
  listSharingRules,
} from "@crm/core/access";
import { z } from "zod";
import { defineTool } from "../tool";
import { moduleName } from "./module-setup";
import { readModule } from "./modules";
import { requireRight } from "./rights";

/** The rights call meetings by another name than the records; clients know the one of getModules. */
const recordName = (module: string) => (module === catalogueNameOf("Events") ? "Events" : module);

const input = z.strictObject({ module: moduleName.optional() });

export const getDataSharing = defineTool({
  name: "getDataSharing",
  title: "Data sharing of modules",
  description:
    "What people may do with records of others by default, per module: private (only owner and superiors), or read, or change them as well. getSharingRules gives what is shared beyond that.",
  access: "read",
  input,
  module: ({ module }) => module,
  async run(tools, { module: asked }) {
    await requireRight(tools, "userManagement");
    const only = asked && (await readModule(tools, asked)).apiName;
    const defaults = await getModuleDefaults(tools.ctx);
    return {
      modules: defaults.flatMap(({ module, level }) =>
        !only || recordName(module) === only
          ? [{ module: recordName(module), default_access: level }]
          : [],
      ),
    };
  },
});

export const getSharingRules = defineTool({
  name: "getSharingRules",
  title: "Data sharing rules",
  description:
    "The rules that share records of one role or group with another one, of all modules or of one: whose records, with whom, and whether to read, change or also delete them.",
  access: "read",
  input,
  module: ({ module }) => module,
  async run(tools, { module: asked }) {
    await requireRight(tools, "userManagement");
    const module = asked && (await readModule(tools, asked)).apiName;
    const { ctx } = tools;
    const [rules, roles, groups] = await Promise.all([
      listSharingRules(ctx, module && catalogueNameOf(module)),
      listRoleNames(ctx),
      listGroups(ctx),
    ]);
    const names = new Map([...roles, ...groups].map(({ id, name }) => [id, name]));
    return {
      rules: rules.map((rule) => ({
        ...{ id: rule.id, name: rule.name, module: recordName(rule.module), access: rule.level },
        records_of: { kind: rule.sourceKind, name: names.get(rule.sourceId) ?? rule.sourceId },
        shared_with: { kind: rule.targetKind, name: names.get(rule.targetId) ?? rule.targetId },
      })),
    };
  },
});
