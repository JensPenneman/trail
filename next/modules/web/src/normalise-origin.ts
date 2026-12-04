/** `scheme://host[:port]` of an http(s) address with no path, query or fragment, or undefined for anything else. */
export function normaliseOrigin(value: string): string | undefined {
  const url = URL.parse(value.trim());
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:')) return undefined;
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '') return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  return url.origin;
}
