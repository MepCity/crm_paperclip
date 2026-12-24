import { answersWith } from "./answers";
import type { RecordService } from "./contract";

/** The records of a screen, with the names of people in the order its reader chose. */
export function namedRecords<Service extends Pick<RecordService, "recordNamer">>(
  service: Service,
): Service {
  return answersWith(service, async (answer) =>
    answer((await service.recordNamer?.()) ?? ((_, record) => record)),
  );
}
