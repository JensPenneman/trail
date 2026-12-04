/**
 * The tenant-wide rates of the shadow's backend, per minute. The mirror's route is open to every
 * caller that can reach it, and each caller address has its own rate (`core.principalRequestRate`,
 * 1,200 a minute), but all of them draw on these three: at the defaults (3,000 to 6,000) a few
 * addresses without the key could empty them and production's signed messages would be answered 429.
 * The platform's installer makes the proxy network a /24, so at most 254 addresses reach the shadow;
 * 254 x 1,200 = 304,800 is the most they can ask for between them, and 400,000 stays above it.
 */
const tenantWideRate = '400000/1m';
/** The same rate in the form the control store keeps it (its canonical form: the time in milliseconds). */
const storedRate = '400000/60000ms';
const tenantWideRates = ['core.commandRate', 'core.requestRate', 'core.queryRate'] as const;

/** The configuration of the shadow's backend, with the mirror's key sealed into it: what setup creates it with and what the tests start it with. */
export const backendConfigOf = (key: string, keyId: string) => ({
  // Sessions as production Trail's last 30 days idle, at most 30 days in all; a password of 15 characters.
  auth: { sessionIdleMinutes: 43_200, sessionAbsoluteDays: 30, minPasswordLength: 15 },
  core: { quotas: Object.fromEntries(tenantWideRates.map((name) => [name, tenantWideRate])) },
  tracks: { mirrorKey: key, mirrorKeyId: keyId },
});

/** Whether a backend as the control store lists it holds the tenant-wide rates of `backendConfigOf`. */
export const holdsTenantWideRates = (config: unknown) => {
  const quotas = (config as { core?: { quotas?: Record<string, unknown> } } | undefined)?.core
    ?.quotas;
  return tenantWideRates.every((name) => quotas?.[name] === storedRate);
};
