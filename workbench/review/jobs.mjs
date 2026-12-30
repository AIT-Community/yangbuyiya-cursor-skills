import { Worker } from 'node:worker_threads'
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'

export function startExport(session, video, options) {
  const jobs = (session.jobs ??= new Map())
  for (const entry of jobs.values())
    if (entry.status === 'running') throw Error('此工程已有导出任务，请稍后重试')
  const job = {
    id: randomUUID(),
    version: options.version,
    format: options.format,
    status: 'running',
    percent: 0,
    text: '正在准备',
  }
  // Worker data is cloned synchronously so later edits cannot alter this job.
  const worker = new Worker(new URL('./export-job.mjs', import.meta.url), {
    workerData: { root: session.root, video, options },
    execArgv: [],
  })
  jobs.set(job.id, job)
  if (jobs.size > 16) jobs.delete(jobs.keys().next().value)
  function fail(message) {
    Object.assign(job, { status: 'failed', text: message })
  }
  worker.on('message', (message) => {
    if (message.error) fail(message.error)
    else if (message.output)
      Object.assign(job, {
        status: 'done',
        output: message.output,
        name: basename(message.output),
        percent: 100,
        text: '已生成',
      })
    else if (message.percent != null) Object.assign(job, message)
  })
  worker.once('error', (e) => fail(e.message))
  worker.once('exit', () => {
    if (job.status === 'running') fail('导出意外中断，请重试')
  })
  return publicJob(job)
}
export function publicJob(job) {
  if (!job) return null
  const { output, ...info } = job
  return info
}
