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

export interface AudioAnalysisData {
  waveform: WaveformData;
  /** Sorted, integer-microsecond navigation anchors produced by the fixed standard detector. */
  transientTimesUs: Float64Array;
}

export const EMPTY_WAVEFORM: WaveformData = {
  sampleRate: 0,
  sampleCount: 0,
  levels: [],
};

export const EMPTY_AUDIO_ANALYSIS: AudioAnalysisData = {
  waveform: EMPTY_WAVEFORM,
  transientTimesUs: new Float64Array(),
};

const TRANSIENT_ENERGY_FLOOR_DB = -60;
const TRANSIENT_MIN_NOVELTY_DB = 3;
const TRANSIENT_SLOW_ENVELOPE_SECONDS = 0.05;
const TRANSIENT_ADAPTIVE_WINDOW_SECONDS = 1;
const TRANSIENT_LOCAL_MAX_SECONDS = 0.03;
const TRANSIENT_MIN_SPACING_SECONDS = 0.07;

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : (sorted[middle] ?? 0);
}

interface TransientCandidate {
  block: number;
  score: number;
  timeUs: number;
}

/**
 * Detects only navigation anchors. It deliberately does not infer tempo.
 * The fixed thresholds keep projects and tests deterministic across devices.
 */
export function detectTransientTimesUs(
  channels: readonly Float32Array[],
  sampleRate: number,
  blockFrames = WAVEFORM_BASE_BLOCK_FRAMES,
): Float64Array {
  const sampleCount = channels[0]?.length ?? 0;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || sampleCount === 0 || channels.length === 0) {
    return new Float64Array();
  }
  const hop = Math.max(1, Math.round(blockFrames));
  const blockCount = Math.ceil(sampleCount / hop);
  const energyDb = new Float64Array(blockCount);
  const peakSample = new Uint32Array(blockCount);
  for (let block = 0; block < blockCount; block += 1) {
    const start = block * hop;
    const end = Math.min(sampleCount, start + hop);
    let bestRms = 0;
    let bestPeak = 0;
    let bestPeakSample = start;
    for (const channel of channels) {
      let sumSquares = 0;
      for (let sample = start; sample < end; sample += 1) {
        const absolute = Math.abs(channel[sample] ?? 0);
        sumSquares += absolute * absolute;
        if (absolute > bestPeak) {
          bestPeak = absolute;
          bestPeakSample = sample;
        }
      }
      bestRms = Math.max(bestRms, Math.sqrt(sumSquares / Math.max(1, end - start)));
    }
    energyDb[block] = 20 * Math.log10(Math.max(1e-6, bestRms));
    peakSample[block] = bestPeakSample;
  }

  const hopSeconds = hop / sampleRate;
  const slowAlpha = 1 - Math.exp(-hopSeconds / TRANSIENT_SLOW_ENVELOPE_SECONDS);
  const novelty = new Float64Array(blockCount);
  let slowDb = -120;
  for (let block = 0; block < blockCount; block += 1) {
    const currentDb = energyDb[block] ?? -120;
    novelty[block] = Math.max(0, currentDb - slowDb);
    slowDb += slowAlpha * (currentDb - slowDb);
  }

  const adaptiveBlocks = Math.max(1, Math.round(TRANSIENT_ADAPTIVE_WINDOW_SECONDS / hopSeconds));
  const rawCandidates: TransientCandidate[] = [];
  for (let block = 0; block < blockCount; block += 1) {
    if ((energyDb[block] ?? -120) < TRANSIENT_ENERGY_FLOOR_DB) continue;
    const history = Array.from(novelty.slice(Math.max(0, block - adaptiveBlocks), block));
    const localMedian = median(history);
    const localMad = median(history.map((value) => Math.abs(value - localMedian)));
    const threshold = Math.max(TRANSIENT_MIN_NOVELTY_DB, localMedian + 3 * localMad);
    const score = novelty[block] ?? 0;
    if (score < threshold) continue;
    rawCandidates.push({
      block,
      score,
      timeUs: Math.round((peakSample[block] ?? block * hop) / sampleRate * 1_000_000),
    });
  }

  const localRadius = Math.max(1, Math.round(TRANSIENT_LOCAL_MAX_SECONDS / hopSeconds));
  const localMaxima = rawCandidates.filter((candidate) => {
    const start = Math.max(0, candidate.block - localRadius);
    const end = Math.min(blockCount - 1, candidate.block + localRadius);
    for (let block = start; block <= end; block += 1) {
      const score = novelty[block] ?? 0;
      if (score > candidate.score || (score === candidate.score && block < candidate.block)) return false;
    }
    return true;
  });

  const minimumSpacingUs = Math.round(TRANSIENT_MIN_SPACING_SECONDS * 1_000_000);
  const retained: TransientCandidate[] = [];
  for (const candidate of localMaxima) {
    const previous = retained.at(-1);
    if (!previous || candidate.timeUs - previous.timeUs >= minimumSpacingUs) {
      retained.push(candidate);
    } else if (candidate.score > previous.score) {
      retained[retained.length - 1] = candidate;
    }
  }
  return Float64Array.from(retained.map((candidate) => candidate.timeUs));
}

export function buildAudioAnalysisData(
  channels: readonly Float32Array[],
  sampleRate: number,
  baseBlockFrames = WAVEFORM_BASE_BLOCK_FRAMES,
): AudioAnalysisData {
  return {
    waveform: buildWaveformData(channels, sampleRate, baseBlockFrames),
    transientTimesUs: detectTransientTimesUs(channels, sampleRate, baseBlockFrames),
  };
}

export function adjacentTransientIndex(
  transientTimesUs: ArrayLike<number>,
  currentTimeUs: number,
  direction: -1 | 1,
): number | undefined {
  let low = 0;
  let high = transientTimesUs.length;
  const current = Math.round(currentTimeUs);
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((transientTimesUs[middle] ?? 0) <= current) low = middle + 1;
    else high = middle;
  }
  const index = direction > 0 ? low : low - 1 - ((transientTimesUs[low - 1] ?? NaN) === current ? 1 : 0);
  return index >= 0 && index < transientTimesUs.length ? index : undefined;
}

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
