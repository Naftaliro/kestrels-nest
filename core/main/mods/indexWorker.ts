// Build entry for the mod index worker (dist-electron/modIndex.js, see vite.config.mts): each
// Thunderstore game's package list runs in a worker thread of its own. The code is in
// ./thunderstore/indexWorker.ts.
import './thunderstore/indexWorker'
