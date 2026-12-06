/**
 * Decodes a base64 string into a Uint8Array.
 */
export function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Merges multiple complete WAV buffers (same sample rate/bit depth/channels,
 * e.g. Gemini 3.8 TTS unary 24kHz mono 16-bit WAV clips) into one valid WAV Blob.
 * Strips the 44-byte RIFF header from every clip after the first and updates
 * RIFF chunk size (bytes 4..7) and data subchunk size (bytes 40..43).
 */
export function mergeWavBuffers(wavBuffers: Uint8Array<ArrayBuffer>[]): Blob {
  if (wavBuffers.length === 0) {
    return new Blob([], { type: "audio/wav" });
  }
  if (wavBuffers.length === 1) {
    return new Blob([wavBuffers[0]], { type: "audio/wav" });
  }

  const HEADER_SIZE = 44;
  // Insert a clean 350ms silence gap between paragraphs (24000 Hz * 2 bytes * 0.35s = 16800 bytes)
  const SILENCE_BYTES = 16800;

  let totalPcmLength = 0;
  for (let i = 0; i < wavBuffers.length; i++) {
    const pcmLen = Math.max(0, wavBuffers[i].byteLength - HEADER_SIZE);
    totalPcmLength += pcmLen;
    if (i < wavBuffers.length - 1) {
      totalPcmLength += SILENCE_BYTES;
    }
  }

  const merged = new Uint8Array(HEADER_SIZE + totalPcmLength);
  // Copy header from first clip
  merged.set(wavBuffers[0].subarray(0, HEADER_SIZE), 0);

  const view = new DataView(merged.buffer);
  // Update RIFF chunk size = 36 + data size
  view.setUint32(4, 36 + totalPcmLength, true);
  // Update data subchunk size
  view.setUint32(40, totalPcmLength, true);

  let offset = HEADER_SIZE;
  for (let i = 0; i < wavBuffers.length; i++) {
    const pcm = wavBuffers[i].subarray(HEADER_SIZE);
    merged.set(pcm, offset);
    offset += pcm.byteLength;
    if (i < wavBuffers.length - 1) {
      // Zero-filled Uint8Array already represents digital silence
      offset += SILENCE_BYTES;
    }
  }

  return new Blob([merged], { type: "audio/wav" });
}
