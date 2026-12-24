import { answersWith } from "./answers";
import type { RecordData, RecordService } from "./contract";

/** The records of a screen, with the names of people in the order its reader chose. */
export function namedRecords<Service extends Pick<RecordService, "nameRecords">>(
  service: Service,
): Service {
  return answersWith(service, async (answer) => {
    const found: { module: string; record: RecordData }[] = [];
    answer((module, record) => {
      found.push({ module, record });
      return record;
    });
    const named = (await service.nameRecords?.(found)) ?? found.map(({ record }) => record);
    let next = 0;
    return answer((_, record) => named[next++] ?? record);
  });
}
