// The worker thread that holds the Thunderstore index (built as its own file next to main.js).
// Messages: { id, req: IndexRequest } in, { id, ok, value | error } out.

import { parentPort, workerData } from 'worker_threads'
import { IndexHost, type IndexRequest } from './modIndex'

const host = new IndexHost(workerData as { cacheDir: string; userAgent: string })

parentPort?.on('message', async (m: { id: number; req: IndexRequest }) => {
  try {
    parentPort!.postMessage({ id: m.id, ok: true, value: await host.handle(m.req) })
  } catch (e) {
    parentPort!.postMessage({ id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) })
  }
})
