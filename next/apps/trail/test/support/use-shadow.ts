import { afterEach } from 'vitest';
import { startShadow } from './start-shadow.ts';

/** Registers the stop of the shadow after each test; answers the function that starts one. */
export function useShadow() {
  let shadow: Awaited<ReturnType<typeof startShadow>> | undefined;
  afterEach(async () => {
    await shadow?.runtime.stop();
    shadow = undefined;
  });
  return async () => {
    shadow = await startShadow();
    return shadow;
  };
}
