import { createTranslator } from "next-intl";
import abmEn from "../../messages/en/abm.json" with { type: "json" };
import accessEn from "../../messages/en/access.json" with { type: "json" };
import appEn from "../../messages/en/app.json" with { type: "json" };
import approvalsEn from "../../messages/en/approvals.json" with { type: "json" };
import audienceEn from "../../messages/en/audience.json" with { type: "json" };
import automationEn from "../../messages/en/automation.json" with { type: "json" };
import blueprintsEn from "../../messages/en/blueprints.json" with { type: "json" };
import canvasEn from "../../messages/en/canvas.json" with { type: "json" };
import chatEn from "../../messages/en/chat.json" with { type: "json" };
import circuitsEn from "../../messages/en/circuits.json" with { type: "json" };
import clientCodeEn from "../../messages/en/clientCode.json" with { type: "json" };
import commandsEn from "../../messages/en/commands.json" with { type: "json" };
import commerceEn from "../../messages/en/commerce.json" with { type: "json" };
import commonEn from "../../messages/en/common.json" with { type: "json" };
import complianceEn from "../../messages/en/compliance.json" with { type: "json" };
import connectedEn from "../../messages/en/connected.json" with { type: "json" };
import cpqEn from "../../messages/en/cpq.json" with { type: "json" };
import criteriaEn from "../../messages/en/criteria.json" with { type: "json" };
import crmEn from "../../messages/en/crm.json" with { type: "json" };
import customActionsEn from "../../messages/en/customActions.json" with { type: "json" };
import dashboardsEn from "../../messages/en/dashboards.json" with { type: "json" };
import dataAdminEn from "../../messages/en/dataAdmin.json" with { type: "json" };
import dataModelEn from "../../messages/en/dataModel.json" with { type: "json" };
import dealTeamsEn from "../../messages/en/dealTeams.json" with { type: "json" };
import developerEn from "../../messages/en/developer.json" with { type: "json" };
import displayEn from "../../messages/en/display.json" with { type: "json" };
import feedsEn from "../../messages/en/feeds.json" with { type: "json" };
import forecastsEn from "../../messages/en/forecasts.json" with { type: "json" };
import functionsEn from "../../messages/en/functions.json" with { type: "json" };
import homePagesEn from "../../messages/en/homePages.json" with { type: "json" };
import incentivesEn from "../../messages/en/incentives.json" with { type: "json" };
import inventoryTemplatesEn from "../../messages/en/inventoryTemplates.json" with { type: "json" };
import kiosksEn from "../../messages/en/kiosks.json" with { type: "json" };
import loadErrorsEn from "../../messages/en/loadErrors.json" with { type: "json" };
import macrosEn from "../../messages/en/macros.json" with { type: "json" };
import massMailEn from "../../messages/en/massMail.json" with { type: "json" };
import mcpEn from "../../messages/en/mcp.json" with { type: "json" };
import metadataEn from "../../messages/en/metadata.json" with { type: "json" };
import modulesEn from "../../messages/en/modules.json" with { type: "json" };
import motivatorEn from "../../messages/en/motivator.json" with { type: "json" };
import partnerCommissionsEn from "../../messages/en/partnerCommissions.json" with { type: "json" };
import partnersEn from "../../messages/en/partners.json" with { type: "json" };
import projectsEn from "../../messages/en/projects.json" with { type: "json" };
import publicPagesEn from "../../messages/en/publicPages.json" with { type: "json" };
import recordsEn from "../../messages/en/records.json" with { type: "json" };
import recordToolsEn from "../../messages/en/recordTools.json" with { type: "json" };
import recordUiEn from "../../messages/en/recordUi.json" with { type: "json" };
import reportsEn from "../../messages/en/reports.json" with { type: "json" };
import scoringEn from "../../messages/en/scoring.json" with { type: "json" };
import securityEn from "../../messages/en/security.json" with { type: "json" };
import segmentationEn from "../../messages/en/segmentation.json" with { type: "json" };
import serverErrorsEn from "../../messages/en/serverErrors.json" with { type: "json" };
import settingsEn from "../../messages/en/settings.json" with { type: "json" };
import setupEn from "../../messages/en/setup.json" with { type: "json" };
import shellEn from "../../messages/en/shell.json" with { type: "json" };
import signalsEn from "../../messages/en/signals.json" with { type: "json" };
import stickyNotesEn from "../../messages/en/stickyNotes.json" with { type: "json" };
import teamModulesEn from "../../messages/en/teamModules.json" with { type: "json" };
import teamspacesEn from "../../messages/en/teamspaces.json" with { type: "json" };
import territoriesEn from "../../messages/en/territories.json" with { type: "json" };
import thresholdsEn from "../../messages/en/thresholds.json" with { type: "json" };
import uiBuilderEn from "../../messages/en/uiBuilder.json" with { type: "json" };
import webTabsEn from "../../messages/en/webTabs.json" with { type: "json" };
import wizardsEn from "../../messages/en/wizards.json" with { type: "json" };
import workEn from "../../messages/en/work.json" with { type: "json" };
import abmTr from "../../messages/tr/abm.json" with { type: "json" };
import accessTr from "../../messages/tr/access.json" with { type: "json" };
import appTr from "../../messages/tr/app.json" with { type: "json" };
import approvalsTr from "../../messages/tr/approvals.json" with { type: "json" };
import audienceTr from "../../messages/tr/audience.json" with { type: "json" };
import automationTr from "../../messages/tr/automation.json" with { type: "json" };
import blueprintsTr from "../../messages/tr/blueprints.json" with { type: "json" };
import canvasTr from "../../messages/tr/canvas.json" with { type: "json" };
import chatTr from "../../messages/tr/chat.json" with { type: "json" };
import circuitsTr from "../../messages/tr/circuits.json" with { type: "json" };
import clientCodeTr from "../../messages/tr/clientCode.json" with { type: "json" };
import commandsTr from "../../messages/tr/commands.json" with { type: "json" };
import commerceTr from "../../messages/tr/commerce.json" with { type: "json" };
import commonTr from "../../messages/tr/common.json" with { type: "json" };
import complianceTr from "../../messages/tr/compliance.json" with { type: "json" };
import connectedTr from "../../messages/tr/connected.json" with { type: "json" };
import cpqTr from "../../messages/tr/cpq.json" with { type: "json" };
import criteriaTr from "../../messages/tr/criteria.json" with { type: "json" };
import crmTr from "../../messages/tr/crm.json" with { type: "json" };
import customActionsTr from "../../messages/tr/customActions.json" with { type: "json" };
import dashboardsTr from "../../messages/tr/dashboards.json" with { type: "json" };
import dataAdminTr from "../../messages/tr/dataAdmin.json" with { type: "json" };
import dataModelTr from "../../messages/tr/dataModel.json" with { type: "json" };
import dealTeamsTr from "../../messages/tr/dealTeams.json" with { type: "json" };
import developerTr from "../../messages/tr/developer.json" with { type: "json" };
import displayTr from "../../messages/tr/display.json" with { type: "json" };
import feedsTr from "../../messages/tr/feeds.json" with { type: "json" };
import forecastsTr from "../../messages/tr/forecasts.json" with { type: "json" };
import functionsTr from "../../messages/tr/functions.json" with { type: "json" };
import homePagesTr from "../../messages/tr/homePages.json" with { type: "json" };
import incentivesTr from "../../messages/tr/incentives.json" with { type: "json" };
import inventoryTemplatesTr from "../../messages/tr/inventoryTemplates.json" with { type: "json" };
import kiosksTr from "../../messages/tr/kiosks.json" with { type: "json" };
import loadErrorsTr from "../../messages/tr/loadErrors.json" with { type: "json" };
import macrosTr from "../../messages/tr/macros.json" with { type: "json" };
import massMailTr from "../../messages/tr/massMail.json" with { type: "json" };
import mcpTr from "../../messages/tr/mcp.json" with { type: "json" };
import metadataTr from "../../messages/tr/metadata.json" with { type: "json" };
import modulesTr from "../../messages/tr/modules.json" with { type: "json" };
import motivatorTr from "../../messages/tr/motivator.json" with { type: "json" };
import partnerCommissionsTr from "../../messages/tr/partnerCommissions.json" with { type: "json" };
import partnersTr from "../../messages/tr/partners.json" with { type: "json" };
import projectsTr from "../../messages/tr/projects.json" with { type: "json" };
import publicPagesTr from "../../messages/tr/publicPages.json" with { type: "json" };
import recordsTr from "../../messages/tr/records.json" with { type: "json" };
import recordToolsTr from "../../messages/tr/recordTools.json" with { type: "json" };
import recordUiTr from "../../messages/tr/recordUi.json" with { type: "json" };
import reportsTr from "../../messages/tr/reports.json" with { type: "json" };
import scoringTr from "../../messages/tr/scoring.json" with { type: "json" };
import securityTr from "../../messages/tr/security.json" with { type: "json" };
import segmentationTr from "../../messages/tr/segmentation.json" with { type: "json" };
import serverErrorsTr from "../../messages/tr/serverErrors.json" with { type: "json" };
import settingsTr from "../../messages/tr/settings.json" with { type: "json" };
import setupTr from "../../messages/tr/setup.json" with { type: "json" };
import shellTr from "../../messages/tr/shell.json" with { type: "json" };
import signalsTr from "../../messages/tr/signals.json" with { type: "json" };
import stickyNotesTr from "../../messages/tr/stickyNotes.json" with { type: "json" };
import teamModulesTr from "../../messages/tr/teamModules.json" with { type: "json" };
import teamspacesTr from "../../messages/tr/teamspaces.json" with { type: "json" };
import territoriesTr from "../../messages/tr/territories.json" with { type: "json" };
import thresholdsTr from "../../messages/tr/thresholds.json" with { type: "json" };
import uiBuilderTr from "../../messages/tr/uiBuilder.json" with { type: "json" };
import webTabsTr from "../../messages/tr/webTabs.json" with { type: "json" };
import wizardsTr from "../../messages/tr/wizards.json" with { type: "json" };
import workTr from "../../messages/tr/work.json" with { type: "json" };
import type { UiLanguage } from "./resolve-language";

