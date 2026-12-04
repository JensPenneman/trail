import { runSetup } from '../../ops/run-setup.ts';

/** The setup step with its two streams collected: the exit code, the lines it printed and the lines it put on the error stream. */
export async function setupLines(
  env: Record<string, string | undefined>,
  deps: Parameters<typeof runSetup>[2] = {},
) {
  const printed: string[] = [];
  const errors: string[] = [];
  const code = await runSetup(
    env,
    { out: (text) => printed.push(text), err: (text) => errors.push(text) },
    deps,
  );
  return { code, printed, errors };
}
