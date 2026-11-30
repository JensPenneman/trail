import type { LookupAddress } from "node:dns";
import type { NetworkInterfaceInfo, networkInterfaces } from "node:os";
import { describe, expect, it } from "vitest";
import { ownNetworkLookup } from "../../src/mirror/ownNetworks";

type Interfaces = ReturnType<typeof networkInterfaces>;

const entry = (address: string, cidr: string, family: "IPv4" | "IPv6", internal = false) =>
  ({ address, netmask: "", family, mac: "", internal, cidr, scopeid: 0 }) as NetworkInterfaceInfo;

/** A container on the proxy network 172.18.0.0/16, with an IPv6 address and a loopback. */
const interfaces: Interfaces = {
  lo: [entry("127.0.0.1", "127.0.0.1/8", "IPv4", true), entry("::1", "::1/128", "IPv6", true)],
  eth0: [
    entry("172.18.0.5", "172.18.0.5/16", "IPv4"),
    entry("fd00:18::5", "fd00:18::5/64", "IPv6"),
  ],
};

function lookupOf(...answers: LookupAddress[]) {
  const lookup = ownNetworkLookup(() => interfaces, ((
    _host: string,
    _options: unknown,
    callback: (e: null, a: LookupAddress[]) => void,
  ) => callback(null, answers)) as never);
  return new Promise<{ error: NodeJS.ErrnoException | null; address: unknown }>((resolve) => {
    lookup("peer", { all: true }, (error, address) => resolve({ error, address }));
  });
}

describe("the forwarder's lookup (R3 / design 4.4: only a container on its own networks)", () => {
  it.each([
    ["an address of its own proxy network", { address: "172.18.9.9", family: 4 }],
    ["an address of its own IPv6 subnet", { address: "fd00:18::77", family: 6 }],
  ])("answers for %s", async (_name, answer) => {
    const { error, address } = await lookupOf(answer);
    expect(error).toBeNull();
    expect(address).toEqual([answer]);
  });

  it.each([
    ["a public address", { address: "93.184.216.34", family: 4 }],
    ["an address on the LAN", { address: "192.168.1.20", family: 4 }],
    ["another bridge network", { address: "172.19.0.2", family: 4 }],
    ["loopback", { address: "127.0.0.1", family: 4 }],
    ["IPv6 loopback", { address: "::1", family: 6 }],
    ["a public IPv6 address", { address: "2606:2800:220:1::1", family: 6 }],
  ])("refuses %s", async (_name, answer) => {
    const { error } = await lookupOf(answer);
    expect(error?.code).toBe("ERR_MIRROR_ADDRESS");
  });

  it("refuses a name when any one of its addresses is outside", async () => {
    const { error } = await lookupOf(
      { address: "172.18.9.9", family: 4 },
      { address: "93.184.216.34", family: 4 },
    );
    expect(error?.code).toBe("ERR_MIRROR_ADDRESS");
  });

  it("refuses a name with no address", async () => {
    expect((await lookupOf()).error?.code).toBe("ERR_MIRROR_ADDRESS");
  });
});
