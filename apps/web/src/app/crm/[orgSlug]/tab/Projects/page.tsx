import { getAccessSnapshot } from "@crm/core/access";
import { requireOrgContext } from "@/lib/session";
import { moduleIndexPage, modulePageMetadata } from "@/modules/module-route";
import { ProjectsIntro } from "@/modules/projects/projects-intro";

const moduleTab = "Projects";
type Props = { params: Promise<{ orgSlug: string }> };
const asModule = ({ params }: Props) => ({
  params: params.then(({ orgSlug }) => ({ orgSlug, moduleTab })),
});

export const generateMetadata = (props: Props) => modulePageMetadata(asModule(props));

/** The module, or what introduces it while the organization did not install it (ADR 0059). */
export default async function ProjectsPage(props: Props) {
  const { orgSlug } = await props.params;
  const ctx = await requireOrgContext(orgSlug);
  if (!(await getAccessSnapshot(ctx)).closedApps?.has("projects"))
    return moduleIndexPage(asModule(props));
  return <ProjectsIntro orgSlug={orgSlug} canStart={ctx.role === "admin"} />;
}
