import {
  buildAudioAnalysisData,
  type AudioAnalysisData,
  type WaveformData,
} from "./waveform";

export interface DecodedAudioFile {
  name: string;
  buffer: AudioBuffer;
  durationUs: number;
  waveform: WaveformData;
  transientTimesUs: Float64Array;
}

export function createAudioAnalysisDataSync(buffer: AudioBuffer): AudioAnalysisData {
  const channels = Array.from(
    { length: buffer.numberOfChannels },
    (_, index) => buffer.getChannelData(index),
  );
  return buildAudioAnalysisData(channels, buffer.sampleRate);
}

export function createWaveformDataSync(buffer: AudioBuffer): WaveformData {
  return createAudioAnalysisDataSync(buffer).waveform;
}

export async function createAudioAnalysisData(buffer: AudioBuffer): Promise<AudioAnalysisData> {
  if (typeof Worker === "undefined") return createAudioAnalysisDataSync(buffer);
  const channels = Array.from(
    { length: buffer.numberOfChannels },
    (_, index) => buffer.getChannelData(index).slice(),
  );
  const transfer = channels.map((channel) => channel.buffer);
  let worker: Worker;
  try {
    worker = new Worker(new URL("../workers/waveform.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return createAudioAnalysisDataSync(buffer);
  }
  return new Promise<AudioAnalysisData>((resolve) => {
    let settled = false;
    const finish = (analysis: AudioAnalysisData) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      resolve(analysis);
    };
    const fallback = () => finish(createAudioAnalysisDataSync(buffer));
    worker.onmessage = (event: MessageEvent<AudioAnalysisData>) => {
      finish(event.data);
    };
    worker.onerror = fallback;
    worker.onmessageerror = fallback;
    try {
      worker.postMessage({ channels, sampleRate: buffer.sampleRate }, transfer);
    } catch {
      fallback();
    }
  });
}

export async function createWaveformData(buffer: AudioBuffer): Promise<WaveformData> {
  return (await createAudioAnalysisData(buffer)).waveform;
}

export async function decodeAudioFile(
  context: AudioContext,
  file: File,
): Promise<DecodedAudioFile> {
  const data = await file.arrayBuffer();
  const buffer = await context.decodeAudioData(data.slice(0));
  const analysis = await createAudioAnalysisData(buffer);
  return {
    name: file.name,
    buffer,
    durationUs: Math.round(buffer.duration * 1_000_000),
    waveform: analysis.waveform,
    transientTimesUs: analysis.transientTimesUs,
  };
}
