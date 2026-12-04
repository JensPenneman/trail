/** The whole epoch seconds of an ISO text. */
export const secondsOf = (text: string): number => Math.floor(Date.parse(text) / 1000);
