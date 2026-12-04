/** The configuration of the backend, fixed at first set-up: what setup creates it with and what the tests start it with. */
export const backendConfigOf = () => ({
  // Sessions as production Trail's last 30 days idle, at most 30 days in all; a password of 15 characters.
  auth: { sessionIdleMinutes: 43_200, sessionAbsoluteDays: 30, minPasswordLength: 15 },
});
