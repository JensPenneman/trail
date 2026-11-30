import { lookup as dnsLookup } from "node:dns";
import { BlockList, type LookupFunction } from "node:net";
import { networkInterfaces } from "node:os";

type Interfaces = ReturnType<typeof networkInterfaces>;

/** The subnets of this container's own interfaces, loopback left out. */
function ownSubnets(interfaces: Interfaces): BlockList {
  const subnets = new BlockList();
  for (const entry of Object.values(interfaces).flat()) {
    if (entry === undefined || entry.internal || entry.cidr === null) continue;
    const [network = "", prefix = ""] = entry.cidr.split("/");
    subnets.addSubnet(network, Number(prefix), entry.family === "IPv4" ? "ipv4" : "ipv6");
  }
  return subnets;
}

/**
 * A name lookup for the forwarder's connection that answers only when every
 * address of the name lies in a subnet of this container's own interfaces:
 * so neither a search domain, a public name nor a host on the LAN can receive
 * a payload. The interfaces are read at each lookup.
 */
export function ownNetworkLookup(
  interfaces: () => Interfaces = networkInterfaces,
  resolve: typeof dnsLookup = dnsLookup,
): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { ...options, all: true }, (error, addresses) => {
      if (error !== null) return callback(error, []);
      const subnets = ownSubnets(interfaces());
      const inside = addresses.every((a) =>
        subnets.check(a.address, a.family === 4 ? "ipv4" : "ipv6"),
      );
      if (addresses.length === 0 || !inside) {
        return callback(
          Object.assign(new Error("address outside own networks"), { code: "ERR_MIRROR_ADDRESS" }),
          [],
        );
      }
      if (options.all === true) return callback(null, addresses);
      const [first] = addresses;
      return callback(null, first?.address ?? "", first?.family);
    });
  };
}
