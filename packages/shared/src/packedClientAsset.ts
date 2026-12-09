/** Desktop distributions store large, immutable offline assets beside their logical URL as gzip. */
export const isPackableClientAsset = (relativePath: string): boolean =>
  /^assets\/[^/]+-[\w-]{8}\.(?:wasm|otf|ttf|glb)$/u.test(relativePath);
