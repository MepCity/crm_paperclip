import type { AccessSnapshot } from "../access/types";
import { answersWith } from "../records/answers";
import type { FieldValue } from "../records/contract";
import { coveringMasks, withMasks } from "./access";

/**
 * The records of a screen that offers to lift the masks: they also cover what its reader may see,
 * so that lifting one is a request of its own that the audit log knows about. The records are
 * found and sorted by their real values.
 */
export function coveredRecords<Service extends object>(
  service: Service,
  access: () => Promise<Pick<AccessSnapshot, "masks">>,
): Service {
  return answersWith(service, async (answer) => {
    const snapshot = await access();
    if (!snapshot.masks) return answer((_, record) => record);
    return answer((module, record) => ({
      ...record,
      fields: withMasks(
        record.fields as Record<string, FieldValue>,
        coveringMasks(snapshot, module, true),
      ),
    }));
  });
}
