/** One file of the build, read once at start. */
export interface StaticFile {
  readonly body: Uint8Array;
  readonly type: string;
  /** A weak validator of the content. */
  readonly etag: string;
}
