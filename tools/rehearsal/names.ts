/** Every name the rehearsal makes, touches or removes: this list is all of it. Nothing else is ever named, and no name is matched by a pattern. */
export const project = "t24-rehearsal";
export const owner = "t24-rehearsal-owner";
/** Production's app: its container, and the address its host name gives it on t24-proxy (the Origin of the requests a browser would send). */
export const production = "t24-production";
export const origin = `http://${production}:8080`;
const stack = ["db", "roles", "migrate", "setup", "app"].map(
  (service) => `${project}-${service}-1`,
);

export const names = {
  containers: ["t24-probe", "t24-source", "t24-production", "t24-export", ...stack],
  volumes: ["t24-shadow-db", `${project}_ledger`, "t24-source-db", "t24-export"],
  networks: ["t24-proxy", "t24-net", `${project}_backend`],
} as const;

export const shadow = { app: stack[4] as string, db: stack[0] as string, alias: "t24-shadow" };

/** The images the rehearsal builds: t24-next:<commit> and t24-production:<commit>, the later commit's with `-m`. */
export const ownImage = /^t24-(next|production):[0-9a-f]{7,40}(-m)?$/;

export type Kind = keyof typeof names;

/** The name, when it is on the list of its kind; otherwise the call stops here, before any docker command. */
export function listed(kind: Kind, name: string): string {
  if (!(names[kind] as readonly string[]).includes(name))
    throw new Error(`${kind} ${name} is not on the list`);
  return name;
}
