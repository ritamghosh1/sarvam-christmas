import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioRecorder,
} from 'expo-audio';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Check,
  ChevronDown,
  Edit3,
  Mic,
  Send,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react-native';
import React, { ComponentRef, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { BackButton } from '../components/BackButton';
import { MonoBadge } from '../components/Badges';
import { Waveform } from '../components/Waveform';
import { deleteTempRecording, saveReplyAudioBase64 } from '../lib/audio';
import { BookQuote, getNextBookQuote, RECITE_REPO_URL } from '../lib/quotes';
import { useTheiaStore } from '../lib/store';
import { IntakeTurnResult } from '../lib/types';

const MAX_RECORDING_SEC = 150;
const WARN_RECORDING_SEC = 135;
const QUOTE_ROTATE_MS = 8000;

function GitHubLogo({ size = 14, color = '#172726' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        fill={color}
        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
      />
    </Svg>
  );
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  return (
    e.name === 'AbortError' ||
    (typeof e.message === 'string' && /abort(ed)?|cancel(l)?ed/i.test(e.message))
  );
}

interface ConversationTurn {
  id: string;
  inputMode: 'voice' | 'text';
  userText: string | null;
  result: IntakeTurnResult;
  replyAudioUri: string | null;
  followupAnswered?: boolean;
  followupSkipped?: boolean;
}

export default function CaptureScreen() {
  const router = useRouter();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const turnYRef = useRef<Record<string, number>>({});
  const replyCardYRef = useRef<Record<string, number>>({});
  const inlineEditYRef = useRef<Record<string, number>>({});
  const followupYRef = useRef<Record<string, number>>({});
  const keyboardVisibleRef = useRef(false);
  const pendingScrollRef = useRef<(() => void) | null>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shouldStickToBottomRef = useRef(true);
  const activeAbortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const {
    profile,
    activeBook,
    submitIntakeTurn,
    updateNoteText,
    answerNoteFollowup,
  } = useTheiaStore();

  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const replyPlayer = useAudioPlayer(null);

  const [isRecording, setIsRecording] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [textInput, setTextInput] = useState('');
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const [activeQuote, setActiveQuote] = useState<BookQuote | null>(null);

  // Inline note edit & follow-up state per turn
  const [editingTurnId, setEditingTurnId] = useState<string | null>(null);
  const [editNoteDraft, setEditNoteDraft] = useState('');
  const [followupDrafts, setFollowupDrafts] = useState<Record<string, string>>({});
  const [savingTurnId, setSavingTurnId] = useState<string | null>(null);

  useEffect(() => {
    if (!isRecording) return;
    const timer = setInterval(() => {
      setElapsedSec((s) => {
        const next = s + 1;
        if (next >= MAX_RECORDING_SEC) {
          void stopAndSubmitAudio();
          return MAX_RECORDING_SEC;
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecording]);

  useEffect(() => {
    const showEvent =
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent =
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, () => {
      keyboardVisibleRef.current = true;
      const fn = pendingScrollRef.current;
      if (fn) {
        pendingScrollRef.current = null;
        if (scrollTimerRef.current) {
          clearTimeout(scrollTimerRef.current);
          scrollTimerRef.current = null;
        }
        requestAnimationFrame(() => fn());
      }
    });

    const hideSub = Keyboard.addListener(hideEvent, () => {
      keyboardVisibleRef.current = false;
    });

    return () => {
      showSub.remove();
      hideSub.remove();
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
    };
  }, []);

  const scheduleAfterKeyboard = (fn: () => void) => {
    if (scrollTimerRef.current) {
      clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
    if (keyboardVisibleRef.current) {
      scrollTimerRef.current = setTimeout(() => {
        scrollTimerRef.current = null;
        fn();
      }, 120);
      return;
    }
    pendingScrollRef.current = fn;
    scrollTimerRef.current = setTimeout(() => {
      scrollTimerRef.current = null;
      const pending = pendingScrollRef.current;
      if (pending) {
        pendingScrollRef.current = null;
        pending();
      }
    }, 300);
  };

  const scrollToBottom = (force = false) => {
    if (force) shouldStickToBottomRef.current = true;
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
  };

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
    const distanceFromBottom =
      contentSize.height - (layoutMeasurement.height + contentOffset.y);
    shouldStickToBottomRef.current = distanceFromBottom < 96;
  };

  // Auto-scroll as agent texts, thinking card, or book quotes appear/update
  useEffect(() => {
    if (turns.length > 0 || isSubmitting || activeQuote) {
      scrollToBottom(true);
    }
  }, [turns.length, isSubmitting, activeQuote]);

  // Fetch and rotate popular book quotes from recite-v2 while waiting for a reply
  useEffect(() => {
    if (!isSubmitting) {
      setActiveQuote(null);
      return;
    }
    const controller = new AbortController();
    let active = true;

    const loadQuote = async () => {
      const q = await getNextBookQuote(controller.signal);
      if (active && q) {
        setActiveQuote(q);
      }
    };

    void loadQuote();
    const interval = setInterval(() => {
      void loadQuote();
    }, QUOTE_ROTATE_MS);

    return () => {
      active = false;
      clearInterval(interval);
      controller.abort();
    };
  }, [isSubmitting]);

  const scrollBottomOnFocus = () => {
    scheduleAfterKeyboard(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    });
  };

  const scrollTurnIntoView = (turnId: string, kind: 'edit' | 'followup') => {
    scheduleAfterKeyboard(() => {
      const turnY = turnYRef.current[turnId];
      const cardY = replyCardYRef.current[turnId] ?? 0;
      const sectionY =
        kind === 'edit'
          ? inlineEditYRef.current[turnId]
          : followupYRef.current[turnId];

      if (typeof turnY === 'number') {
        const targetY =
          typeof sectionY === 'number'
            ? turnY + cardY + sectionY
            : turnY + cardY + 80;
        scrollRef.current?.scrollTo({
          y: Math.max(0, targetY - 24),
          animated: true,
        });
      } else {
        scrollRef.current?.scrollToEnd({ animated: true });
      }
    });
  };

  const playReplyUri = async (uri: string | null) => {
    if (!uri) return;
    try {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      });
      replyPlayer.replace({ uri });
      replyPlayer.play();
    } catch {
      // Non-fatal playback error
    }
  };

  const appendTurn = async (
    inputMode: 'voice' | 'text',
    fallbackUserText: string | null,
    res: IntakeTurnResult
  ) => {
    const turnId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    let replyAudioUri: string | null = null;
    if (res.replyAudioBase64) {
      try {
        replyAudioUri = await saveReplyAudioBase64(turnId, res.replyAudioBase64);
      } catch {
        replyAudioUri = null;
      }
    }

    const turn: ConversationTurn = {
      id: turnId,
      inputMode,
      userText: res.transcript ?? fallbackUserText,
      result: res,
      replyAudioUri,
    };
    setTurns((prev) => [...prev, turn]);
    scrollToBottom(true);

    if (replyAudioUri && (profile?.autoSpeakReplies ?? true)) {
      await playReplyUri(replyAudioUri);
    }
  };

  const startRecording = async () => {
    setLocalError(null);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setLocalError('Microphone permission denied. You can type below instead.');
        return;
      }
      replyPlayer.pause();
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setElapsedSec(0);
      setIsRecording(true);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Could not start recording'
      );
    }
  };

  useEffect(() => {
    if (mode !== 'text') {
      void startRecording();
    }
    return () => {
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      if (recorder.isRecording) {
        void recorder.stop().catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const buildTurnContext = () => {
    const history: { role: 'user' | 'assistant'; text: string }[] = [];
    for (const t of turns.slice(-3)) {
      if (t.userText) history.push({ role: 'user', text: t.userText });
      if (t.result.replyText) history.push({ role: 'assistant', text: t.result.replyText });
    }
    let turnsSinceLastFollowup = 99;
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].result.optionalFollowupQuestion) {
        turnsSinceLastFollowup = turns.length - 1 - i;
        break;
      }
    }
    return { history, turnsSinceLastFollowup };
  };

  const cancelRecording = async () => {
    setIsRecording(false);
    setElapsedSec(0);
    setLocalError(null);
    try {
      await recorder.stop();
      deleteTempRecording(recorder.uri);
    } catch {
      // Recorder may already be stopped
    }
  };

  const cancelActiveRequest = () => {
    requestSeqRef.current += 1;
    activeAbortRef.current?.abort();
    activeAbortRef.current = null;
    setIsSubmitting(false);
    setActiveQuote(null);
  };

  const stopAndSubmitAudio = async () => {
    if (!isRecording) return;
    setIsRecording(false);
    setIsSubmitting(true);
    setLocalError(null);
    scrollToBottom(true);
    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    activeAbortRef.current = controller;
    let uri: string | null = null;
    try {
      await recorder.stop();
      uri = recorder.uri;
      if (!uri) {
        throw new Error('No audio file recorded.');
      }
      const { history, turnsSinceLastFollowup } = buildTurnContext();
      const res = await submitIntakeTurn({
        audioUri: uri,
        fileName: Platform.OS === 'web' ? 'recording.webm' : 'recording.m4a',
        mimeType: Platform.OS === 'web' ? 'audio/webm' : 'audio/m4a',
        activeBookId: activeBook?.id,
        history,
        turnsSinceLastFollowup,
        signal: controller.signal,
      });
      if (seq !== requestSeqRef.current || controller.signal.aborted) return;
      await appendTurn('voice', null, res);
    } catch (err) {
      if (seq !== requestSeqRef.current || controller.signal.aborted || isAbortError(err)) {
        return;
      }
      setLocalError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      deleteTempRecording(uri);
      if (seq === requestSeqRef.current) {
        activeAbortRef.current = null;
        setIsSubmitting(false);
      }
    }
  };

  const submitText = async () => {
    const trimmed = textInput.trim();
    if (!trimmed || isSubmitting) return;
    setIsSubmitting(true);
    setLocalError(null);
    setTextInput('');
    scrollToBottom(true);
    const seq = ++requestSeqRef.current;
    const controller = new AbortController();
    activeAbortRef.current = controller;
    try {
      const { history, turnsSinceLastFollowup } = buildTurnContext();
      const res = await submitIntakeTurn({
        text: trimmed,
        activeBookId: activeBook?.id,
        speakReply: false,
        history,
        turnsSinceLastFollowup,
        signal: controller.signal,
      });
      if (seq !== requestSeqRef.current || controller.signal.aborted) return;
      await appendTurn('text', trimmed, res);
    } catch (err) {
      if (seq !== requestSeqRef.current || controller.signal.aborted || isAbortError(err)) {
        return;
      }
      setLocalError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      if (seq === requestSeqRef.current) {
        activeAbortRef.current = null;
        setIsSubmitting(false);
      }
    }
  };

  const saveEditedNote = async (turn: ConversationTurn) => {
    const noteId = turn.result.createdNoteId;
    const trimmed = editNoteDraft.trim();
    if (!noteId || !trimmed) return;
    setSavingTurnId(turn.id);
    try {
      await updateNoteText(noteId, trimmed);
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turn.id ? { ...t, userText: trimmed } : t
        )
      );
      setEditingTurnId(null);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not update note');
    } finally {
      setSavingTurnId(null);
    }
  };

  const saveFollowup = async (turn: ConversationTurn) => {
    const noteId = turn.result.createdNoteId;
    const answer = (followupDrafts[turn.id] ?? '').trim();
    if (!noteId || !answer) return;
    setSavingTurnId(turn.id);
    try {
      await answerNoteFollowup(noteId, answer);
      setTurns((prev) =>
        prev.map((t) =>
          t.id === turn.id ? { ...t, followupAnswered: true } : t
        )
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not save answer');
    } finally {
      setSavingTurnId(null);
    }
  };

  const mins = Math.floor(elapsedSec / 60);
  const secs = String(elapsedSec % 60).padStart(2, '0');
  const nearLimit = elapsedSec >= WARN_RECORDING_SEC;

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={
          Platform.OS === 'ios'
            ? 'padding'
            : Platform.OS === 'android'
            ? 'height'
            : undefined
        }
      >
        <View className="flex-1 justify-between px-gutter-lg pt-gutter-sm pb-gutter-md gap-gutter-sm">
          {/* Top Bar */}
          <View className="flex-row items-center justify-between gap-gutter-sm">
            <BackButton size={38} label="Back to Home" />

            <Pressable
              onPress={() => router.push('/select-book')}
              accessibilityLabel="Change book or chapter"
              className="flex-1 min-w-0 flex-row items-center justify-center gap-gutter-xs px-gutter-md py-1.5 rounded-full bg-surface border border-line"
            >
              <Text
                className="font-label text-label-md text-ink"
                style={{ flexShrink: 1 }}
                numberOfLines={1}
              >
                {activeBook
                  ? `${activeBook.shortTitle ?? activeBook.title} · Ch. ${activeBook.currentChapter}`
                  : 'New session'}
              </Text>
              <ChevronDown size={14} color="#67635C" strokeWidth={2} />
            </Pressable>
          </View>

          {/* Max Voice Note Hint */}
          <View className="flex-row items-center justify-end">
            <Text className="font-mono text-[10px] text-muted shrink-0">
              Max 2:30 voice note
            </Text>
          </View>

          {/* Turn-Based Conversational Thread */}
          <ScrollView
            ref={scrollRef}
            className="flex-1"
            contentContainerClassName="gap-gutter-md py-gutter-sm pb-gutter-lg"
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            onContentSizeChange={() => {
              if (shouldStickToBottomRef.current) {
                scrollRef.current?.scrollToEnd({ animated: true });
              }
            }}
          >
            {turns.length === 0 && !isSubmitting && (
              <View className="bg-surface border border-line rounded-lg p-gutter-lg gap-gutter-sm">
                <View className="flex-row items-center gap-gutter-xs">
                  <Sparkles size={16} color="#005552" />
                  <Text className="font-title text-title-md text-ink">
                    {isRecording ? 'Listening…' : 'Ready when you are'}
                  </Text>
                </View>
                <Text className="font-body text-body-md text-ink-2">
                  Talk naturally — start a book, finish a chapter, or drop a quick thought. I’ll confirm what got updated right below each reply.
                </Text>
              </View>
            )}

            {turns.map((turn) => {
              const isEditing = editingTurnId === turn.id;
              const hasFollowup =
                Boolean(turn.result.optionalFollowupQuestion) &&
                !turn.followupSkipped &&
                !turn.followupAnswered;

              return (
                <View
                  key={turn.id}
                  onLayout={(e) => {
                    turnYRef.current[turn.id] = e.nativeEvent.layout.y;
                  }}
                  className="gap-gutter-sm"
                >
                  {/* User Utterance Bubble */}
                  {turn.userText ? (
                    <View className="self-end max-w-[88%] bg-primary-soft border border-primary/20 rounded-lg rounded-br-sm px-gutter-md py-gutter-sm gap-1">
                      <Text className="font-mono-bold text-[10px] text-on-primary-soft">
                        {turn.inputMode === 'voice' && turn.result.detectedLang
                          ? `YOU · ${turn.result.detectedLang.toUpperCase()}`
                          : 'YOU'}
                      </Text>
                      <Text className="font-body text-body-md text-ink">
                        {turn.userText}
                      </Text>
                    </View>
                  ) : null}

                  {/* Assistant Reply + Status Update Receipts */}
                  <View
                    onLayout={(e) => {
                      replyCardYRef.current[turn.id] = e.nativeEvent.layout.y;
                    }}
                    className="self-start w-[94%] bg-surface border border-line rounded-lg rounded-bl-sm p-gutter-md gap-gutter-sm"
                  >
                    <View className="flex-row items-start justify-between gap-gutter-sm">
                      <Text className="font-headline-regular text-body-lg text-ink flex-1 min-w-0">
                        {turn.result.replyText}
                      </Text>
                      {turn.replyAudioUri && (
                        <Pressable
                          onPress={() => void playReplyUri(turn.replyAudioUri)}
                          accessibilityLabel="Replay spoken reply"
                          className="w-8 h-8 rounded-full bg-terracotta-soft items-center justify-center shrink-0"
                        >
                          <Volume2 size={15} color="#B84E1E" />
                        </Pressable>
                      )}
                    </View>

                    {/* Clean Status Update Receipts (e.g., "CURRENTLY ON CH. 7") */}
                    {(turn.result.updates.length > 0 || turn.result.createdNoteId) && (
                      <View className="flex-row flex-wrap items-center gap-1.5 pt-1">
                        {turn.result.updates.map((u, idx) => (
                          <MonoBadge
                            key={`${turn.id}-upd-${idx}`}
                            label={u.label.toUpperCase()}
                            tone={
                              u.kind === 'thought_saved' ||
                              u.kind === 'book_created' ||
                              u.kind === 'chapter_changed'
                                ? 'success'
                                : u.kind === 'followup_asked'
                                ? 'terracotta'
                                : 'neutral'
                            }
                          />
                        ))}

                        {turn.result.createdNoteId && (
                          <Pressable
                            onPress={() => {
                              if (isEditing) {
                                setEditingTurnId(null);
                              } else {
                                setEditNoteDraft(turn.userText ?? '');
                                setEditingTurnId(turn.id);
                              }
                            }}
                            className="flex-row items-center gap-1 px-2 py-1 rounded-full bg-surface-2 border border-line"
                          >
                            <Edit3 size={11} color="#67635C" />
                            <Text className="font-mono-bold text-[10px] text-ink-2">
                              EDIT
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    )}

                    {/* Inline Thought Editor */}
                    {isEditing && turn.result.createdNoteId && (
                      <View
                        onLayout={(e) => {
                          inlineEditYRef.current[turn.id] = e.nativeEvent.layout.y;
                        }}
                        className="gap-gutter-xs pt-1"
                      >
                        <TextInput
                          value={editNoteDraft}
                          onChangeText={setEditNoteDraft}
                          onFocus={() => scrollTurnIntoView(turn.id, 'edit')}
                          multiline
                          className="font-body text-body-sm text-ink bg-background border border-line rounded-DEFAULT p-gutter-sm"
                        />
                        <View className="flex-row justify-end gap-gutter-sm">
                          <Pressable
                            onPress={() => setEditingTurnId(null)}
                            className="px-gutter-md py-1 rounded-DEFAULT bg-surface-2 border border-line"
                          >
                            <Text className="font-label text-[11px] text-ink-2">
                              Cancel
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => void saveEditedNote(turn)}
                            disabled={savingTurnId === turn.id}
                            className="px-gutter-md py-1 rounded-DEFAULT bg-primary"
                          >
                            <Text className="font-label text-[11px] text-on-primary">
                              Save
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    )}

                    {/* Optional Single Follow-Up Question (Prism Gate) */}
                    {hasFollowup && (
                      <View
                        onLayout={(e) => {
                          followupYRef.current[turn.id] = e.nativeEvent.layout.y;
                        }}
                        className="bg-surface-2 border border-line rounded-DEFAULT p-gutter-sm gap-gutter-sm mt-1"
                      >
                        <Text className="font-body text-body-sm text-ink">
                          {turn.result.optionalFollowupQuestion}
                        </Text>
                        <TextInput
                          value={followupDrafts[turn.id] ?? ''}
                          onChangeText={(txt) =>
                            setFollowupDrafts((prev) => ({
                              ...prev,
                              [turn.id]: txt,
                            }))
                          }
                          onFocus={() => scrollTurnIntoView(turn.id, 'followup')}
                          placeholder="Quick reply (optional)…"
                          placeholderTextColor="#757069"
                          className="font-body text-body-sm text-ink bg-surface border border-line rounded-DEFAULT px-gutter-sm py-1.5"
                        />
                        <View className="flex-row gap-gutter-sm">
                          <Pressable
                            onPress={() => void saveFollowup(turn)}
                            disabled={
                              savingTurnId === turn.id ||
                              !(followupDrafts[turn.id] ?? '').trim()
                            }
                            className="px-gutter-md py-1.5 rounded-DEFAULT bg-terracotta"
                          >
                            <Text className="font-label text-[11px] text-on-terracotta">
                              Answer
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() =>
                              setTurns((prev) =>
                                prev.map((t) =>
                                  t.id === turn.id
                                    ? { ...t, followupSkipped: true }
                                    : t
                                )
                              )
                            }
                            className="px-gutter-md py-1.5 rounded-DEFAULT bg-surface border border-line"
                          >
                            <Text className="font-label text-[11px] text-ink-2">
                              Skip
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    )}

                    {turn.followupAnswered && (
                      <View className="flex-row items-center gap-1">
                        <Check size={13} color="#1B5E37" />
                        <Text className="font-body text-body-sm text-on-success-soft">
                          Follow-up saved
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              );
            })}

            {isSubmitting && (
              <View className="w-full bg-surface border border-line rounded-lg px-gutter-lg py-gutter-xl gap-gutter-md">
                <View className="flex-row items-center justify-between gap-gutter-sm">
                  <View className="flex-row items-center gap-gutter-sm min-w-0">
                    <ActivityIndicator color="#B84E1E" size="small" />
                    <Text className="font-body-medium text-body-sm text-ink-2">
                      Thinking…
                    </Text>
                  </View>
                  <Pressable
                    onPress={cancelActiveRequest}
                    accessibilityLabel="Cancel reply"
                    className="flex-row items-center gap-1 px-2.5 py-1 rounded-full bg-surface-2 border border-line active:opacity-80 shrink-0"
                  >
                    <X size={12} color="#67635C" strokeWidth={2.2} />
                    <Text className="font-label text-[11px] text-ink-2">
                      Cancel
                    </Text>
                  </Pressable>
                </View>

                {activeQuote ? (
                  <View className="items-center justify-center gap-gutter-sm py-gutter-md px-gutter-sm border-t border-line">
                    <Text
                      className="text-ink text-center"
                      style={{
                        fontFamily:
                          Platform.OS === 'web'
                            ? 'Inspiration, cursive'
                            : 'Fraunces_400Regular_Italic',
                        fontSize: Platform.OS === 'web' ? 38 : 22,
                        lineHeight: Platform.OS === 'web' ? 46 : 30,
                        fontStyle: 'normal',
                        fontWeight: '400',
                        textAlign: 'center',
                      }}
                    >
                      “{activeQuote.quote}”
                    </Text>
                    {activeQuote.book || activeQuote.author ? (
                      <Text className="font-mono text-[11px] text-muted text-center pt-1">
                        — {[activeQuote.book, activeQuote.author].filter(Boolean).join(' · ')}
                      </Text>
                    ) : null}
                    <View className="flex-row items-center justify-center gap-1.5 pt-2">
                      <Text className="font-body text-[11px] text-muted">
                        Made possible thanks to
                      </Text>
                      <Pressable
                        onPress={() => void Linking.openURL(RECITE_REPO_URL)}
                        accessibilityRole="link"
                        accessibilityLabel="recite-v2 on GitHub"
                        hitSlop={6}
                        className="active:opacity-70"
                      >
                        <GitHubLogo size={14} color="#172726" />
                      </Pressable>
                    </View>
                  </View>
                ) : null}
              </View>
            )}

            {localError && (
              <Pressable
                onPress={() => setLocalError(null)}
                className="bg-terracotta-soft border border-terracotta/30 rounded-md p-gutter-md"
              >
                <Text className="font-body text-body-sm text-on-terracotta-soft">
                  {localError} (tap to dismiss)
                </Text>
              </Pressable>
            )}
          </ScrollView>

          {/* Bottom Composer: Type + Mic / Stop */}
          <View className="gap-gutter-sm border-t border-line pt-gutter-sm">
            {isRecording ? (
              <View
                className={`bg-surface rounded-2xl px-gutter-md py-2.5 gap-2 border ${
                  nearLimit ? 'border-danger' : 'border-terracotta/40'
                }`}
              >
                <View className="flex-row items-center justify-between gap-2">
                  <View className="flex-row items-center gap-gutter-sm min-w-0">
                    <Waveform active />
                    <Text
                      className={`font-mono-bold text-mono-sm ${
                        nearLimit ? 'text-danger' : 'text-terracotta'
                      }`}
                    >
                      {mins}:{secs} / 2:30
                    </Text>
                  </View>
                  <View className="flex-row items-center gap-1.5 shrink-0">
                    <Pressable
                      onPress={() => void cancelRecording()}
                      accessibilityLabel="Cancel recording"
                      className="flex-row items-center gap-1 px-gutter-md py-2 rounded-full bg-surface-2 border border-line active:opacity-80 shrink-0"
                    >
                      <X size={13} color="#67635C" strokeWidth={2.2} />
                      <Text className="font-label text-label-md text-ink-2">
                        Cancel
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void stopAndSubmitAudio()}
                      className="flex-row items-center gap-1.5 px-gutter-md py-2 rounded-full bg-terracotta shrink-0"
                    >
                      <Square size={11} color="#FFFFFF" fill="#FFFFFF" />
                      <Text className="font-label text-label-md text-on-terracotta">
                        Send
                      </Text>
                    </Pressable>
                  </View>
                </View>
                <View className="h-1 w-full rounded-full bg-surface-2 overflow-hidden">
                  <View
                    style={{
                      width: `${Math.min(100, (elapsedSec / MAX_RECORDING_SEC) * 100)}%`,
                      height: '100%',
                      backgroundColor: nearLimit ? '#C4382A' : elapsedSec > 100 ? '#DEAD55' : '#B84E1E',
                    }}
                  />
                </View>
              </View>
            ) : (
              <View className="flex-row items-center gap-gutter-sm">
                <View className="flex-1 min-w-0 flex-row items-center bg-surface border border-line rounded-full px-gutter-md py-2 gap-gutter-xs">
                  <TextInput
                    value={textInput}
                    onChangeText={setTextInput}
                    onFocus={scrollBottomOnFocus}
                    onSubmitEditing={() => void submitText()}
                    returnKeyType="send"
                    placeholder="Reply or log a thought…"
                    placeholderTextColor="#757069"
                    className="flex-1 min-w-0 font-body text-body-md text-ink p-0"
                  />
                  {textInput.trim() ? (
                    <View className="flex-row items-center gap-1.5 shrink-0">
                      <Pressable
                        onPress={() => setTextInput('')}
                        accessibilityLabel="Cancel message"
                        className="w-8 h-8 rounded-full bg-surface-2 border border-line items-center justify-center active:opacity-80 shrink-0"
                      >
                        <X size={14} color="#67635C" strokeWidth={2.2} />
                      </Pressable>
                      <Pressable
                        onPress={() => void submitText()}
                        disabled={isSubmitting}
                        accessibilityLabel="Send message"
                        className="w-8 h-8 rounded-full bg-primary items-center justify-center shrink-0"
                      >
                        <Send size={14} color="#FFFDF9" />
                      </Pressable>
                    </View>
                  ) : null}
                </View>

                <Pressable
                  onPress={() => void startRecording()}
                  disabled={isSubmitting}
                  accessibilityLabel="Speak turn"
                  className="w-12 h-12 rounded-full bg-terracotta items-center justify-center active:opacity-90 shrink-0"
                >
                  <Mic size={20} color="#FFFFFF" strokeWidth={2.2} />
                </Pressable>
              </View>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
