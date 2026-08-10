import { buildWaveformData } from "../audio/waveform";

interface WaveformRequest {
  channels: Float32Array[];
  sampleRate: number;
}

self.onmessage = (event: MessageEvent<WaveformRequest>) => {
  const waveform = buildWaveformData(event.data.channels, event.data.sampleRate);
  self.postMessage(waveform, {
    transfer: waveform.levels.map((level) => level.peaks.buffer),
  });
};

export {};
