/**
 * Database Worker scaffolding for @sqlite.org/sqlite-wasm + opfs-sahpool.
 * Checks OPFS availability in worker context and reports exact persistence capability
 * without faking SQLite WASM when the optional npm package is not bundled.
 */
self.onmessage = async (event) => {
  const { id, action } = event.data || {};
  if (action === 'CHECK_CAPABILITIES') {
    const hasOpfs = !!(self.navigator && self.navigator.storage && self.navigator.storage.getDirectory);
    const hasSharedArrayBuffer = typeof self.SharedArrayBuffer !== 'undefined';
    self.postMessage({
      id,
      ok: true,
      result: {
        hasOpfs,
        hasSharedArrayBuffer,
        recommendedVfs: hasOpfs ? 'opfs-sahpool (no COOP/COEP required)' : 'local-storage-export',
        sqliteWasmBundled: false
      }
    });
    return;
  }
  self.postMessage({ id, ok: false, error: `Unknown db-worker action: ${action}` });
};
