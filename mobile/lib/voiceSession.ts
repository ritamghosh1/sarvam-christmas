/**
 * Single-use WebSocket session client for `WS /v1/voice/live`.
 *
 * Security & lifecycle rules:
 * - Authenticates via first JSON auth frame (never puts JWT in query string).
 * - Single-use sessions: closes cleanly on AppState backgrounding and never auto-reuses a socket.
 * - Relays 16 kHz mono 16-bit PCM chunks, live transcripts, barge-in interrupts, and DB status chips.
 */
import { AppState, AppStateStatus } from 'react-native';
import { API_BASE_URL, reportClientError } from './api';
import {
  base64ToUint8Array,
  LIVE_SAMPLE_RATE,
  LiveVoiceAudioBridge,
  uint8ArrayToBase64,
} from './voiceAudio';

export type LiveConnectionState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'error'
  | 'ended';

export interface LiveTranscriptItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  partial?: boolean;
}

export interface LiveDbStatus {
  state: 'saving' | 'saved' | 'error';
  label: string;
  bookId?: string;
  chapter?: number;
  noteId?: string;
  ts: number;
}

export interface LiveSessionCallbacks {
  onStateChange: (state: LiveConnectionState) => void;
  onTranscript: (item: LiveTranscriptItem) => void;
  onDbStatus: (status: LiveDbStatus) => void;
  onLevel: (rms: number, source: 'mic' | 'agent') => void;
  onError: (message: string) => void;
  onEnded: (reason: string) => void;
  onContextUpdated?: (payload: { bookId?: string; chapter?: number }) => void;
}

function toWebSocketUrl(httpBase: string): string {
  const normalized = httpBase.replace(/\/+$/, '');
  if (normalized.startsWith('https://')) {
    return `${normalized.replace('https://', 'wss://')}/v1/voice/live`;
  }
  if (normalized.startsWith('http://')) {
    return `${normalized.replace('http://', 'ws://')}/v1/voice/live`;
  }
  return `ws://${normalized}/v1/voice/live`;
}

export class LiveVoiceSession {
  private ws: WebSocket | null = null;
  private audio = new LiveVoiceAudioBridge(LIVE_SAMPLE_RATE);
  private closed = false;
  private appStateSub: { remove: () => void } | null = null;
  private speakingResetTimer: ReturnType<typeof setTimeout> | null = null;
  private currentState: LiveConnectionState = 'idle';

  constructor(
    private readonly token: string,
    private readonly activeBookId: string | null,
    private readonly callbacks: LiveSessionCallbacks
  ) {}

  private setState(next: LiveConnectionState): void {
    if (this.currentState === next) return;
    this.currentState = next;
    this.callbacks.onStateChange(next);
  }

