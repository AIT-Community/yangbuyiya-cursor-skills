import type { Motion, Scene, Video, Visual } from '../src/model'

export function releaseTime(m: Motion): number
export function sharedElements(
  video: Video,
  scene: Scene,
  duration: number,
  before: boolean,
  player: Window['ReviewPlayer'],
): Visual[]
