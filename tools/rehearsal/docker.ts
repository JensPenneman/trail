import { bounded, type Exec, type Spec } from "./exec.ts";
import { listed, owner, ownImage, project } from "./names.ts";

interface RunSpec {
  name: string;
  image: string;
  network?: string;
  /** [volume, path in the container, read only] */
  volumes?: [string, string, boolean?][];
  /** Variables the container takes from this process's environment (`-e NAME`): no value on a command line. */
  env?: string[];
  /** Further flags that name nothing (limits, `--init`, `--read-only`): one that names a volume, a network or a mount is refused. */
  flags?: string[];
  detach?: boolean;
  command?: string[];
}

/**
 * Every docker command of the rehearsal goes through here, and every name in it through `listed`:
 * a call that names anything else throws before docker is started. Everything made carries the
 * owner label of its part.
 */
export function dockerOf(exec: Exec, part: string, external: readonly string[]): Docker {
  return {
    ...commands(exec, part, external),
    /** The same commands for the length of one step: its signal ends them, and none starts after it. */
    within: (signal) => dockerOf(bounded(exec, signal), part, external),
  };
}

function commands(exec: Exec, part: string, external: readonly string[]) {
  const label = ["--label", `${owner}=${part}`];
  const image = (tag: string) => {
    if (!ownImage.test(tag) && !external.includes(tag))
      throw new Error(`image ${tag} is not on the list`);
    return tag;
  };
  const container = (name: string) => listed("containers", name);
  const runArgs = (spec: RunSpec, mode: string) => [
    "run",
    mode,
    "--name",
    container(spec.name),
    ...label,
    ...runFlags(spec),
    image(spec.image),
    ...(spec.command ?? []),
  ];
  return {
    run: (spec: RunSpec, run?: Spec) => exec.run(runArgs(spec, spec.detach ? "-d" : "--rm"), run),
    pipe: (first: RunSpec, second: { container: string; command: string[] }, run?: Spec) =>
      exec.pipe(
        runArgs(first, "--rm"),
        ["exec", "-i", container(second.container), ...second.command],
        run,
      ),
    inContainer: (name: string, command: string[], run?: Spec) =>
      exec.run(
        [
          "exec",
          ...(run?.input === undefined ? [] : ["-i"]),
          ...Object.entries(run?.inside ?? {}).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
          container(name),
          ...command,
        ],
        run,
      ),
    inspect: (kind: "containers" | "volumes" | "networks", name: string, format?: string) =>
      exec.run([
        kind === "containers" ? "container" : kind.slice(0, -1),
        "inspect",
        ...(format === undefined ? [] : ["-f", format]),
        listed(kind, name),
      ]),
    logs: (name: string) => exec.run(["logs", container(name)]),
    stop: (name: string, graceS: number) =>
      exec.run(["stop", "--timeout", String(graceS), container(name)]),
    remove: (kind: "containers" | "volumes" | "networks", name: string) =>
      exec.run(
        kind === "containers"
          ? ["rm", "-f", "-v", listed(kind, name)]
          : [kind.slice(0, -1), "rm", listed(kind, name)],
      ),
    image: (tag: string, format: string) =>
      exec.run(["image", "inspect", "-f", format, image(tag)]),
    removeImage: (tag: string) => exec.run(["image", "rm", image(tag)]),
    createVolume: (name: string) =>
      exec.run(["volume", "create", ...label, listed("volumes", name)]),
    createNetwork: (name: string, internal: boolean) =>
      exec.run([
        "network",
        "create",
        ...(internal ? ["--internal"] : []),
        ...label,
        listed("networks", name),
      ]),
    connect: (net: string, name: string, alias: string) =>
      exec.run(["network", "connect", "--alias", alias, listed("networks", net), container(name)]),
    disconnect: (net: string, name: string) =>
      exec.run(["network", "disconnect", listed("networks", net), container(name)]),
    build: (tag: string, context: string, dockerfile: string, args: string[], run?: Spec) =>
      exec.run(
        ["build", "--pull", "--tag", image(tag), ...label, "--file", dockerfile, ...args, context],
        run,
      ),
    /** The stack of the shadow as Launchway runs it (T28 F2): `compose` always with the rehearsal's project and files. */
    compose: (files: string[], sub: string[], run?: Spec) =>
      exec.run(["compose", "-p", project, ...files.flatMap((file) => ["-f", file]), ...sub], run),
  };
}

/** Flags that would name a volume, a network or a mount past the guard. */
const naming = /^(-v|--volume|--volumes-from|--mount|--network|--net)(=|$)/;

function runFlags(spec: RunSpec): string[] {
  if (spec.flags?.some((flag) => naming.test(flag))) throw new Error("a flag names a thing");
  return [
    ...(spec.network === undefined ? [] : ["--network", listed("networks", spec.network)]),
    ...(spec.volumes ?? []).flatMap(([volume, path, ro]) => [
      "--volume",
      `${listed("volumes", volume)}:${path}${ro ? ":ro" : ""}`,
    ]),
    ...(spec.env ?? []).flatMap((variable) => ["-e", variable]),
    ...(spec.flags ?? []),
  ];
}

export type Docker = ReturnType<typeof commands> & { within(signal: AbortSignal): Docker };
