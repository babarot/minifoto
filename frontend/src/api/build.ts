/**
 * The build of the UI this page is, which the server puts into it. There is
 * none when Vite serves the page in development.
 */
export function pageBuild(): string | undefined {
  return document.querySelector<HTMLMetaElement>('meta[name="minifoto-build"]')?.content || undefined
}
