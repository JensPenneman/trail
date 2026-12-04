const base64url = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

/** Whether a text has the shape of a device token: `trl_` and 43 base64url characters. */
export const isDeviceToken = (value: string): boolean =>
  value.length === 47 &&
  value.startsWith('trl_') &&
  [...value.slice(4)].every((char) => base64url.includes(char));
