import { operationRoute } from "@/lib/api/operation-route";
import { operations } from "@/lib/api/wire/operations";

export const dynamic = "force-dynamic";

export const GET = operationRoute(operations.validationRules);
export const POST = operationRoute(operations.createValidationRule);
export const PATCH = operationRoute(operations.patchValidationRule);
export const DELETE = operationRoute(operations.deleteValidationRule);
