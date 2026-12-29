import { sql } from "drizzle-orm";
import { pendingInvitation } from "../tenancy";

/** Whether anything but its members still names the role of a query on `access_roles r`. */
export const roleReferenced = () => sql`(EXISTS (SELECT 1 FROM access_roles c
          WHERE c.organization_id = r.organization_id AND c.parent_role_id = r.id)
        OR EXISTS (SELECT 1 FROM invitations
          WHERE invitations.organization_id = r.organization_id AND invitations.role_id = r.id
            AND ${pendingInvitation(new Date())})
        OR EXISTS (SELECT 1 FROM access_group_members g
          WHERE g.organization_id = r.organization_id AND g.member_id = r.id
            AND g.member_kind IN ('role', 'role_and_subordinates'))
        OR EXISTS (SELECT 1 FROM access_sharing_rules s
          WHERE s.organization_id = r.organization_id
            AND ((s.source_id = r.id AND s.source_kind <> 'group')
              OR (s.target_id = r.id AND s.target_kind <> 'group')))
        OR EXISTS (SELECT 1 FROM security_policies s
          WHERE s.organization_id = r.organization_id
            AND s.assignees @> jsonb_build_array(jsonb_build_object('id', r.id)))
        OR EXISTS (SELECT 1 FROM email_template_shares t
          WHERE t.organization_id = r.organization_id AND t.role_id = r.id)
        OR EXISTS (SELECT 1 FROM inventory_template_shares t
          WHERE t.organization_id = r.organization_id AND t.role_id = r.id)
        OR EXISTS (SELECT 1 FROM macro_shares t
          WHERE t.organization_id = r.organization_id AND t.role_id = r.id))`;
