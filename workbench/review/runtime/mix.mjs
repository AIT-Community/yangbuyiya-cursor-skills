// Evaluate from absolute project time. The browser and the offline mixer share
// the same fades and speech windows, including after a seek or a clip trim.
export function musicEnvelope(video) {
  const m = video.music
  if (!m) return () => 0
  const { start, end, volume = 0.6, fadeIn = 0, fadeOut = 0 } = m
  const attack = 0.16,
    release = 0.42
  const speech = []
  if (m.duck && video.audio && (video.audioVolume ?? 1) > 0) {
    const clip = video.audioClip || { start: 0, end: video.duration }
    for (const cue of video.cues ?? []) {
      const a = Math.max(cue.start, clip.start)
      const b = Math.min(cue.end, clip.end)
      if (b <= a) continue
      const last = speech.at(-1)
      // Treat adjacent phrases as one to avoid pumping in tiny pauses.
      if (last && a - attack <= last.end + release) last.end = Math.max(b, last.end)
      else speech.push({ start: a, end: b })
    }
  }
  const smooth = (n) => n * n * (3 - 2 * n)
  return (time) => {
    if (time < start || time >= end) return 0
    let level = volume
    if (time < start + fadeIn) level *= smooth((time - start) / fadeIn)
    if (time > end - fadeOut) level *= smooth((end - time) / fadeOut)
    let lo = 0,
      hi = speech.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (speech[mid].end + release < time) lo = mid + 1
      else hi = mid
    }
    const cue = speech[lo]
    if (!cue || time <= cue.start - attack) return level
    const amount = time < cue.start ? (cue.start - time) / attack : Math.max(0, (time - cue.end) / release)
    return level * (0.55 + 0.45 * smooth(Math.min(1, amount)))
  }
}
