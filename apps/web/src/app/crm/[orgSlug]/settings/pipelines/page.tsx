import { getAccessSnapshot } from "@crm/core/access";
import { PipelineService } from "@crm/core/records/pipeline-service";
import { PageTitle } from "@/components/shell/page-title";
import { requireSettingsOrg } from "@/lib/access/settings-gate";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { PipelinesScreen } from "@/modules/settings-pipelines/pipelines-screen";
import { forecasts } from "@/server/forecasts/service";
import {
  deletePipelineAction,
  reorderPipelinesAction,
  savePipelineAction,
  saveStagesAction,
} from "./actions";

export const generateMetadata = titleMetadata("shell.settings");

export default async function PipelinesSettingsPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const ctx = await requireSettingsOrg(orgSlug, "moduleCustomization");
  const categories = await forecasts().categories(ctx);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <PipelinesScreen
        settings={await new PipelineService(ctx, getAccessSnapshot).read()}
        categories={categories}
        actions={{
          saveStages: saveStagesAction.bind(null, orgSlug),
          savePipeline: savePipelineAction.bind(null, orgSlug),
          reorder: reorderPipelinesAction.bind(null, orgSlug),
          remove: deletePipelineAction.bind(null, orgSlug),
        }}
      />
    </>
  );
}
