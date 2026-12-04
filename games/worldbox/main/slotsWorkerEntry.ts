// Build entry for the save worker (dist-electron/worldboxSlots.js, see vite.config.mts): WorldBox
// save slots are parsed, checked, repaired and restored in a worker thread of their own.
import { parentPort } from 'worker_threads'
import { handle, SlotError, type WorkerRequest } from './studio/slotsWorker'

parentPort?.on('message', (m: { id: number; req: WorkerRequest }) => {
  try {
    parentPort!.postMessage({ id: m.id, ok: true, value: handle(m.req) })
  } catch (err) {
    parentPort!.postMessage({ id: m.id, ok: false, error: (err as Error).message || String(err), code: err instanceof SlotError ? err.code : undefined })
  }
})
