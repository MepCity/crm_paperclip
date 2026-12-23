import { createMotivatorService, type MotivatorService } from "@crm/core/motivator";

let shared: MotivatorService | undefined;
export const motivator = (): MotivatorService => (shared ??= createMotivatorService());
