import { buildWaveformData, type WaveformData } from "./waveform";

export interface DecodedAudioFile {
  name: string;
  buffer: AudioBuffer;
  durationUs: number;
  waveform: WaveformData;
}

export function createWaveformDataSync(buffer: AudioBuffer): WaveformData {
  const channels = Array.from(
    { length: buffer.numberOfChannels },
    (_, index) => buffer.getChannelData(index),
  );
  return buildWaveformData(channels, buffer.sampleRate);
}

export async function createWaveformData(buffer: AudioBuffer): Promise<WaveformData> {
  if (typeof Worker === "undefined") return createWaveformDataSync(buffer);
  const channels = Array.from(
    { length: buffer.numberOfChannels },
    (_, index) => buffer.getChannelData(index).slice(),
  );
  const transfer = channels.map((channel) => channel.buffer);
  const worker = new Worker(new URL("../workers/waveform.worker.ts", import.meta.url), { type: "module" });
  return new Promise<WaveformData>((resolve) => {
    worker.onmessage = (event: MessageEvent<WaveformData>) => {
      resolve(event.data);
      worker.terminate();
    };
    worker.onerror = () => {
      resolve(createWaveformDataSync(buffer));
      worker.terminate();
    };
    worker.postMessage({ channels, sampleRate: buffer.sampleRate }, transfer);
  });
}

export async function decodeAudioFile(
  context: AudioContext,
  file: File,
): Promise<DecodedAudioFile> {
  const data = await file.arrayBuffer();
  const buffer = await context.decodeAudioData(data.slice(0));
  return {
    name: file.name,
    buffer,
    durationUs: Math.round(buffer.duration * 1_000_000),
    waveform: await createWaveformData(buffer),
  };
}
