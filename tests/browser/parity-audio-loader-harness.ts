import { AudioLoader, LoadContext } from "@aura3d/assets";

function pcmWaveUrl(sampleRate: number, frameCount: number): string {
  const bytes = new Uint8Array(44 + 2 * frameCount);
  const header = new DataView(bytes.buffer);
  const encoder = new TextEncoder();
  bytes.set(encoder.encode("RIFF"), 0);
  bytes.set(encoder.encode("WAVEfmt "), 8);
  bytes.set(encoder.encode("data"), 36);
  header.setUint32(4, bytes.length - 8, true);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, 2 * sampleRate, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(40, 2 * frameCount, true);
  header.setInt16(44, 16_384, true);
  return `data:audio/wav;base64,${btoa(String.fromCharCode(...bytes))}`;
}

export async function probeAudioLoader() {
  const sampleRate = 48_000;
  const frameCount = 128;
  const request = { url: pcmWaveUrl(sampleRate, frameCount) };
  const context = new OfflineAudioContext(1, frameCount, sampleRate);
  const { buffer } = await new AudioLoader(context).load(request, new LoadContext());

  const owner = new AbortController();
  let lateDecode: Promise<AudioBuffer> | undefined;
  const loader = new AudioLoader({
    decodeAudioData(bytes) {
      lateDecode = context.decodeAudioData(bytes);
      owner.abort();
      return lateDecode;
    }
  });
  const progress: string[] = [];
  const cancellation = await loader.load({
    ...request,
    onProgress: (event) => { progress.push(event.phase); }
  }, new LoadContext({ signal: owner.signal })).then(
    () => "delivered",
    (error: Error) => {
      if (error.name !== "AbortError") throw error;
      return error.name;
    }
  );
  const late = await lateDecode;
  return {
    frames: buffer.length,
    channels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
    impulse: buffer.getChannelData(0)[0]!,
    cancellation,
    lateFrames: late?.length,
    completeEvents: progress.filter((phase) => phase === "complete").length
  };
}
