/**
 * Utilities for handling PCM audio for Gemini Live API and TTS.
 */

export const SAMPLE_RATE_LIVE = 16000;
export const SAMPLE_RATE_TTS = 24000;

/**
 * Converts Int16Array PCM data to Base64 string for API input.
 */
export function pcmToBase64(pcmData: Int16Array): string {
  const uint8Array = new Uint8Array(pcmData.buffer);
  let binary = '';
  const len = uint8Array.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(uint8Array[i]);
  }
  return btoa(binary);
}

/**
 * Converts Base64 PCM data to Float32Array for Web Audio API playback.
 */
export function base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768.0;
  }
  return float32;
}

/**
 * Simple Audio Queue for gapless playback of PCM chunks.
 */
export class AudioQueue {
  private ctx: AudioContext;
  private nextStartTime: number = 0;

  constructor(sampleRate: number) {
    this.ctx = new AudioContext({ sampleRate });
    this.nextStartTime = this.ctx.currentTime;
  }

  enqueue(base64Data: string) {
    const float32Data = base64ToFloat32(base64Data);
    const buffer = this.ctx.createBuffer(1, float32Data.length, this.ctx.sampleRate);
    buffer.getChannelData(0).set(float32Data);

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.ctx.destination);

    const startTime = Math.max(this.ctx.currentTime, this.nextStartTime);
    source.start(startTime);
    this.nextStartTime = startTime + buffer.duration;
  }

  stop() {
    this.ctx.close();
  }
}
