/**
 * A network has a decimal prefix of at least 1 and at most one bit short of the address length:
 * `/0` (or an empty prefix, which reads as 0) trusts every socket, `/32` and `/128` one host.
 */
const isNetwork = (range: string): boolean => {
  const [address = '', prefix = ''] = range.split('/');
  return (
    /^\d{1,3}$/.test(prefix) &&
    Number(prefix) >= 1 &&
    Number(prefix) < (address.includes(':') ? 128 : 32)
  );
};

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
    if (!isNetwork(range)) {
      throw new Error(
        `TRAIL_TRUSTED_PROXIES: "${range}" is not a network (a bare host, a /32 or /128 host, an empty or /0 prefix): name the edge's network as a CIDR range`,
      );
    }
  }
  return ranges;
}
