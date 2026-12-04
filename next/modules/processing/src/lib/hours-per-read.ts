/**
 * The hour rows the pass holds as text at once. Each is read, cut into points and let go before the
 * next is asked for, so the raw text held is this many hours whatever the window: at 2,300 points
 * of 900 bytes an hour that is about 8 MB, where the whole of 36 hours would be about 75 MB.
 */
export const hoursPerRead = 4;
