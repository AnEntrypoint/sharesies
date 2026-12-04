import { Worker } from 'node:worker_threads'

export function dieAfter(ms) {
  new Worker(`setTimeout(() => process.kill(process.pid, 'SIGKILL'), ${Number(ms)})`, { eval: true }).unref()
}
