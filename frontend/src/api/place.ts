/**
 * The path the UI is served under, with a slash at its end. The server puts
 * it into the page as the base: it starts with the token, which is known only
 * when the server runs.
 */
export function basePath(baseURI: string): string {
  return new URL('.', baseURI).pathname
}
