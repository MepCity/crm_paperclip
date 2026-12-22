import { type CadenceService, createCadenceService } from "@crm/core/cadences";
import { jobQueue } from "@/server/automation/queue";

let service: CadenceService | undefined;

export function getCadences(): CadenceService {
  if (!service) {
    service = createCadenceService({ jobQueue });
  }
  return service;
}
