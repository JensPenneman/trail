import { afterEach } from 'vitest';
import { startShadow } from './start-shadow.ts';

/** Registers the stop of the shadow after each test; answers the function that starts one (with the options `startShadow` takes). */
export function useShadow() {
  let shadow: Awaited<ReturnType<typeof startShadow>> | undefined;
  afterEach(async () => {
    await shadow?.runtime.stop();
    shadow = undefined;
  });
  return async (options?: Parameters<typeof startShadow>[0]) => {
    shadow = await startShadow(options);
    return shadow;
  };
}
