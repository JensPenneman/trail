/** Domains and routes, previews, environment and node: meant for the deployment platform, which reads nothing here yet; keelwerk does not read it either. */
export const launchway: {
  readonly domains: readonly string[];
  readonly previews: boolean;
  readonly environment: Readonly<Record<string, string>>;
  readonly node: string | undefined;
} = {
  domains: [],
  previews: false,
  environment: {},
  node: undefined,
};
