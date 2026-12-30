export type Peaks = { duration: number; data: Float32Array }
type Decoded = Pick<AudioBuffer, 'numberOfChannels' | 'getChannelData' | 'duration' | 'length'>

// Collapse all channels into a bounded peak envelope. Do not keep decoded PCM
// in Vue state, and do not cancel out opposite-phase stereo samples.
export function audioPeaks(buffer: Decoded): Peaks {
  const bins = Math.min(buffer.length, Math.ceil(buffer.duration * 240), 262144)
  const data = new Float32Array(bins)
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const pcm = buffer.getChannelData(channel)
    for (let i = 0; i < bins; i++) {
      const end = Math.floor(((i + 1) * buffer.length) / bins)
      let peak = data[i]
      for (let j = Math.floor((i * buffer.length) / bins); j < end; j++)
        peak = Math.max(peak, Math.abs(pcm[j]))
      data[i] = Math.min(1, peak)
    }
  }
  return { duration: buffer.duration, data }
}

// The source interval is independent of where a clip sits on the timeline.
export function clipPeaks(source: Peaks, offset: number, seconds: number, width: number) {
  const pixels = new Float32Array(width)
  const scale = source.data.length / source.duration
  for (let i = 0; i < width; i++) {
    const a = Math.max(0, Math.floor((offset + (i * seconds) / width) * scale))
    const b = Math.min(source.data.length, Math.ceil((offset + ((i + 1) * seconds) / width) * scale))
    let peak = 0
    for (let j = a; j < b; j++) peak = Math.max(peak, source.data[j])
    pixels[i] = peak
  }
  return pixels
}
