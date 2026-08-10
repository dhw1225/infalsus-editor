export const WAVEFORM_BASE_BLOCK_FRAMES = 256;

export interface WaveformLevel {
  blockFrames: number;
  peaks: Float32Array;
}

export interface WaveformData {
  sampleRate: number;
  sampleCount: number;
  levels: WaveformLevel[];
}

export const EMPTY_WAVEFORM: WaveformData = {
  sampleRate: 0,
  sampleCount: 0,
  levels: [],
};

export function buildWaveformData(
  channels: readonly Float32Array[],
  sampleRate: number,
  baseBlockFrames = WAVEFORM_BASE_BLOCK_FRAMES,
): WaveformData {
  const sampleCount = channels[0]?.length ?? 0;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || sampleCount === 0 || channels.length === 0) {
    return EMPTY_WAVEFORM;
  }
  const blockFrames = Math.max(1, Math.round(baseBlockFrames));
  const basePeaks = new Float32Array(Math.ceil(sampleCount / blockFrames));
  for (let bin = 0; bin < basePeaks.length; bin += 1) {
    const start = bin * blockFrames;
    const end = Math.min(sampleCount, start + blockFrames);
    let peak = 0;
    for (let sample = start; sample < end; sample += 1) {
      for (const channel of channels) peak = Math.max(peak, Math.abs(channel[sample] ?? 0));
    }
    basePeaks[bin] = peak;
  }

  const levels: WaveformLevel[] = [{ blockFrames, peaks: basePeaks }];
  let previous = basePeaks;
  let levelBlockFrames = blockFrames;
  while (previous.length > 1) {
    const next = new Float32Array(Math.ceil(previous.length / 2));
    for (let index = 0; index < next.length; index += 1) {
      next[index] = Math.max(previous[index * 2] ?? 0, previous[index * 2 + 1] ?? 0);
    }
    levelBlockFrames *= 2;
    levels.push({ blockFrames: levelBlockFrames, peaks: next });
    previous = next;
  }
  return { sampleRate, sampleCount, levels };
}
