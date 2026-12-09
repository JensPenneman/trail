import { useQuery } from "@tanstack/react-query";
import { apiKeyListResponseSchema } from "@trail/contracts/apiKey";
import { apiPaths } from "@trail/contracts/apiPaths";
import { apiFetch } from "../api/apiFetch";
import { queryKeys } from "../api/queryKeys";

/** The signed-in person's API keys, newest first, revoked and expired ones too. */
export function useApiTokens() {
  return useQuery({
    queryKey: queryKeys.apiTokens,
    queryFn: ({ signal }) => apiFetch(apiPaths.me.tokens, apiKeyListResponseSchema, { signal }),
    select: (response) => response.tokens,
  });
}