export const english = {
  common: commonEn,
  shell: shellEn,
  reports: reportsEn,
  settings: settingsEn,
  functions: functionsEn,
  dataModel: dataModelEn,
  developer: developerEn,
  compliance: complianceEn,
  incentives: incentivesEn,
  partnerCommissions: partnerCommissionsEn,
  motivator: motivatorEn,
  macros: macrosEn,
  massMail: massMailEn,
  mcp: mcpEn,
  metadata: metadataEn,
  records: recordsEn,
  modules: modulesEn,
  chat: chatEn,
  customActions: customActionsEn,
  dashboards: dashboardsEn,
  dataAdmin: dataAdminEn,
  dealTeams: dealTeamsEn,
  display: displayEn,
  feeds: feedsEn,
  forecasts: forecastsEn,
  approvals: approvalsEn,
  automation: automationEn,
  blueprints: blueprintsEn,
  canvas: canvasEn,
  criteria: criteriaEn,
  recordUi: recordUiEn,
  access: accessEn,
  setup: setupEn,
  loadErrors: loadErrorsEn,
  signals: signalsEn,
  partners: partnersEn,
  publicPages: publicPagesEn,
  crm: crmEn,
  commands: commandsEn,
  commerce: commerceEn,
  app: appEn,
  wizards: wizardsEn,
  projects: projectsEn,
  work: workEn,
  serverErrors: serverErrorsEn,
  recordTools: recordToolsEn,
  scoring: scoringEn,
  thresholds: thresholdsEn,
  cpq: cpqEn,
  inventoryTemplates: inventoryTemplatesEn,
  kiosks: kiosksEn,
  clientCode: clientCodeEn,
  security: securityEn,
  audience: audienceEn,
  homePages: homePagesEn,
  segmentation: segmentationEn,
  abm: abmEn,
  territories: territoriesEn,
  stickyNotes: stickyNotesEn,
  teamModules: teamModulesEn,
  teamspaces: teamspacesEn,
  uiBuilder: uiBuilderEn,
  webTabs: webTabsEn,
  circuits: circuitsEn,
  connected: connectedEn,
};
export const turkish = {
  common: commonTr,
  shell: shellTr,
  reports: reportsTr,
  settings: settingsTr,
  functions: functionsTr,
  dataModel: dataModelTr,
  developer: developerTr,
  compliance: complianceTr,
  incentives: incentivesTr,
  partnerCommissions: partnerCommissionsTr,
  motivator: motivatorTr,
  macros: macrosTr,
  massMail: massMailTr,
  mcp: mcpTr,
  metadata: metadataTr,
  records: recordsTr,
  modules: modulesTr,
  chat: chatTr,
  customActions: customActionsTr,
  dashboards: dashboardsTr,
  dataAdmin: dataAdminTr,
  dealTeams: dealTeamsTr,
  display: displayTr,
  feeds: feedsTr,
  forecasts: forecastsTr,
  approvals: approvalsTr,
  automation: automationTr,
  blueprints: blueprintsTr,
  canvas: canvasTr,
  criteria: criteriaTr,
  recordUi: recordUiTr,
  access: accessTr,
  setup: setupTr,
  loadErrors: loadErrorsTr,
  signals: signalsTr,
  partners: partnersTr,
  publicPages: publicPagesTr,
  crm: crmTr,
  commands: commandsTr,
  commerce: commerceTr,
  app: appTr,
  wizards: wizardsTr,
  projects: projectsTr,
  work: workTr,
  serverErrors: serverErrorsTr,
  recordTools: recordToolsTr,
  scoring: scoringTr,
  thresholds: thresholdsTr,
  cpq: cpqTr,
  inventoryTemplates: inventoryTemplatesTr,
  kiosks: kiosksTr,
  clientCode: clientCodeTr,
  security: securityTr,
  audience: audienceTr,
  homePages: homePagesTr,
  segmentation: segmentationTr,
  abm: abmTr,
  territories: territoriesTr,
  stickyNotes: stickyNotesTr,
  teamModules: teamModulesTr,
  teamspaces: teamspacesTr,
  uiBuilder: uiBuilderTr,
  webTabs: webTabsTr,
  circuits: circuitsTr,
  connected: connectedTr,
};
export type Messages = typeof english;
type Paths<T> = {
  [K in keyof T & string]: T[K] extends string ? K : `${K}.${Paths<T[K]>}`;
}[keyof T & string];
export type MessageKey = Paths<Messages>;
export type MessageValues = Record<string, string | number | Date>;
export const SAFE_ERROR = english.common.error;

