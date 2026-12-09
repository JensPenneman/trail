/** The fixed answers of the tools: none of them repeats what the caller sent. */
export const mcpAnswers = {
  noDevice: 'No device of yours has that id or name.',
  ambiguous: 'More than one of your devices has that name: pass its id instead.',
  noDevices: 'You have no devices yet.',
  badRange: 'The range must end after it starts and span at most 31 days.',
  unavailable: 'The answer could not be given. Try again.',
} as const;
