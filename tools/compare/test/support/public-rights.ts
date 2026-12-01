import { owner } from "./server";

/** What PUBLIC may do on every database of the cluster, from the catalog (an empty acl is the default). */
export const publicRightsQuery = `SELECT d.datname || ' ' || a.privilege_type AS rights FROM pg_database d,
    aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a WHERE a.grantee = 0 ORDER BY 1`;

export const publicRights = (): Promise<string> => owner(publicRightsQuery);
