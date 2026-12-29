/**
 * Browser Web Audio API live 16 kHz mono 16-bit PCM bridge for `WS /v1/voice/live`.
 *
 * Keeps native mobile (`react-native-audio-api` inside `mobile/lib/voiceAudio.ts`)
 * 100% untouched while enabling smooth, glitch-free bidirectional voice calls on Web.
 *
 * Output playback uses an inline `AudioWorkletNode` with:
 * - A continuous FIFO Float32 ring buffer (~140 ms jitter lead-in) to eliminate
 *   per-packet silence gaps and step clicks during network streaming.
 * - Stateful streaming resampling (`curSample`, `nextSample`, fractional `phase`)
 *   so browser 16 kHz -> 48 kHz conversion never resets at chunk boundaries.
 * - Automatic 2.5 ms fade-in/fade-out on genuine underruns or interrupts only.
 * - Automatic fallback to a jitter-buffered `AudioBufferSourceNode` scheduler if
 *   `AudioWorklet` is unavailable or blocked by browser policy.
 */

export const WEB_LIVE_SAMPLE_RATE = 16000;
const JITTER_PREBUFFER_SEC = 0.14;
const MAX_PENDING_CHUNKS = 150;

export type WebAudioLevelListener = (rms: number) => void;

type WebAudioContextCtor = typeof AudioContext;

const PLAYBACK_WORKLET_NAME = 'theia-pcm-stream-player';

/**
 * Self-contained AudioWorkletProcessor source (loaded via Blob URL so Metro/Expo
 * requires zero extra static asset files).
 */
const PLAYBACK_WORKLET_SOURCE = `
class TheiaPcmStreamPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.capacity = 16000 * 12; // 12s buffer headroom
    this.ring = new Float32Array(this.capacity);
    this.readPos = 0;
    this.writePos = 0;
    this.available = 0;

    this.srcRate = ${WEB_LIVE_SAMPLE_RATE};
    this.prebufferSamples = Math.round(this.srcRate * ${JITTER_PREBUFFER_SEC});
    this.priming = true;
    this.primingWaitFrames = 0;
    this.maxPrimingWaitFrames = Math.round(sampleRate * 0.09);

    this.hasSample = false;
    this.curSample = 0;
    this.nextSample = 0;
    this.phase = 0;

    this.fadeGain = 0;
    this.fadeStep = 1 / Math.max(1, Math.round(sampleRate * 0.0025));

    this.port.onmessage = (event) => {
      const data = event.data;
      if (!data) return;
      if (data.type === 'clear') {
        this.reset();
        return;
      }
      if (data.type === 'push' && data.samples && data.samples.length > 0) {
        if (typeof data.sampleRate === 'number' && data.sampleRate > 0 && data.sampleRate !== this.srcRate) {
          this.srcRate = data.sampleRate;
          this.prebufferSamples = Math.round(this.srcRate * ${JITTER_PREBUFFER_SEC});
        }
        this.push(data.samples);
      }
    };
  }

  reset() {
    this.readPos = 0;
    this.writePos = 0;
    this.available = 0;
    this.priming = true;
    this.primingWaitFrames = 0;
    this.hasSample = false;
    this.curSample = 0;
    this.nextSample = 0;
    this.phase = 0;
    this.fadeGain = 0;
  }

  push(samples) {
    const len = samples.length;
    if (len >= this.capacity) {
      const start = len - this.capacity;
      for (let i = 0; i < this.capacity; i++) {
        this.ring[i] = samples[start + i];
      }
      this.readPos = 0;
      this.writePos = 0;
      this.available = this.capacity;
      return;
    }

    const overflow = this.available + len - this.capacity;
    if (overflow > 0) {
      this.readPos = (this.readPos + overflow) % this.capacity;
      this.available -= overflow;
    }

    for (let i = 0; i < len; i++) {
      this.ring[this.writePos] = samples[i];
      this.writePos++;
      if (this.writePos >= this.capacity) this.writePos = 0;
    }
    this.available += len;
  }

  pop() {
    if (this.available <= 0) return null;
    const s = this.ring[this.readPos];
    this.readPos++;
    if (this.readPos >= this.capacity) this.readPos = 0;
    this.available--;
    return s;
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const channel = output[0];
    const ratio = this.srcRate / sampleRate;

    for (let i = 0; i < channel.length; i++) {
      if (this.priming) {
        if (this.available > 0) {
          this.primingWaitFrames++;
        } else {
          this.primingWaitFrames = 0;
        }

        if (
          this.available >= this.prebufferSamples ||
          (this.available > 0 && this.primingWaitFrames >= this.maxPrimingWaitFrames)
        ) {
          this.priming = false;
          this.primingWaitFrames = 0;
          this.fadeGain = 0;
          if (!this.hasSample) {
            const s0 = this.pop();
            const s1 = this.pop();
            this.curSample = s0 !== null ? s0 : 0;
            this.nextSample = s1 !== null ? s1 : this.curSample;
            this.phase = 0;
            this.hasSample = true;
          }
        } else {
          // Decay smoothly if underrun just happened so we never emit a click
          if (this.fadeGain > 0) {
            this.fadeGain = Math.max(0, this.fadeGain - this.fadeStep);
            channel[i] = this.curSample * this.fadeGain;
          } else {
            channel[i] = 0;
          }
          continue;
        }
      }

      const rawOut = this.curSample + (this.nextSample - this.curSample) * this.phase;
      if (this.fadeGain < 1) {
        this.fadeGain = Math.min(1, this.fadeGain + this.fadeStep);
      }
      channel[i] = rawOut * this.fadeGain;

      this.phase += ratio;
      while (this.phase >= 1) {
        this.phase -= 1;
        this.curSample = this.nextSample;
        const popped = this.pop();
        if (popped === null) {
          // Genuine buffer underrun: enter priming with smooth fade-out
          this.priming = true;
          this.primingWaitFrames = 0;
          this.hasSample = false;
          this.phase = 0;
          break;
        }
        this.nextSample = popped;
      }
    }

    return true;
  }
}
registerProcessor('${PLAYBACK_WORKLET_NAME}', TheiaPcmStreamPlayer);
`;

