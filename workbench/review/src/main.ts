import { createApp } from 'vue'
import App from './App.vue'
import './theme.css'
async function boot() {
  const info = await fetch('./runtime')
  const { names, error, dual, fallback } = await info.json()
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
    if (!names.includes('hands.js')) await load('./studio-hands.js')
    const renderers = new Map<number, typeof window.ReviewPlayer>()
    for (const generation of [1, 2, 3]) {
      await load('./renderer-' + generation + '.js')
      renderers.set(generation, window.ReviewPlayer)
    }
    const current = window.ReviewPlayer
    const resolve = (id?: number) => renderers.get(id ?? fallback) ?? current
    window.ReviewPlayer = {
      ...current,
      draw(ctx, v, t, images) {
        return resolve(v.runtime).draw(ctx, v, t, images)
      },
      objects(v, t) {
        return resolve(v.runtime).objects(v, t)
      },
      path(v, m) {
        const player = resolve(v.runtime)
        return (player.path ?? current.path)(v, m)
      },
      motion(v) {
        const player = resolve(v.runtime)
        return (player.motion ?? current.motion)(v)
      },
    }
  } else await load('./engine/player.js')
  createApp(App).mount('#app')
}
boot().catch((error) => {
  document.body.textContent = error.message
})
