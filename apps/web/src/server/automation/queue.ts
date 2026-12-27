import { activityJobDefinitions } from "@crm/core/activity-automation";
import { automationJobDefinitions } from "@crm/core/automation";
import { cadenceJobDefinitions } from "@crm/core/cadences";
import { circuitJobDefinitions } from "@crm/core/circuits";
import { backupJobDefinitions } from "@crm/core/data-admin";
import { mergeJobDefinitions } from "@crm/core/document-merges";
import { functionJobDefinitions } from "@crm/core/functions";
import { incentiveJobDefinitions } from "@crm/core/incentives";
import { JobCatalog, PostgresJobQueue } from "@crm/core/jobs";
import { journeyJobDefinitions } from "@crm/core/journeys";
import { macroJobDefinitions } from "@crm/core/macros";
import { mailSendJobDefinition } from "@crm/core/mail/outbox";
import { mailSyncJobDefinition } from "@crm/core/mail/sync";
import { massMailJobDefinitions } from "@crm/core/mass-mail";
import { pathFinderJobDefinition } from "@crm/core/path-finder";
import { reportScheduleJobDefinitions } from "@crm/core/report-schedules";
import { signalJobDefinitions } from "@crm/core/signals";
import { stickyNoteJobDefinitions } from "@crm/core/sticky-notes";

/** Every kind of work the application's worker runs. */
export const jobCatalog = new JobCatalog([
  ...cadenceJobDefinitions,
  ...journeyJobDefinitions,
  pathFinderJobDefinition,
  ...activityJobDefinitions,
  ...automationJobDefinitions,
  ...reportScheduleJobDefinitions,
  ...backupJobDefinitions,
  ...mergeJobDefinitions,
  ...functionJobDefinitions,
  ...circuitJobDefinitions,
  ...signalJobDefinitions,
  ...incentiveJobDefinitions,
  ...stickyNoteJobDefinitions,
  mailSendJobDefinition,
  mailSyncJobDefinition,
  ...massMailJobDefinitions,
  ...macroJobDefinitions,
]);

/** The one durable queue; requests write to it and the worker reads from it. */
export const jobQueue = new PostgresJobQueue(jobCatalog, undefined, undefined, false);
export const mailReceiveQueue = new PostgresJobQueue(jobCatalog, undefined, undefined, true);
