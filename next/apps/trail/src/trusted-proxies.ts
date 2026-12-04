/**
 * The CIDR ranges of the proxies whose forwarding headers name the client address
 * (`TRAIL_TRUSTED_PROXIES`, comma separated). Ranges only: a proxy's own address changes, and a
 * single host trusted by mistake lets any client behind it choose its address.
 */
export function trustedProxiesOf(
  variables: Readonly<Record<string, string | undefined>>,
): string[] {
  const ranges = (variables.TRAIL_TRUSTED_PROXIES ?? '')
    .split(',')
    .map((range) => range.trim())
    .filter((range) => range.length > 0);
  for (const range of ranges) {
    if (!range.includes('/')) {
      throw new Error(
        `TRAIL_TRUSTED_PROXIES: "${range}" is a host, not a network: name the edge's network as a CIDR range`,
      );
    }
  }
  return ranges;
}
