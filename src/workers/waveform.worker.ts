import { buildAudioAnalysisData } from "../audio/waveform";

interface WaveformRequest {
  channels: Float32Array[];
  sampleRate: number;
}

self.onmessage = (event: MessageEvent<WaveformRequest>) => {
  const analysis = buildAudioAnalysisData(event.data.channels, event.data.sampleRate);
  self.postMessage(analysis, {
    transfer: [
      ...analysis.waveform.levels.map((level) => level.peaks.buffer),
      analysis.transientTimesUs.buffer,
    ],
  });
};

export {};
