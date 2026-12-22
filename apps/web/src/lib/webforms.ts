import { getAccessSnapshot } from "@crm/core/access";
import {
  createSubmissionReviewService,
  createWebformService,
  type SubmissionReviewService,
  type WebformService,
} from "@crm/core/webforms";
import { webformAutomation } from "./automation";
import { getRecordService } from "./records";

let service: WebformService | undefined;
let review: SubmissionReviewService | undefined;

export function getWebforms(): WebformService {
  if (!service) {
    service = createWebformService();
  }
  return service;
}

/** Submissions waiting for a member's decision; merges run as that member. */
export function getSubmissionReview(): SubmissionReviewService {
  review ??= createSubmissionReviewService({
    access: getAccessSnapshot,
    records: (ctx) => getRecordService(ctx, { source: "webform" }),
    automation: webformAutomation,
  });
  return review;
}
