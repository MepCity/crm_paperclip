import { sql } from "drizzle-orm";
import type { OrgRole } from "./types";

/**
 * The role of a row of `memberships`, wherever one is asked for. The profile decides it; the
 * column is a copy, which counts only for somebody who has no profile yet.
 */
export const memberRole = () => sql<OrgRole>`COALESCE(
  (SELECT CASE WHEN p.kind = 'administrator' THEN 'admin' ELSE 'member' END
    FROM member_access a
    JOIN access_profiles p ON p.organization_id = a.organization_id AND p.id = a.profile_id
    WHERE a.organization_id = memberships.organization_id AND a.user_id = memberships.user_id),
  memberships.role)`;
