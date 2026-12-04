/** Invalid environment: `issues` lists every problem as `VARIABLE: message`. */
export class SettingsError extends Error {
  readonly issues: readonly string[];
  constructor(issues: readonly string[]) {
    super(`Invalid configuration:\n  ${issues.join('\n  ')}`);
    this.name = 'SettingsError';
    this.issues = issues;
  }
}