function getAudioContextCtor(): WebAudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: WebAudioContextCtor;
    webkitAudioContext?: WebAudioContextCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export function isWebLiveVoiceSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  return Boolean(
    typeof navigator.mediaDevices?.getUserMedia === 'function' && getAudioContextCtor()
  );
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 3.5);
}

function linearResample(
  input: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = srcIdx - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

function float32ToInt16Bytes(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(i * 2, Math.round(int16), true);
  }
  return out;
}

function int16BytesToFloat32(bytes: Uint8Array): Float32Array {
  const count = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(count);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < count; i++) {
    out[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return out;
}

export class WebLiveVoiceAudioBridge {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sinkGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private workletBlobUrl: string | null = null;
  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private nextPlayTime = 0;
  private leftoverPcmByte: number | null = null;
  private pendingOutput: { bytes: Uint8Array; sampleRate: number }[] = [];
  private isRunning = false;
  private isMuted = false;
  private onLevel?: WebAudioLevelListener;
  private onAudioError?: (message: string) => void;
  private onDiag?: (diag: Record<string, unknown>) => void;
  private sentFirstChunkDiag = false;

  constructor(private readonly targetSampleRate: number = WEB_LIVE_SAMPLE_RATE) {}

  setLevelListener(listener: WebAudioLevelListener | undefined): void {
    this.onLevel = listener;
  }

  setErrorListener(listener: ((message: string) => void) | undefined): void {
    this.onAudioError = listener;
  }

  setDiagListener(listener: ((diag: Record<string, unknown>) => void) | undefined): void {
    this.onDiag = listener;
  }

  setMuted(muted: boolean): void {
    this.isMuted = muted;
  }

  private alignPcm16Bytes(bytes: Uint8Array): Uint8Array | null {
    if (bytes.byteLength === 0) return null;

    let combined = bytes;
    if (this.leftoverPcmByte !== null) {
      combined = new Uint8Array(bytes.byteLength + 1);
      combined[0] = this.leftoverPcmByte;
      combined.set(bytes, 1);
      this.leftoverPcmByte = null;
    }

    if (combined.byteLength % 2 === 1) {
      this.leftoverPcmByte = combined[combined.byteLength - 1];
      combined = combined.subarray(0, combined.byteLength - 1);
    }

    return combined.byteLength >= 2 ? combined : null;
  }

  private async setupPlaybackWorklet(ctx: AudioContext): Promise<boolean> {
    if (
      typeof ctx.audioWorklet?.addModule !== 'function' ||
      typeof AudioWorkletNode !== 'function' ||
      typeof Blob !== 'function' ||
      typeof URL?.createObjectURL !== 'function'
    ) {
      return false;
    }

    let blobUrl: string | null = null;
    try {
      const blob = new Blob([PLAYBACK_WORKLET_SOURCE], {
        type: 'application/javascript',
      });
      blobUrl = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(blobUrl);
      const node = new AudioWorkletNode(ctx, PLAYBACK_WORKLET_NAME, {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      node.connect(ctx.destination);
      this.workletNode = node;
      this.workletBlobUrl = blobUrl;
      return true;
    } catch {
      if (blobUrl) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // Ignore revoke errors
        }
      }
      return false;
    }
  }

  async start(onPcm16Chunk: (pcmBytes: Uint8Array) => void): Promise<void> {
    if (this.isRunning) return;
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx || typeof navigator.mediaDevices?.getUserMedia !== 'function') {
      throw new Error('Live voice requires a modern browser with microphone access.');
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      this.stream = stream;

      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      this.context = ctx;
      this.nextPlayTime = 0;

      const usingWorklet = await this.setupPlaybackWorklet(ctx);

      const sourceNode = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      // Route processor through a silent gain node so onaudioprocess fires without mic echo
      const sinkGain = ctx.createGain();
      sinkGain.gain.value = 0;

      this.sourceNode = sourceNode;
      this.processor = processor;
      this.sinkGain = sinkGain;
      this.isRunning = true;

      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (!this.isRunning || this.isMuted) return;
        const raw = event.inputBuffer.getChannelData(0);
        const resampled = linearResample(raw, ctx.sampleRate, this.targetSampleRate);
        const rms = computeRms(resampled);
        this.onLevel?.(rms);

        const pcm = float32ToInt16Bytes(resampled);
        if (!this.sentFirstChunkDiag) {
          this.sentFirstChunkDiag = true;
          this.onDiag?.({
            platform: 'web',
            playbackMode: usingWorklet ? 'audioWorklet' : 'bufferSourceFallback',
            inputSampleRate: ctx.sampleRate,
            targetSampleRate: this.targetSampleRate,
            firstChunkBytes: pcm.byteLength,
          });
        }
        onPcm16Chunk(pcm);
      };

      sourceNode.connect(processor);
      processor.connect(sinkGain);
      sinkGain.connect(ctx.destination);

      // Flush any early greeting chunks that arrived while permissions/context initialized
      if (this.pendingOutput.length > 0) {
        const queued = this.pendingOutput.splice(0, this.pendingOutput.length);
        for (const item of queued) {
          this.enqueueOutputPcm16(item.bytes, item.sampleRate);
        }
      }
    } catch (err) {
      await this.stop();
      const message =
        err instanceof Error ? err.message : 'Microphone permission denied.';
      this.onAudioError?.(message);
      throw new Error(message);
    }
  }

  enqueueOutputPcm16(bytes: Uint8Array, sampleRate: number = WEB_LIVE_SAMPLE_RATE): void {
    const ctx = this.context;
    if (!ctx || !this.isRunning) {
      if (this.pendingOutput.length < MAX_PENDING_CHUNKS && bytes.byteLength > 0) {
        this.pendingOutput.push({ bytes, sampleRate });
      }
      return;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const aligned = this.alignPcm16Bytes(bytes);
    if (!aligned) return;

    const floats = int16BytesToFloat32(aligned);
    if (floats.length === 0) return;

    // Samvaad v6 occasionally declares 8000 Hz metadata for 16 kHz PCM16 payloads.
    const effectiveRate = sampleRate === 8000 ? this.targetSampleRate : sampleRate;
    this.onLevel?.(computeRms(floats));

    // Preferred path: continuous off-main-thread AudioWorklet ring buffer
    if (this.workletNode) {
      this.workletNode.port.postMessage(
        {
          type: 'push',
          samples: floats,
          sampleRate: effectiveRate,
        },
        [floats.buffer]
      );
      return;
    }

    // Fallback path: jitter-buffered AudioBufferSourceNode scheduler
    const now = ctx.currentTime;
    const isFreshBurst = this.nextPlayTime <= now;
    if (isFreshBurst) {
      // Gentle 3 ms fade-in only on the first chunk after silence/underrun
      const fadeSamples = Math.min(floats.length, Math.round(effectiveRate * 0.003));
      for (let i = 0; i < fadeSamples; i++) {
        floats[i] *= i / fadeSamples;
      }
    }

    const audioBuffer = ctx.createBuffer(1, floats.length, effectiveRate);
    audioBuffer.getChannelData(0).set(floats);

    const node = ctx.createBufferSource();
    node.buffer = audioBuffer;
    node.connect(ctx.destination);

    const startAt = isFreshBurst ? now + JITTER_PREBUFFER_SEC : this.nextPlayTime;
    node.start(startAt);
    this.nextPlayTime = startAt + audioBuffer.duration;

    this.activeSources.add(node);
    node.onended = () => {
      this.activeSources.delete(node);
    };
  }

  interrupt(): void {
    this.pendingOutput = [];
    this.leftoverPcmByte = null;

    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage({ type: 'clear' });
      } catch {
        // Ignore if node already closed
      }
    }

    for (const node of this.activeSources) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.activeSources.clear();
    this.nextPlayTime = this.context ? this.context.currentTime : 0;
  }

  async stop(): Promise<void> {
    this.isRunning = false;
    this.interrupt();

    if (this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.workletNode = null;
    }
    if (this.workletBlobUrl) {
      try {
        URL.revokeObjectURL(this.workletBlobUrl);
      } catch {
        // Ignore revoke errors
      }
      this.workletBlobUrl = null;
    }
    if (this.processor) {
      this.processor.onaudioprocess = null;
      try {
        this.processor.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.processor = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.sourceNode = null;
    }
    if (this.sinkGain) {
      try {
        this.sinkGain.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.sinkGain = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.context) {
      try {
        await this.context.close();
      } catch {
        // Ignore close errors
      }
      this.context = null;
    }
    this.sentFirstChunkDiag = false;
  }
}
