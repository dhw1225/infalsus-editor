export function silentWav(durationSeconds = 1, sampleRate = 8_000): Buffer {
  const sampleCount = Math.round(durationSeconds * sampleRate);
  const dataSize = sampleCount * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

export function portableProject(title: string, audio?: string): Buffer {
  return Buffer.from(JSON.stringify({
    schemaVersion: 2,
    format: "infalsus-portable-v2",
    manifest: {
      schemaVersion: 2,
      projectId: "portable-project",
      metadata: {
        title,
        artist: "",
        charter: "",
        illustrator: "",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      assets: audio ? { audio } : {},
      charts: [{ difficulty: "minimal", chartFile: "minimal.spc", level: "" }],
    },
    charts: { minimal: "chart(170.00,4)\n" },
  }), "utf8");
}
