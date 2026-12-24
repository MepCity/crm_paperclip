import type { ServerTools } from "../tool";
import { getFields, getModules } from "../tools/modules";
import { getDataSharing, getSharingRules } from "../tools/sharing";
import {
  createFieldUpdates,
  createWebhooks,
  createWorkflowTasks,
  getEmailNotifications,
  getFieldUpdates,
  getWebhooks,
  getWorkflowTasks,
  postEmailNotifications,
  updateEmailNotification,
  updateFieldUpdateById,
} from "../tools/workflow-actions";
import {
  deleteWorkflowRuleById,
  getWorkflowConfigurations,
  getWorkflowRuleById,
  getWorkflowRules,
  getWorkflowRuleUsage,
  postWorkflowRule,
  reorderWorkflowRules,
  updateWorkflowRuleById,
} from "../tools/workflow-rules";

export const automation: ServerTools = {
  about:
    "It reads and changes workflow rules and the actions they use, and shows how records are shared. It touches no record itself, but a rule does: an active one changes records, makes tasks and tells people from then on, whoever works with them. Make only the rule the person asked for.",
  tools: [
    getModules,
    getFields,
    getWorkflowConfigurations,
    getWorkflowRules,
    getWorkflowRuleById,
    postWorkflowRule,
    updateWorkflowRuleById,
    reorderWorkflowRules,
    deleteWorkflowRuleById,
    getWorkflowRuleUsage,
    getFieldUpdates,
    createFieldUpdates,
    updateFieldUpdateById,
    getEmailNotifications,
    postEmailNotifications,
    updateEmailNotification,
    getWorkflowTasks,
    createWorkflowTasks,
    getWebhooks,
    createWebhooks,
    getDataSharing,
    getSharingRules,
  ],
};
