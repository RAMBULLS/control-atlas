// The build supplies one release identity to the document, its arrival
// requests and the lazy loader. Standalone, unbundled tests have no release.
export const RUNTIME_CACHE_VERSION = globalThis.__CONTROL_ATLAS_DATA_REVISION__ || "development";
