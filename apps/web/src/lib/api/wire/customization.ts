import type { CustomizationCommand } from "@crm/core/customization";
import { ForbiddenError } from "@crm/core/errors";
import { invalid } from "./codec";
import type { Operation } from "./operations";
import { bodyOf } from "./request-body";

function mutation(
  method: Operation["method"],
  path: string,
  commands: readonly CustomizationCommand["type"][],
): Operation {
  return {
    method,
    path,
    async run({ customization }, input) {
      const service = customization?.();
      if (!service) throw new ForbiddenError();
      // Permission is checked before reading or decoding caller-supplied JSON.
      await service.prepare();
      const module = input.params?.module ?? input.query.module ?? invalid("module");
      service.assertAllowed(module);
      const result = await service.execute(module, await bodyOf(input), commands);
      return { status: 200, body: result };
    },
  };
}
const fields = "/crm/v2.2/settings/fields";
const layoutRules = "/crm/v2.2/settings/layout_rules";
const mapDependency = "/crm/v2.2/settings/map_dependency";
const validationRules = "/crm/v2.2/settings/validation_rules";
export const customizationOperations = {
  validationRules: {
    method: "GET",
    path: validationRules,
    async run({ customization }, input) {
      const service = customization?.();
      if (!service) throw new ForbiddenError();
      await service.prepare();
      const { revision, rules } = await service.validationRules(
        input.query.module ?? invalid("module"),
      );
      return { status: 200, body: { revision, validation_rules: rules } };
    },
  } satisfies Operation,
  createValidationRule: mutation("POST", validationRules, ["validationRule.save"]),
  patchValidationRule: mutation("PATCH", validationRules, [
    "validationRule.save",
    "validationRule.activate",
  ]),
  deleteValidationRule: mutation("DELETE", validationRules, ["validationRule.delete"]),
  layoutRules: {
    method: "GET",
    path: layoutRules,
    async run({ customization }, input) {
      const service = customization?.();
      if (!service) throw new ForbiddenError();
      await service.prepare();
      const { revision, rules } = await service.layoutRules(
        input.query.module ?? invalid("module"),
      );
      return { status: 200, body: { revision, layout_rules: rules } };
    },
  } satisfies Operation,
  createLayoutRule: mutation("POST", layoutRules, ["layoutRule.save"]),
  patchLayoutRule: mutation("PATCH", layoutRules, ["layoutRule.save", "layoutRule.activate"]),
  deleteLayoutRule: mutation("DELETE", layoutRules, ["layoutRule.delete"]),
  fieldDependencies: {
    method: "GET",
    path: mapDependency,
    async run({ customization }, input) {
      const service = customization?.();
      if (!service) throw new ForbiddenError();
      await service.prepare();
      const { revision, dependencies } = await service.fieldDependencies(
        input.query.module ?? invalid("module"),
      );
      return { status: 200, body: { revision, map_dependency: dependencies } };
    },
  } satisfies Operation,
  createFieldDependency: mutation("POST", mapDependency, ["fieldDependency.save"]),
  patchFieldDependency: mutation("PATCH", mapDependency, ["fieldDependency.save"]),
  deleteFieldDependency: mutation("DELETE", mapDependency, ["fieldDependency.delete"]),
  fieldUses: {
    method: "GET",
    path: `${fields}/uses`,
    async run({ customization }, input) {
      const service = customization?.();
      if (!service) throw new ForbiddenError();
      await service.prepare();
      const uses = await service.fieldUses(
        input.query.module ?? invalid("module"),
        input.query.id ?? invalid("id"),
      );
      return { status: 200, body: { uses } };
    },
  } satisfies Operation,
  createField: mutation("POST", fields, ["field.create"]),
  patchField: mutation("PATCH", fields, ["field.patch", "field.restore"]),
  retireField: mutation("DELETE", fields, ["field.retire"]),
  patchModule: mutation("PATCH", "/crm/v2.2/settings/modules/{module}", ["module.patch"]),
  patchLayout: mutation("PATCH", "/crm/v2.1/settings/layouts", [
    "layout.patch",
    "layout.save",
    "businessCard.save",
    "relatedList.columns",
    "relatedList.sort",
  ]),
  patchConversion: mutation("PATCH", "/crm/v2.2/settings/conversion_mapping", ["conversion.patch"]),
};
