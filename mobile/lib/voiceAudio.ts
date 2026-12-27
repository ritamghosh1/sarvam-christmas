/**
 * Live 16 kHz mono 16-bit PCM audio bridge backed by `react-native-audio-api`.
 *
 * Designed for the EAS Dev Build APK (Expo Go & web do NOT include the native
 * module). Uses a lazy require() inside a runtime guard so importing this file
 * never crashes Expo Go or web.
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import {
  isWebLiveVoiceSupported,
  WebLiveVoiceAudioBridge,
} from '../../web/voiceAudioWeb';

export const LIVE_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 320; // 20ms @ 16 kHz mono

export type AudioLevelListener = (rms: number) => void;

type AudioApiModule = typeof import('react-native-audio-api');

function loadNativeAudioApi(): AudioApiModule | null {
  if (Platform.OS === 'web') return null;
  if (Constants.appOwnership === 'expo') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-audio-api') as AudioApiModule;
    if (!mod?.AudioContext || !mod?.AudioRecorder || !mod?.AudioManager) {
      return null;
    }
    return mod;
  } catch {
    return null;
  }
}

export function isLiveVoiceSupported(): boolean {
  if (Platform.OS === 'web') {
    return isWebLiveVoiceSupported();
  }
  return loadNativeAudioApi() !== null;
}

export function float32ToInt16Bytes(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(i * 2, Math.round(int16), true);
  }
  return out;
}

export function int16BytesToFloat32(bytes: Uint8Array): Float32Array<ArrayBuffer> {
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(new ArrayBuffer(sampleCount * 4));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return out;
}

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 3.5);
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let result = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const a = bytes[i];
    const b = i + 1 < len ? bytes[i + 1] : 0;
    const c = i + 2 < len ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    result += BASE64_CHARS[(triple >> 18) & 0x3f];
    result += BASE64_CHARS[(triple >> 12) & 0x3f];
    result += i + 1 < len ? BASE64_CHARS[(triple >> 6) & 0x3f] : '=';
    result += i + 2 < len ? BASE64_CHARS[triple & 0x3f] : '=';
  }
  return result;
}

export function base64ToUint8Array(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const len = clean.length;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const outLen = Math.floor((len * 3) / 4) - padding;
  const out = new Uint8Array(Math.max(0, outLen));
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const e1 = BASE64_CHARS.indexOf(clean[i]);
    const e2 = BASE64_CHARS.indexOf(clean[i + 1]);
    const e3 = clean[i + 2] === '=' ? 0 : BASE64_CHARS.indexOf(clean[i + 2]);
    const e4 = clean[i + 3] === '=' ? 0 : BASE64_CHARS.indexOf(clean[i + 3]);
    const n = (e1 << 18) | (e2 << 12) | (e3 << 6) | e4;
    if (p < out.length) out[p++] = (n >> 16) & 0xff;
    if (p < out.length) out[p++] = (n >> 8) & 0xff;
    if (p < out.length) out[p++] = n & 0xff;
  }
  return out;
}

export class LiveVoiceAudioBridge {
  private audioApi: AudioApiModule | null = null;
  private context: InstanceType<AudioApiModule['AudioContext']> | null = null;
  private queueNode: ReturnType<
    InstanceType<AudioApiModule['AudioContext']>['createBufferQueueSource']
  > | null = null;
  private recorder: InstanceType<AudioApiModule['AudioRecorder']> | null = null;
  private isRunning = false;
  private isMuted = false;
  private queueStarted = false;
  private pendingOutput: { bytes: Uint8Array; sampleRate: number }[] = [];
  private onLevel?: AudioLevelListener;
  private onAudioError?: (message: string) => void;
  private onDiag?: (diag: Record<string, unknown>) => void;
  private sentFirstChunkDiag = false;
  private webBridge: WebLiveVoiceAudioBridge | null =
    Platform.OS === 'web' ? new WebLiveVoiceAudioBridge(LIVE_SAMPLE_RATE) : null;

  constructor(private readonly sampleRate = LIVE_SAMPLE_RATE) {
    if (Platform.OS === 'web') {
      this.webBridge = new WebLiveVoiceAudioBridge(sampleRate);
    }
  }

  setLevelListener(listener?: AudioLevelListener): void {
    this.onLevel = listener;
    this.webBridge?.setLevelListener(listener);
  }

  setErrorListener(listener?: (message: string) => void): void {
    this.onAudioError = listener;
    this.webBridge?.setErrorListener(listener);
  }

  setDiagListener(listener?: (diag: Record<string, unknown>) => void): void {
    this.onDiag = listener;
    this.webBridge?.setDiagListener(listener);
  }

  setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (this.webBridge) {
      this.webBridge.setMuted(muted);
      if (muted) this.onLevel?.(0);
      return;
    }
    if (muted) {
      this.onLevel?.(0);
    }
  }

  async start(onMicChunk: (pcm16Bytes: Uint8Array) => void): Promise<void> {
    if (this.webBridge) {
      await this.webBridge.start(onMicChunk);
      this.isRunning = true;
      return;
    }
    if (this.isRunning) return;

    const api = loadNativeAudioApi();
    if (!api) {
      throw new Error('Live voice requires the Android Dev Build APK (not available in Expo Go or web).');
    }
    this.audioApi = api;

    const existingPerm = await api.AudioManager.checkRecordingPermissions();
    if (existingPerm !== 'Granted') {
      const perm = await api.AudioManager.requestRecordingPermissions();
      if (perm !== 'Granted') {
        throw new Error('Microphone permission is required for live voice conversation.');
      }
    }

    // Android defaults `inCommunication` + `systemDefault` to the earpiece receiver
    // when no headset is connected. Route to speakerphone unless an external headset is present.
    let androidCommDevice: 'speaker' | 'systemDefault' = 'speaker';
    if (Platform.OS === 'android') {
      try {
        const preInfo = await api.AudioManager.getDevicesInfo();
        const hasExternalOutput = (preInfo.availableOutputs ?? []).some((d) => {
          const cat = (d.category ?? '').toLowerCase();
          return (
            cat.length > 0 &&
            !cat.includes('built-in') &&
            !cat.includes('earpiece') &&
            !cat.includes('speaker')
          );
        });
        androidCommDevice = hasExternalOutput ? 'systemDefault' : 'speaker';
      } catch {
        androidCommDevice = 'speaker';
      }
    }

    api.AudioManager.setSystemOptions({
      ios: {
        category: 'playAndRecord',
        mode: 'voiceChat',
        options: ['defaultToSpeaker', 'allowBluetoothA2DP', 'allowBluetoothHFP'],
      },
      android: {
        mode: 'inCommunication',
        communicationDevice: androidCommDevice,
      },
    });
    // Small tick so setSystemOptions (dispatched on Android main handler) settles before activation
    await new Promise((r) => setTimeout(r, 40));
    await api.AudioManager.setAudioSessionActivity(true).catch(() => {});
    if (Platform.OS === 'android' && androidCommDevice === 'speaker') {
      await api.AudioManager.setCommunicationDevice('speaker').catch(() => {});
    }

    this.context = new api.AudioContext({ sampleRate: this.sampleRate });
    if (this.context.state === 'suspended') {
      await this.context.resume().catch(() => {});
    }
    this.queueNode = this.context.createBufferQueueSource();
    this.queueNode.connect(this.context.destination);
    this.queueStarted = false;

    this.recorder = new api.AudioRecorder();
    this.sentFirstChunkDiag = false;
    this.recorder.onError((err) => {
      this.onAudioError?.(`Audio recorder error: ${err.message}`);
    });
    const readyRes = this.recorder.onAudioReady(
      {
        sampleRate: this.sampleRate,
        bufferLength: CHUNK_SAMPLES,
        channelCount: 1,
      },
      (event) => {
        if (!this.isRunning || this.isMuted) return;
        const channel = event.buffer.getChannelData(0);
        if (!channel || channel.length === 0) return;
        if (!this.sentFirstChunkDiag) {
          this.sentFirstChunkDiag = true;
          this.onDiag?.({
            recBufferSampleRate: event.buffer.sampleRate,
            recBufferLength: event.buffer.length,
            recBufferChannels: event.buffer.numberOfChannels,
            ctxSampleRate: this.context?.sampleRate ?? null,
            ctxState: this.context?.state ?? null,
          });
        }
        this.onLevel?.(computeRms(channel));
        onMicChunk(float32ToInt16Bytes(channel));
      }
    );
    if (readyRes && readyRes.status === 'error') {
      throw new Error(`Microphone stream setup failed: ${readyRes.message}`);
    }

    const startRes = await this.recorder.start();
    if (startRes && startRes.status === 'error') {
      throw new Error(`Microphone failed to start: ${startRes.message}`);
    }
    this.isRunning = true;

    if (Platform.OS === 'android' && androidCommDevice === 'speaker') {
      await api.AudioManager.setCommunicationDevice('speaker').catch(() => {});
    }

    Promise.all([
      api.AudioManager.getDevicesInfo(),
      Platform.OS === 'android'
        ? api.AudioManager.getCommunicationDevice().catch(() => null)
        : Promise.resolve(null),
    ])
      .then(([info, commDevice]) => {
        this.onDiag?.({
          preferredRate: api.AudioManager.getDevicePreferredSampleRate(),
          inputs: info.availableInputs?.map((d) => `${d.name}(${d.category})`),
          currentInputs: info.currentInputs?.map((d) => `${d.name}(${d.category})`),
          outputs: info.availableOutputs?.map((d) => `${d.name}(${d.category})`),
          requestedCommDevice: Platform.OS === 'android' ? androidCommDevice : null,
          activeCommDevice: commDevice ? `${commDevice.name}(${commDevice.category})` : null,
        });
      })
      .catch(() => {});

    // Flush any agent greeting chunks that arrived while mic/session was initializing
    if (this.pendingOutput.length > 0) {
      const queued = this.pendingOutput.splice(0, this.pendingOutput.length);
      for (const item of queued) {
        this.enqueueOutputPcm16(item.bytes, item.sampleRate);
      }
    }
  }

  enqueueOutputPcm16(pcm16Bytes: Uint8Array, sampleRate = this.sampleRate): void {
    if (this.webBridge) {
      this.webBridge.enqueueOutputPcm16(pcm16Bytes, sampleRate);
      return;
    }
    if (pcm16Bytes.byteLength < 2) return;
    if (!this.isRunning || !this.context || !this.queueNode) {
      // Buffer early greeting frames until start() finishes initializing AudioContext
      if (this.pendingOutput.length < 150) {
        this.pendingOutput.push({ bytes: pcm16Bytes, sampleRate });
      }
      return;
    }

    if (this.context.state === 'suspended') {
      void this.context.resume().catch(() => {});
    }

    const samples = int16BytesToFloat32(pcm16Bytes);
    // Samvaad v6 occasionally declares 8000 Hz metadata for 16 kHz PCM16 payloads.
    const effectiveRate = sampleRate === 8000 ? this.sampleRate : sampleRate;
    this.onLevel?.(computeRms(samples));

    const buffer = this.context.createBuffer(1, samples.length, effectiveRate);
    buffer.copyToChannel(samples, 0);
    this.queueNode.enqueueBuffer(buffer);

    if (!this.queueStarted) {
      this.queueNode.start();
      this.queueStarted = true;
    }
  }

  interrupt(): void {
    if (this.webBridge) {
      this.webBridge.interrupt();
      this.onLevel?.(0);
      return;
    }
    this.pendingOutput = [];
    if (!this.queueNode) return;
    try {
      this.queueNode.clearBuffers();
    } catch {
      // Ignore if native node already tore down
    }
    this.onLevel?.(0);
  }

  async stop(): Promise<void> {
    if (this.webBridge) {
      this.isRunning = false;
      this.onLevel?.(0);
      await this.webBridge.stop();
      return;
    }
    this.pendingOutput = [];
    if (!this.isRunning && !this.recorder && !this.context) return;
    this.isRunning = false;
    this.queueStarted = false;
    this.onLevel?.(0);

    try {
      this.recorder?.clearOnError();
      this.recorder?.clearOnAudioReady();
      await this.recorder?.stop();
    } catch {
      // Best-effort cleanup
    }
    this.recorder = null;

    try {
      this.queueNode?.clearBuffers();
      this.queueNode?.stop();
      this.queueNode?.disconnect();
    } catch {
      // Best-effort cleanup
    }
    this.queueNode = null;

    try {
      await this.context?.close();
    } catch {
      // Best-effort cleanup
    }
    this.context = null;

    if (this.audioApi) {
      await this.audioApi.AudioManager.setAudioSessionActivity(false).catch(() => {});
    }
  }
}
