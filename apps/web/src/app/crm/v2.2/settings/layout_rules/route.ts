import { operationRoute } from "@/lib/api/operation-route";
import { operations } from "@/lib/api/wire/operations";

export const dynamic = "force-dynamic";

export const GET = operationRoute(operations.layoutRules);
export const POST = operationRoute(operations.createLayoutRule);
export const PATCH = operationRoute(operations.patchLayoutRule);
export const DELETE = operationRoute(operations.deleteLayoutRule);
