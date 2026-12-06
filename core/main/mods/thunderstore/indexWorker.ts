// The worker thread that holds one community's Thunderstore index (built as its own file,
// modIndex.js, next to main.js). Messages: { id, req: IndexRequest } in,
// { id, ok, value | error } out. workerData: IndexHostDeps without fetch.

import { parentPort, workerData } from 'worker_threads'
import { IndexHost, type IndexHostDeps, type IndexRequest } from './indexHost'
import { errorText } from '../../../../shared/errorText'

const host = new IndexHost(workerData as IndexHostDeps)

parentPort?.on('message', async (m: { id: number; req: IndexRequest }) => {
  try {
    parentPort!.postMessage({ id: m.id, ok: true, value: await host.handle(m.req) })
  } catch (e) {
    parentPort!.postMessage({ id: m.id, ok: false, error: errorText(e) })
  }
})
