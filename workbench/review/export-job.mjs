import { parentPort, workerData } from 'node:worker_threads'
import { exportVideo } from './export.mjs'
const { root, video, options } = workerData
try {
  const output = await exportVideo(root, video, {
    ...options,
    onProgress: (percent, text) => parentPort.postMessage({ percent, text }),
  })
  parentPort.postMessage({ output })
} catch (e) {
  parentPort.postMessage({ error: e.message })
}
