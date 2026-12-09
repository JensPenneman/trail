import { useQueryClient } from "@tanstack/react-query";
import { apiKeyWithSecretResponseSchema, type CreateApiKeyRequest } from "@trail/contracts/apiKey";
import { apiPaths } from "@trail/contracts/apiPaths";
import { useCallback } from "react";
import { apiFetch } from "../api/apiFetch";
import { queryKeys } from "../api/queryKeys";

/**
 * Makes a key and answers it, secret included, to the caller alone: no mutation keeps the answer, so
 * the secret lives in the dialog's state and nowhere in the query or mutation caches.
 */
export function useCreateApiToken() {
  const queryClient = useQueryClient();
  return useCallback(
    async (body: CreateApiKeyRequest) => {
      const created = await apiFetch(apiPaths.me.tokens, apiKeyWithSecretResponseSchema, {
        body,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.apiTokens });
      return created;
    },
    [queryClient],
  );
}
