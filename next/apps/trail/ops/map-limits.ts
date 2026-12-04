/** The most ways and stops a tile may hold, nodes a way, characters a name, and characters of a tile's content (what one call of the command takes with room to spare). */
export const mapLimits = {
  ways: 50_000,
  pois: 20_000,
  nodes: 10_000,
  name: 500,
  content: 4 * 1024 * 1024,
  tiles: 200_000,
};
