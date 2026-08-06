interface WaveformRequest {
  channels: Float32Array[];
  bins: number;
}

self.onmessage = (event: MessageEvent<WaveformRequest>) => {
  const { channels, bins } = event.data;
  const sampleCount = channels[0]?.length ?? 0;
  const blockSize = Math.max(1, Math.floor(sampleCount / bins));
  const peaks = new Float32Array(bins);
  for (let bin = 0; bin < bins; bin += 1) {
    const start = bin * blockSize;
    const end = Math.min(sampleCount, start + blockSize);
    let peak = 0;
    for (let index = start; index < end; index += 1) {
      for (const channel of channels) peak = Math.max(peak, Math.abs(channel[index] ?? 0));
    }
    peaks[bin] = peak;
  }
  self.postMessage(peaks, { transfer: [peaks.buffer] });
};

export {};