type Tree = { [key: string]: string | Tree };

/** Keep provenance: an English fallback must use English plural rules. */
export function mergeCatalog(base: Tree, selected: Tree, prefix = "") {
  const messages: Tree = {};
  const fallbacks = new Set<string>();
  for (const [key, value] of Object.entries(base)) {
    const path = prefix ? `${prefix}.${key}` : key;
    const leaf = selected[key];
    if (typeof value === "string") {
      if (typeof leaf === "string" && leaf.trim()) messages[key] = leaf;
      else {
        messages[key] = value;
        fallbacks.add(path);
      }
    } else {
      const nested = mergeCatalog(value, typeof leaf === "object" ? leaf : {}, path);
      messages[key] = nested.messages;
      for (const item of nested.fallbacks) fallbacks.add(item);
    }
  }
  return { messages, fallbacks };
}

/** Merging walks through every text of the application, so each language is merged once. */
const catalogs = new Map<UiLanguage, ReturnType<typeof mergeCatalog>>();
export function catalog(language: UiLanguage) {
  let merged = catalogs.get(language);
  if (!merged) {
    merged = mergeCatalog(english, language === "tr" ? turkish : english);
    catalogs.set(language, merged);
  }
  return merged;
}

type Translate = (key: string, values?: MessageValues) => string;
const translators = new Map<UiLanguage, Translate>();
/** Every component that shows text asks for this: one translator per language serves them all. */
export function translator(language: UiLanguage, selected?: Tree): Translate {
  if (selected) return createTranslation(language, mergeCatalog(english, selected));
  let shared = translators.get(language);
  if (!shared) {
    shared = createTranslation(language, catalog(language));
    translators.set(language, shared);
  }
  return shared;
}

function createTranslation(
  language: UiLanguage,
  merged: ReturnType<typeof mergeCatalog>,
): Translate {
  const options = {
    timeZone: "UTC",
    onError: () => {
      throw new Error("InvalidMessage");
    },
  };
  const en = createTranslator({ ...options, locale: "en", messages: english });
  const active = createTranslator({
    ...options,
    locale: language,
    messages: merged.messages as Messages,
  });
  return (key: string, values?: MessageValues): string => {
    try {
      if (!merged.fallbacks.has(key)) return active(key as MessageKey, values);
    } catch {
      /* Retry the original English ICU message, without logging parameters. */
    }
    try {
      return en(key as MessageKey, values);
    } catch {
      return SAFE_ERROR;
    }
  };
}
