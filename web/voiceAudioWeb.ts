/**
 * Browser Web Audio API live 16 kHz mono 16-bit PCM bridge for `WS /v1/voice/live`.
 *
 * Keeps native mobile (`react-native-audio-api` inside `mobile/lib/voiceAudio.ts`)
 * 100% untouched while enabling real-time bidirectional voice calls on Web browsers.
 */

export const WEB_LIVE_SAMPLE_RATE = 16000;

export type WebAudioLevelListener = (rms: number) => void;

type WebAudioContextCtor = typeof AudioContext;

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
  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private nextPlayTime = 0;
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
      this.nextPlayTime = ctx.currentTime;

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
    if (!ctx || !this.isRunning) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const floats = int16BytesToFloat32(bytes);
    if (floats.length === 0) return;

    // Samvaad v6 occasionally declares 8000 Hz metadata for 16 kHz PCM16 payloads.
    const effectiveRate = sampleRate === 8000 ? this.targetSampleRate : sampleRate;

    this.onLevel?.(computeRms(floats));

    const audioBuffer = ctx.createBuffer(1, floats.length, effectiveRate);
    audioBuffer.getChannelData(0).set(floats);

    const node = ctx.createBufferSource();
    node.buffer = audioBuffer;
    node.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime + 0.02, this.nextPlayTime);
    node.start(startAt);
    this.nextPlayTime = startAt + audioBuffer.duration;

    this.activeSources.add(node);
    node.onended = () => {
      this.activeSources.delete(node);
    };
  }

  interrupt(): void {
    for (const node of this.activeSources) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.activeSources.clear();
    if (this.context) {
      this.nextPlayTime = this.context.currentTime;
    } else {
      this.nextPlayTime = 0;
    }
  }

  async stop(): Promise<void> {
    this.isRunning = false;
    this.interrupt();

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
