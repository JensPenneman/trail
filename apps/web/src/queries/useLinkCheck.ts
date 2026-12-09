import { useQuery } from "@tanstack/react-query";
import { apiPaths } from "@trail/contracts/apiPaths";
import { linkInfoResponseSchema } from "@trail/contracts/auth";
import { apiFetch } from "../api/apiFetch";
import { queryKeys } from "../api/queryKeys";

/**
 * What a passkey link is for, before it is used. The token goes in the request
 * body, so neither the address nor the query key holds it; an empty token asks nothing.
 */
export function useLinkCheck(token: string) {
  return useQuery({
    queryKey: queryKeys.linkCheck,
    queryFn: ({ signal }) =>
      apiFetch(apiPaths.auth.passkeyLink, linkInfoResponseSchema, {
        method: "POST",
        body: { token },
        signal,
      }),
    enabled: token !== "",
    // The link is single use; re-checking it in the background would only race the ceremony.
    // With no copy kept after the page, a later visit with another link never sees this answer.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}
