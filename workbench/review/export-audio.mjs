// HTML 与 MP4 共用同一份解码后音轨。源文件仅从任务快照中读取。
import { join } from 'node:path';
import { convert, mediaInput, probe } from './export-media.mjs';

const rate = 48000;
const samples = seconds => Math.round(seconds * rate);

function decodedTrack(file, id, dir, index) {
  const { streams } = probe(file);
  if (streams.length !== 1 || streams[0].codec_type !== 'audio')
    throw Error('音频 ' + id + ' 必须是单音轨文件，不支持封面、视频或其他附加流');
  // 去除容器中编码器填充时长的影响，先按源采样率解码，裁剪后再统一采样率。
  const path = join(dir, 'decoded-' + index + '.wav');
  convert([...mediaInput(file), '-map', '0:a:0', '-map_metadata', '-1', '-c:a', 'pcm_f32le', path],
    undefined, '解码音频 ' + id);
  const track = probe(path).streams[0];
  const length = Number(track?.duration);
  if (!(length > 0)) throw Error('音频 ' + id + ' 未解码到有效声音');
  return { path, length, sampleRate: Number(track.sample_rate), mono: track.channels === 1 };
}

export function mixAudio(dir, video, sources) {
  const tracks = new Map();
  for (const [id, file] of sources) tracks.set(id, decodedTrack(file, id, dir, tracks.size));
  const inputs = [], filters = [], labels = [];
  function add(id, start, end, inPoint = 0) {
    const track = tracks.get(id);
    if (!(start >= 0 && start < end && end <= video.duration && inPoint >= 0 && inPoint < track.length))
      throw Error('音频 ' + id + ' 的起止或素材入点无效');
    const from = Math.ceil(inPoint * track.sampleRate - 1e-8);
    const until = Math.ceil((end - start + inPoint) * track.sampleRate - 1e-8);
    const n = labels.length;
    inputs.push(...mediaInput(track.path));
    const stereo = track.mono ? ',pan=stereo|c0=c0|c1=c0' : ',aformat=channel_layouts=stereo';
    filters.push('[' + n + ':a]atrim=start_sample=' + from + ':end_sample=' + until +
      ',asetpts=PTS-STARTPTS' + stereo + ',aresample=' + rate + ',adelay=' + samples(start) + 'S:all=1[a' + n + ']');
    labels.push('[a' + n + ']');
  }
  if (video.audio) {
    const { length, sampleRate } = tracks.get(video.audio);
    const clip = video.audioClip;
    if (!clip && length > video.duration + .5 / sampleRate)
      throw Error('配音超过视频时长 ' + (length - video.duration).toFixed(3) + ' 秒，请先调整配音或明确裁剪范围');
    if (clip && (clip.inPoint ?? 0) + clip.end - clip.start > length + .5 / sampleRate)
      throw Error('配音裁剪范围超过源音频实际时长，请检查素材入点与出点');
    add(video.audio, clip?.start ?? 0, clip?.end ?? video.duration, clip?.inPoint);
  }
  for (const click of video.cursor?.clicks ?? []) {
    if (!click.sound) continue;
    const time = globalThis.ReviewPlayer.eventTime(click.at, video.fps) + (click.soundOffset ?? 0);
    add(click.sound, time, video.duration);
  }
  const file = join(dir, 'voice.wav');
  const count = samples(video.duration);
  filters.push(labels.join('') + 'amix=inputs=' + labels.length + ':normalize=0,apad=whole_len=' + count +
    ',atrim=end_sample=' + count + '[mixed]');
  convert([...inputs, '-filter_complex', filters.join(';'), '-map', '[mixed]', '-map_metadata', '-1',
    '-ac', '2', '-ar', String(rate), '-c:a', 'pcm_s16le', file], undefined, '混合配音和点击音效');
  if (!(Math.abs(Number(probe(file).streams[0]?.duration) - video.duration) < 1 / rate))
    throw Error('音轨与视频时长不一致');
  return file;
}
