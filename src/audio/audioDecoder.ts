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
  const worker = new Worker(new URL("../workers/waveform.worker.ts", import.meta.url), { type: "module" });
  return new Promise<AudioAnalysisData>((resolve) => {
    worker.onmessage = (event: MessageEvent<AudioAnalysisData>) => {
      resolve(event.data);
      worker.terminate();
    };
    worker.onerror = () => {
      resolve(createAudioAnalysisDataSync(buffer));
      worker.terminate();
    };
    worker.postMessage({ channels, sampleRate: buffer.sampleRate }, transfer);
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