  async start(): Promise<void> {
    if (this.closed) {
      throw new Error('This voice session was already closed. Start a new one.');
    }
    this.setState('connecting');

    // Ignore 'background' while connecting or showing Android's system mic permission
    // overlay (which pauses MainActivity). Only tear down once the call is active.
    this.appStateSub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (
        state === 'background' &&
        (this.currentState === 'listening' || this.currentState === 'speaking')
      ) {
        void this.stop('backgrounded');
      }
    });

    const url = toWebSocketUrl(API_BASE_URL);
    const socket = new WebSocket(url);
    this.ws = socket;

    this.audio.setLevelListener((rms) => {
      const source = this.currentState === 'speaking' ? 'agent' : 'mic';
      this.callbacks.onLevel(rms, source);
    });
    this.audio.setErrorListener((msg) => {
      reportClientError('liveVoiceSession:nativeAudioError', new Error(msg));
      this.callbacks.onError(msg);
    });
    this.audio.setDiagListener((diag) => {
      if (!this.closed && this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'client_diag', diag }));
      }
    });

    socket.onopen = () => {
      if (this.closed) {
        socket.close();
        return;
      }
      // Send JWT inside first frame so it never appears in proxy/tunnel URL logs
      socket.send(
        JSON.stringify({
          type: 'auth',
          token: this.token,
          ...(this.activeBookId ? { active_book_id: this.activeBookId } : {}),
        })
      );
    };

    socket.onmessage = (event) => {
      if (this.closed || typeof event.data !== 'string') return;
      this.handleServerMessage(event.data);
    };

    socket.onerror = () => {
      if (this.closed) return;
      reportClientError('liveVoiceSession:ws', new Error('WebSocket connection error'), {
        url,
      });
      this.callbacks.onError('Could not connect to live voice server.');
      this.setState('error');
      void this.stop('ws_error');
    };

    socket.onclose = () => {
      if (!this.closed) {
        void this.stop('socket_closed');
      }
    };
  }

  private handleServerMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    const event = String(msg.event ?? '');
    if (event === 'ready' || event === 'connected') {
      if (event === 'ready') {
        void this.beginAudioCapture();
      }
      return;
    }

    if (event === 'audio' && typeof msg.audio_base64 === 'string') {
      try {
        const sr = typeof msg.sample_rate === 'number' ? msg.sample_rate : LIVE_SAMPLE_RATE;
        const bytes = base64ToUint8Array(msg.audio_base64);
        this.audio.enqueueOutputPcm16(bytes, sr);
        this.setState('speaking');
        if (this.speakingResetTimer) clearTimeout(this.speakingResetTimer);
        this.speakingResetTimer = setTimeout(() => {
          if (!this.closed && this.currentState === 'speaking') {
            this.setState('listening');
          }
        }, 900);
      } catch (err) {
        reportClientError('liveVoiceSession:audioOut', err);
      }
      return;
    }

    if (event === 'transcript' && typeof msg.text === 'string') {
      const role = msg.role === 'user' ? 'user' : 'assistant';
      const text = msg.text.trim();
      if (!text) return;
      this.callbacks.onTranscript({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role,
        text,
        partial: Boolean(msg.partial),
      });
      return;
    }

    if (event === 'interrupt') {
      if (this.speakingResetTimer) clearTimeout(this.speakingResetTimer);
      this.audio.interrupt();
      this.setState('listening');
      return;
    }

    if (event === 'db_status') {
      const st = msg.state === 'saved' || msg.state === 'error' ? msg.state : 'saving';
      const status: LiveDbStatus = {
        state: st,
        label: String(msg.label ?? (st === 'saved' ? 'Saved' : 'Saving…')),
        bookId: typeof msg.book_id === 'string' ? msg.book_id : undefined,
        chapter: typeof msg.chapter === 'number' ? msg.chapter : undefined,
        noteId: typeof msg.note_id === 'string' ? msg.note_id : undefined,
        ts: Date.now(),
      };
      this.callbacks.onDbStatus(status);
      if (st === 'saved' && (status.bookId || status.chapter !== undefined)) {
        this.callbacks.onContextUpdated?.({
          bookId: status.bookId,
          chapter: status.chapter,
        });
      }
      return;
    }

    if (event === 'ping') {
      this.ws?.send(JSON.stringify({ type: 'pong' }));
      return;
    }

    if (event === 'error') {
      const message = String(msg.message ?? 'Live voice encountered an error.');
      this.callbacks.onError(message);
      this.setState('error');
      return;
    }

    if (event === 'ended') {
      void this.stop(String(msg.reason ?? 'ended'));
    }
  }

  private async beginAudioCapture(): Promise<void> {
    try {
      await this.audio.start((pcm16Bytes) => {
        if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        this.ws.send(
          JSON.stringify({
            type: 'audio',
            audio_base64: uint8ArrayToBase64(pcm16Bytes),
          })
        );
      });
      if (!this.closed) {
        this.setState('listening');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Microphone setup failed.';
      reportClientError('liveVoiceSession:audioStart', err);
      this.callbacks.onError(msg);
      this.setState('error');
      await this.stop('audio_error');
    }
  }

  setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  sendTextTurn(text: string): void {
    const trimmed = text.trim();
    if (!trimmed || this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ type: 'text', text: trimmed }));
  }

  async stop(reason = 'user_ended'): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    if (this.speakingResetTimer) {
      clearTimeout(this.speakingResetTimer);
      this.speakingResetTimer = null;
    }
    this.appStateSub?.remove();
    this.appStateSub = null;

    await this.audio.stop();

    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      try {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'end', reason }));
        }
        socket.close();
      } catch {
        // Ignore close errors
      }
    }

    if (this.currentState !== 'error') {
      this.setState('ended');
    }
    this.callbacks.onEnded(reason);
  }
}
