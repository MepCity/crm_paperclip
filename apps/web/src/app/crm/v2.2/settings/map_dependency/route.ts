import { operationRoute } from "@/lib/api/operation-route";
import { operations } from "@/lib/api/wire/operations";

export const dynamic = "force-dynamic";

export const GET = operationRoute(operations.fieldDependencies);
export const POST = operationRoute(operations.createFieldDependency);
export const PATCH = operationRoute(operations.patchFieldDependency);
export const DELETE = operationRoute(operations.deleteFieldDependency);
