import { getRecordService } from "@/lib/records";
import { loadWizardUse } from "@/server/wizard-use";
import { resolveCreatePrefillParams } from "../create-prefill-params";
import { FormPage } from "../late-pages";
import { ScreensOf } from "../module-pages";
import { type RouteProps, renderModuleRoute } from "../module-route";

const form = (props: RouteProps, kind: "create" | "edit" | "clone") =>
  renderModuleRoute(props, kind, async ({ route, module, context, query }) => {
    const { orgSlug, recordId } = route;
    const { apiName } = module;
    return (
      <ScreensOf module={apiName}>
        <FormPage
          orgSlug={orgSlug}
          currentUserId={context.userId}
          createPrefill={
            kind === "create" && props.searchParams
              ? await resolveCreatePrefillParams(getRecordService(context), apiName, query)
              : undefined
          }
          wizards={
            kind === "clone" ? undefined : await loadWizardUse(context, apiName, recordId, query)
          }
          recordId={kind === "edit" ? recordId : undefined}
          cloneSourceId={kind === "clone" ? recordId : undefined}
        />
      </ScreensOf>
    );
  });

export const moduleCreatePage = (props: RouteProps) => form(props, "create");
export const moduleEditPage = (props: RouteProps) => form(props, "edit");
export const moduleClonePage = (props: RouteProps) => form(props, "clone");
