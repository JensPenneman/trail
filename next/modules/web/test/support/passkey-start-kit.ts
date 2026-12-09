/** The made-up person the stubbed start is signed in as. */
const person = {
  id: '0190c0de-0000-7000-8000-0000000000aa',
  email: 'ada@example.test',
  isAdmin: true,
  timeZone: 'Europe/Brussels',
};

/**
 * The call a registration start is given, with the module's answers stubbed: the person is read as
 * `people.me` answers, and the handle nonce of each `auth.startPasskeyRegistration` is pushed to `sent`.
 */
export const startCall = (sent: string[]) =>
  ({
    ctx: { session: { principal: { kind: 'user' } } },
    request: new Request('https://trail.test/api/me/passkeys/options'),
    body: undefined,
    invoke: async (action: string, input: { handleNonce?: string }) => {
      if (action === 'people.me') return person;
      sent.push(input.handleNonce ?? '');
      return {
        ceremonyId: '0190c0de-0000-7000-8000-000000000001',
        options: { user: { id: 'h' } },
      };
    },
  }) as never;
