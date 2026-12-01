import type { Shadow } from './start-shadow.ts';

interface SeenDraft {
  readonly kind: string;
  readonly entity: string;
  readonly expectedVersion?: number;
}

/**
 * Collects the update and archive drafts that the decisions of the named actions return, as the kernel
 * is about to apply them: the draft of a row the decision loaded carries that row's version.
 */
export function spyDrafts(shadow: Shadow, actions: readonly string[]): SeenDraft[] {
  const seen: SeenDraft[] = [];
  for (const action of actions) {
    const entry = shadow.runtime.app.registry.actions.get(action);
    if (entry === undefined) throw new Error(`the app has no ${action}`);
    const decide = entry.handler;
    Reflect.set(entry, 'handler', function* (input: unknown, ctx: unknown) {
      const decision = (yield* decide(input, ctx) as Generator) as
        | readonly SeenDraft[]
        | { readonly events?: readonly SeenDraft[] };
      const drafts = Array.isArray(decision)
        ? decision
        : ((decision as { events?: readonly SeenDraft[] }).events ?? []);
      seen.push(...drafts.filter((draft) => draft.kind === 'update' || draft.kind === 'archive'));
      return decision;
    });
  }
  return seen;
}
