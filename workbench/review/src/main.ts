import { createApp } from 'vue'
import App from './App.vue'
import './theme.css'
async function boot() {
  const info = await fetch('./runtime')
  const { names, error, dual } = await info.json()
  if (!info.ok) throw Error(error + '。工程未改写，请从备份恢复或使用配套工作台。')
  async function load(src: string) {
    await new Promise<void>((resolve, reject) => {
      const tag = document.createElement('script')
      tag.src = src
      tag.onload = () => resolve()
      tag.onerror = () => reject(Error('无法加载已固定的运行库，请检查工程 runtime 目录及对应版本。'))
      document.head.appendChild(tag)
    })
  }
  for (const name of names) if (name !== 'player.js') await load('./engine/' + name)
  if (dual) {
    await load('./previous.js')
    const previous = window.ReviewPlayer
    await load('./next.js')
    const next = window.ReviewPlayer
    // Route each snapshot to its pinned engine, including both sides of a comparison.
    window.ReviewPlayer = {
      ...next,
      draw(ctx, v, t, images) {
        return (v.runtime === 2 ? next : previous).draw(ctx, v, t, images)
      },
      objects(v, t) {
        return (v.runtime === 2 ? next : previous).objects(v, t)
      },
    }
  } else await load('./engine/player.js')
  createApp(App).mount('#app')
}
boot().catch((error) => {
  document.body.textContent = error.message
})
