import * as SecureStore from 'expo-secure-store';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { Platform } from 'react-native';
import {
  deleteBookApi,
  deleteNoteApi,
  deleteUserMemoryApi,
  fetchBookNotesApi,
  fetchBootstrap,
  fetchLeaderboardApi,
  fetchNextRecommendationsApi,
  fetchOnboardingRecommendationsApi,
  fetchTrackerMeApi,
  generateDraftApi,
  generateRecapApi,
  logReadingSessionApi,
  logReviewShareApi,
  loginApi,
  mapBook,
  mapDraft,
  mapIntakeTurn,
  mapLeaderboard,
  mapNote,
  mapProfile,
  mapSuggestedRating,
  mapTrackerSummary,
  mapTrait,
  patchBookApi,
  patchNoteApi,
  patchProfileApi,
  patchTrackerGoalApi,
  postIntakeTurn,
  registerApi,
  reviseDraftApi,
  suggestBookRatingApi,
  translateTextApi,
  transliterateTextApi,
} from './api';
import {
  RecommendedBook,
  getOnboardingRecommendations,
  getPostCompletionRecommendations,
  paletteForTitle,
} from './recommendations';
import {
  getCachedRecapPath,
  saveRecapAudioBase64,
} from './audio';
import {
  clearSessionToken,
  getSessionEmail,
  getSessionToken,
  setSessionEmail,
  setSessionToken,
} from './auth';
import {
  Book,
  BookMemoryNote,
  BookStatus,
  DraftPlatform,
  DraftVersion,
  IntakeTurnResult,
  LeaderboardData,
  RecapData,
  ReviewMode,
  SuggestedRating,
  TrackerSummary,
  UserMemoryTrait,
  UserProfile,
} from './types';

const GENRES_STORAGE_KEY = 'theia_preferred_genres';
const ONBOARDING_STORAGE_KEY = 'theia_needs_onboarding';

async function readLocalValue(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function writeLocalValue(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      if (typeof window !== 'undefined') window.localStorage.setItem(key, value);
    } catch {
      // Ignore storage quota/privacy errors
    }
    return;
  }
  try {
    await SecureStore.setItemAsync(key, value);
  } catch {
    // Ignore native storage errors
  }
}

async function removeLocalValue(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      if (typeof window !== 'undefined') window.localStorage.removeItem(key);
    } catch {
      // Ignore storage errors
    }
    return;
  }
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // Ignore native storage errors
  }
}

function makeUuidV4(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

interface TheiaStoreValue {
  authReady: boolean;
  isAuthenticated: boolean;
  userEmail: string | null;
  profile: UserProfile | null;
  updateProfile: (
    patch: Partial<{
      display_name: string | null;
      avatar_url: string | null;
      bio: string | null;
      location: string | null;
      preferred_language: string;
      preferred_voice: string;
      auto_speak_replies: boolean;
    }>
  ) => Promise<UserProfile>;
  token: string | null;
  isLoading: boolean;
  error: string | null;
  clearError: () => void;
  signIn: (email: string, password: string) => Promise<void>;
  register: (payload: {
    email: string;
    password: string;
    displayName?: string;
    preferredLanguage: string;
    preferredVoice?: string;
  }) => Promise<void>;
  signOut: () => Promise<void>;
  refreshBootstrap: () => Promise<void>;
  books: Book[];
  activeBook: Book | null;
  setActiveBookId: (bookId: string) => void;
  updateBook: (
    bookId: string,
    patch: Partial<{
      title: string;
      author: string;
      status: BookStatus;
      current_chapter: number;
      rating: number | null;
      posted: boolean;
    }>
  ) => Promise<void>;
  deleteBook: (bookId: string) => Promise<void>;
  notes: BookMemoryNote[];
  getNotesForBook: (bookId: string) => BookMemoryNote[];
  refreshBookNotes: (bookId: string) => Promise<void>;
  toggleNoteInclude: (noteId: string) => Promise<void>;
  toggleNotePin: (noteId: string) => Promise<void>;
  dropNoteQa: (noteId: string) => Promise<void>;
  updateNoteText: (noteId: string, cleanedNote: string) => Promise<void>;
  answerNoteFollowup: (noteId: string, answer: string) => Promise<void>;
  deleteNote: (noteId: string) => Promise<void>;
  drafts: DraftVersion[];
  getDraftsForBook: (bookId: string) => DraftVersion[];
  generateDraft: (
    bookId: string,
    platform: DraftPlatform,
    reviewMode?: ReviewMode
  ) => Promise<DraftVersion>;
  addCommentRevision: (
    bookId: string,
    platform: DraftPlatform,
    comment: string,
    targetParagraphId?: string | null,
    reviewMode?: ReviewMode
  ) => Promise<DraftVersion>;
  suggestBookRating: (bookId: string) => Promise<SuggestedRating>;
  tracker: TrackerSummary | null;
  leaderboard: LeaderboardData | null;
  refreshTracker: () => Promise<TrackerSummary | null>;
  refreshLeaderboard: () => Promise<LeaderboardData | null>;
  updateReadingGoal: (dailyGoalMinutes: number) => Promise<void>;
  logReadingSession: (minutes: number, bookId?: string | null) => Promise<number>;
  logReviewShare: (platform: DraftPlatform, bookId?: string | null) => Promise<number>;
  translateText: (params: {
    text: string;
    targetLanguageCode: string;
    sourceLanguageCode?: string;
    outputScript?: string;
  }) => Promise<string>;
  transliterateText: (params: {
    text: string;
    sourceLanguageCode: string;
    targetLanguageCode: string;
  }) => Promise<string>;
  recaps: Record<string, RecapData>;
  generateRecap: (bookId: string) => Promise<RecapData>;
  traits: UserMemoryTrait[];
  removeTrait: (traitId: string) => Promise<void>;
  preferredGenres: string[];
  setPreferredGenres: (genres: string[]) => void;
  needsOnboarding: boolean;
  completeOnboarding: () => void;
  fetchOnboardingRecommendations: (
    genres: string[],
    limit?: number
  ) => Promise<{
    items: RecommendedBook[];
    basisSubtitle: string;
    source: 'sarvam_ai' | 'fallback';
  }>;
  fetchNextRecommendations: (params?: {
    completedBook?: Book | null;
    genres?: string[];
    limit?: number;
  }) => Promise<{
    items: RecommendedBook[];
    basisSubtitle: string;
    source: 'sarvam_ai' | 'fallback';
  }>;
  lastIntake: IntakeTurnResult | null;
  submitIntakeTurn: (params: {
    text?: string;
    audioUri?: string;
    fileName?: string;
    mimeType?: string;
    activeBookId?: string;
    languageCode?: string;
    speakReply?: boolean;
    history?: { role: 'user' | 'assistant'; text: string }[];
    turnsSinceLastFollowup?: number;
    signal?: AbortSignal;
  }) => Promise<IntakeTurnResult>;
}

const TheiaStoreContext = createContext<TheiaStoreValue | null>(null);

export function TheiaStoreProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [books, setBooks] = useState<Book[]>([]);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [notes, setNotes] = useState<BookMemoryNote[]>([]);
  const [drafts, setDrafts] = useState<DraftVersion[]>([]);
  const [traits, setTraits] = useState<UserMemoryTrait[]>([]);
  const [recaps, setRecaps] = useState<Record<string, RecapData>>({});
  const [tracker, setTracker] = useState<TrackerSummary | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardData | null>(null);
  const [preferredGenres, setPreferredGenresState] = useState<string[]>([]);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [lastIntake, setLastIntake] = useState<IntakeTurnResult | null>(null);

  const setPreferredGenres = useCallback((genres: string[]) => {
    setPreferredGenresState(genres);
    void writeLocalValue(GENRES_STORAGE_KEY, JSON.stringify(genres));
  }, []);

  const completeOnboarding = useCallback(() => {
    setNeedsOnboarding(false);
    void removeLocalValue(ONBOARDING_STORAGE_KEY);
  }, []);

  const applyCountsToBooks = useCallback(
    (rawBooks: Book[], allNotes: BookMemoryNote[]) => {
      const chapterByBook = new Map<string, number>(
        rawBooks.map((b) => [b.id, b.currentChapter])
      );
      const counts = new Map<string, number>();
      for (const n of allNotes) {
        const maxChapter = chapterByBook.get(n.bookId);
        if (maxChapter !== undefined && n.chapter <= maxChapter) {
          counts.set(n.bookId, (counts.get(n.bookId) ?? 0) + 1);
        }
      }
      return rawBooks.map((b) => ({
        ...b,
        thoughtCount: counts.get(b.id) ?? 0,
      }));
    },
    []
  );

  const hydrateWithToken = useCallback(
    async (authToken: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const data = await fetchBootstrap(authToken);
        const mappedNotes = data.book_memory.map(mapNote);
        const notesById = new Map(mappedNotes.map((n) => [n.id, n]));
        const mappedBooks = applyCountsToBooks(
          data.books.map((b) => mapBook(b)),
          mappedNotes
        );
        const mappedTraits = data.user_memory.map(mapTrait);
        const mappedDrafts = data.draft_versions
          .map((d) => mapDraft(d, notesById))
          .sort((a, b) => a.version - b.version);

        setBooks(mappedBooks);
        setNotes(mappedNotes);
        setTraits(mappedTraits);
        setDrafts(mappedDrafts);
        if (data.user) {
          setProfile(mapProfile(data.user));
        }
        // Default to the most recently updated 'reading' book (Last Read Book)
        const latestReading = [...mappedBooks]
          .filter((b) => b.status === 'reading')
          .sort((a, b) => {
            const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
            const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
            return tb - ta;
          })[0];
        setActiveBookId((prev) =>
          prev && mappedBooks.some((b) => b.id === prev)
            ? prev
            : latestReading?.id ?? mappedBooks[0]?.id ?? null
        );
        // Best-effort tracker refresh so Home header streak/points stay current
        void fetchTrackerMeApi(authToken)
          .then((res) => setTracker(mapTrackerSummary(res)))
          .catch(() => {
            // Non-blocking
          });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to reach backend';
        setError(msg);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [applyCountsToBooks]
  );

  // Cold start: check saved session token & hydrate from live backend
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [savedToken, savedEmail, savedGenresRaw, savedOnboarding] =
          await Promise.all([
            getSessionToken(),
            getSessionEmail(),
            readLocalValue(GENRES_STORAGE_KEY),
            readLocalValue(ONBOARDING_STORAGE_KEY),
          ]);
        if (active && savedGenresRaw) {
          try {
            const parsed = JSON.parse(savedGenresRaw);
            if (Array.isArray(parsed)) {
              setPreferredGenresState(parsed.filter((g) => typeof g === 'string'));
            }
          } catch {
            // Ignore malformed local genres
          }
        }
        if (active && savedOnboarding === '1') {
          setNeedsOnboarding(true);
        }
        if (savedToken && active) {
          setToken(savedToken);
          setUserEmail(savedEmail);
          await hydrateWithToken(savedToken).catch(() => {
            // Keep error banner visible; user can retry or sign out
          });
        }
      } finally {
        if (active) setAuthReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [hydrateWithToken]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const normalized = email.trim().toLowerCase();
      if (!normalized || !password) throw new Error('Enter your email and password');
      setIsLoading(true);
      setError(null);
      try {
        const res = await loginApi({ email: normalized, password });
        await Promise.all([
          setSessionToken(res.access_token),
          setSessionEmail(normalized),
        ]);
        setToken(res.access_token);
        setUserEmail(normalized);
        setProfile(mapProfile(res.user));
        setNeedsOnboarding(false);
        void removeLocalValue(ONBOARDING_STORAGE_KEY);
        await hydrateWithToken(res.access_token);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sign-in failed';
        setError(msg);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [hydrateWithToken]
  );

  const register = useCallback(
    async (payload: {
      email: string;
      password: string;
      displayName?: string;
      preferredLanguage: string;
      preferredVoice?: string;
    }) => {
      const normalized = payload.email.trim().toLowerCase();
      if (!normalized || !payload.password) {
        throw new Error('Email and password are required');
      }
      setIsLoading(true);
      setError(null);
      try {
        const res = await registerApi({
          email: normalized,
          password: payload.password,
          display_name: payload.displayName?.trim() || undefined,
          preferred_language: payload.preferredLanguage,
          preferred_voice: payload.preferredVoice,
        });
        await Promise.all([
          setSessionToken(res.access_token),
          setSessionEmail(normalized),
        ]);
        setToken(res.access_token);
        setUserEmail(normalized);
        setProfile(mapProfile(res.user));
        setNeedsOnboarding(true);
        void writeLocalValue(ONBOARDING_STORAGE_KEY, '1');
        await hydrateWithToken(res.access_token);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Registration failed';
        setError(msg);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [hydrateWithToken]
  );

  const signOut = useCallback(async () => {
    await Promise.all([
      clearSessionToken(),
      removeLocalValue(GENRES_STORAGE_KEY),
      removeLocalValue(ONBOARDING_STORAGE_KEY),
    ]);
    setToken(null);
    setUserEmail(null);
    setProfile(null);
    setBooks([]);
    setNotes([]);
    setDrafts([]);
    setTraits([]);
    setRecaps({});
    setTracker(null);
    setLeaderboard(null);
    setPreferredGenresState([]);
    setNeedsOnboarding(false);
    setActiveBookId(null);
    setLastIntake(null);
    setError(null);
  }, []);

  const refreshBootstrap = useCallback(async () => {
    if (!token) return;
    await hydrateWithToken(token);
  }, [token, hydrateWithToken]);

  const refreshBookNotes = useCallback(
    async (bookId: string) => {
      if (!token) return;
      const rows = await fetchBookNotesApi(token, bookId);
      const mapped = rows.map(mapNote);
      setNotes((prev) => {
        const others = prev.filter((n) => n.bookId !== bookId);
        const next = [...others, ...mapped];
        setBooks((prevBooks) => applyCountsToBooks(prevBooks, next));
        return next;
      });
    },
    [token, applyCountsToBooks]
  );

  const requireToken = useCallback(() => {
    if (!token) throw new Error('Please sign in first');
    return token;
  }, [token]);

  const mutateNote = useCallback(
    async (
      noteId: string,
      optimistic: (n: BookMemoryNote) => BookMemoryNote,
      patch: Parameters<typeof patchNoteApi>[2]
    ) => {
      const authToken = requireToken();
      let snapshot: BookMemoryNote[] = [];
      setNotes((prev) => {
        snapshot = prev;
        return prev.map((n) => (n.id === noteId ? optimistic(n) : n));
      });
      try {
        const updated = mapNote(await patchNoteApi(authToken, noteId, patch));
        setNotes((prev) => prev.map((n) => (n.id === noteId ? updated : n)));
      } catch (err) {
        setNotes(snapshot);
        setError(err instanceof Error ? err.message : 'Failed to update note');
        throw err;
      }
    },
    [requireToken]
  );

  const submitIntakeTurn = useCallback(
    async (params: {
      text?: string;
      audioUri?: string;
      fileName?: string;
      mimeType?: string;
      activeBookId?: string;
      languageCode?: string;
      speakReply?: boolean;
      history?: { role: 'user' | 'assistant'; text: string }[];
      turnsSinceLastFollowup?: number;
      signal?: AbortSignal;
    }) => {
      const authToken = requireToken();
      setError(null);
      const noteId = makeUuidV4();
      const raw = await postIntakeTurn(authToken, {
        ...params,
        noteId,
        languageCode: params.languageCode ?? profile?.preferredLanguage ?? 'en-IN',
        speakReply: params.speakReply ?? profile?.autoSpeakReplies ?? true,
        signal: params.signal,
      });
      const result = mapIntakeTurn(raw);
      if (params.signal?.aborted) {
        return result;
      }
      setLastIntake(result);

      if (result.activeBook) {
        setActiveBookId(result.activeBook.id);
      }
      // Refresh state from Postgres so counts/book metadata/new note are synced
      await hydrateWithToken(authToken);
      return result;
    },
    [requireToken, hydrateWithToken, profile]
  );

  const updateProfile = useCallback(
    async (patch: Parameters<typeof patchProfileApi>[1]) => {
      const authToken = requireToken();
      const updated = mapProfile(await patchProfileApi(authToken, patch));
      setProfile(updated);
      return updated;
    },
    [requireToken]
  );

  const updateBook = useCallback(
    async (
      bookId: string,
      patch: Parameters<typeof patchBookApi>[2]
    ) => {
      const authToken = requireToken();
      const updated = await patchBookApi(authToken, bookId, patch);
      setBooks((prev) => {
        const mapped = mapBook(updated);
        const count = notes.filter(
          (n) => n.bookId === bookId && n.chapter <= mapped.currentChapter
        ).length;
        return prev.map((b) =>
          b.id === bookId ? { ...mapped, thoughtCount: count } : b
        );
      });
    },
    [requireToken, notes]
  );

  const generateDraft = useCallback(
    async (
      bookId: string,
      platform: DraftPlatform,
      reviewMode: ReviewMode = 'deep_editorial'
    ) => {
      const authToken = requireToken();
      const raw = await generateDraftApi(authToken, bookId, platform, reviewMode);
      const notesById = new Map(notes.map((n) => [n.id, n]));
      const mapped = mapDraft(raw, notesById);
      setDrafts((prev) =>
        [...prev.filter((d) => d.id !== mapped.id), mapped].sort(
          (a, b) => a.version - b.version
        )
      );
      void fetchTrackerMeApi(authToken)
        .then((res) => setTracker(mapTrackerSummary(res)))
        .catch(() => {});
      return mapped;
    },
    [requireToken, notes]
  );

  const addCommentRevision = useCallback(
    async (
      bookId: string,
      platform: DraftPlatform,
      comment: string,
      targetParagraphId?: string | null,
      reviewMode?: ReviewMode
    ) => {
      const authToken = requireToken();
      const raw = await reviseDraftApi(authToken, bookId, {
        comment,
        target_paragraph_id: targetParagraphId ?? null,
        platform,
        review_mode: reviewMode,
      });
      const notesById = new Map(notes.map((n) => [n.id, n]));
      const mapped = mapDraft(raw, notesById);
      setDrafts((prev) =>
        [...prev.filter((d) => d.id !== mapped.id), mapped].sort(
          (a, b) => a.version - b.version
        )
      );
      return mapped;
    },
    [requireToken, notes]
  );

  const suggestBookRating = useCallback(
    async (bookId: string) => {
      const authToken = requireToken();
      const raw = await suggestBookRatingApi(authToken, bookId);
      return mapSuggestedRating(raw);
    },
    [requireToken]
  );

  const refreshTracker = useCallback(async () => {
    if (!token) return null;
    const raw = await fetchTrackerMeApi(token);
    const mapped = mapTrackerSummary(raw);
    setTracker(mapped);
    return mapped;
  }, [token]);

  const refreshLeaderboard = useCallback(async () => {
    if (!token) return null;
    const raw = await fetchLeaderboardApi(token);
    const mapped = mapLeaderboard(raw);
    setLeaderboard(mapped);
    return mapped;
  }, [token]);

  const updateReadingGoal = useCallback(
    async (dailyGoalMinutes: number) => {
      const authToken = requireToken();
      const updated = mapProfile(await patchTrackerGoalApi(authToken, dailyGoalMinutes));
      setProfile(updated);
      setTracker((prev) => (prev ? { ...prev, dailyGoalMinutes } : prev));
    },
    [requireToken]
  );

  const logReadingSession = useCallback(
    async (minutes: number, bookId?: string | null) => {
      const authToken = requireToken();
      const log = await logReadingSessionApi(authToken, {
        book_id: bookId ?? null,
        minutes,
      });
      await refreshTracker();
      return log.points;
    },
    [requireToken, refreshTracker]
  );

  const logReviewShare = useCallback(
    async (platform: DraftPlatform, bookId?: string | null) => {
      const authToken = requireToken();
      const log = await logReviewShareApi(authToken, {
        book_id: bookId ?? null,
        platform,
      });
      if (bookId) {
        setBooks((prev) =>
          prev.map((b) => (b.id === bookId ? { ...b, posted: true } : b))
        );
      }
      await refreshTracker();
      return log.points;
    },
    [requireToken, refreshTracker]
  );

  const translateText = useCallback(
    async (params: {
      text: string;
      targetLanguageCode: string;
      sourceLanguageCode?: string;
      outputScript?: string;
    }) => {
      const authToken = requireToken();
      const res = await translateTextApi(authToken, {
        text: params.text,
        target_language_code: params.targetLanguageCode,
        source_language_code: params.sourceLanguageCode ?? 'auto',
        output_script: params.outputScript,
      });
      void refreshTracker();
      return res.translated_text;
    },
    [requireToken, refreshTracker]
  );

  const transliterateText = useCallback(
    async (params: {
      text: string;
      sourceLanguageCode: string;
      targetLanguageCode: string;
    }) => {
      const authToken = requireToken();
      const res = await transliterateTextApi(authToken, {
        text: params.text,
        source_language_code: params.sourceLanguageCode,
        target_language_code: params.targetLanguageCode,
      });
      return res.transliterated_text;
    },
    [requireToken]
  );

  const generateRecap = useCallback(
    async (bookId: string) => {
      const authToken = requireToken();
      const raw = await generateRecapApi(authToken, bookId);
      let audioUri = getCachedRecapPath(bookId, raw.up_to_chapter);
      if (raw.audio_base64) {
        audioUri = await saveRecapAudioBase64(
          bookId,
          raw.up_to_chapter,
          raw.audio_base64
        );
      }
      const mapped: RecapData = {
        bookId: raw.book_id,
        upToChapter: raw.up_to_chapter,
        noteCount: raw.note_count,
        durationSeconds: raw.duration_seconds,
        audioUri,
        segments: raw.segments.map((s, idx) => ({
          id: `seg-${raw.up_to_chapter}-${idx}`,
          chapter: s.chapter,
          label: `[Ch. ${s.chapter}]`,
          text: s.text,
          startSec: s.start_sec ?? idx * 12,
          endSec: s.end_sec ?? (idx + 1) * 12,
          sourceNoteIds: s.source_note_ids,
        })),
      };
      setRecaps((prev) => ({ ...prev, [bookId]: mapped }));
      return mapped;
    },
    [requireToken]
  );

  const fetchOnboardingRecommendations = useCallback(
    async (genres: string[], limit = 6) => {
      const existingTitles = books.map((b) => b.title);
      if (!token) {
        return {
          items: getOnboardingRecommendations(genres, existingTitles, limit),
          basisSubtitle:
            genres.length > 0
              ? `Picked for your taste (${genres.slice(0, 3).join(', ')})`
              : 'Opening picks for your shelf',
          source: 'fallback' as const,
        };
      }
      try {
        const res = await fetchOnboardingRecommendationsApi(token, genres, limit);
        const mapped: RecommendedBook[] = res.items.map((item) => ({
          id: item.id,
          title: item.title,
          author: item.author,
          genres: item.genres ?? [],
          matchTag: item.match_tag || 'Picked for You',
          reason: item.reason,
          brief: item.brief || '',
          coverUrl: item.cover_url ?? null,
          coverPalette: paletteForTitle(item.title),
        }));
        if (mapped.length === 0) {
          throw new Error('Empty recommendation list');
        }
        return {
          items: mapped,
          basisSubtitle: res.basis_subtitle,
          source: res.source,
        };
      } catch {
        return {
          items: getOnboardingRecommendations(genres, existingTitles, limit),
          basisSubtitle:
            genres.length > 0
              ? `Picked for your taste (${genres.slice(0, 3).join(', ')})`
              : 'Opening picks for your shelf',
          source: 'fallback' as const,
        };
      }
    },
    [token, books]
  );

  const fetchNextRecommendations = useCallback(
    async (
      params: {
        completedBook?: Book | null;
        genres?: string[];
        limit?: number;
      } = {}
    ) => {
      const limit = params.limit ?? 4;
      const genres = params.genres ?? preferredGenres;
      const existingTitles = books.map((b) => b.title);
      const completed =
        params.completedBook ??
        books.find((b) => b.status === 'finished') ??
        null;

      if (!token) {
        const items = completed
          ? getPostCompletionRecommendations(completed, genres, existingTitles, limit)
          : getOnboardingRecommendations(genres, existingTitles, limit);
        return {
          items,
          basisSubtitle: completed
            ? `Because you finished ${completed.shortTitle ?? completed.title}`
            : 'Picked for your reading taste',
          source: 'fallback' as const,
        };
      }
      try {
        const res = await fetchNextRecommendationsApi(token, {
          completedBookId: completed?.id ?? null,
          genres,
          limit,
        });
        const mapped: RecommendedBook[] = res.items.map((item) => ({
          id: item.id,
          title: item.title,
          author: item.author,
          genres: item.genres ?? [],
          matchTag: item.match_tag || 'Next Read',
          reason: item.reason,
          brief: item.brief || '',
          coverUrl: item.cover_url ?? null,
          coverPalette: paletteForTitle(item.title),
        }));
        if (mapped.length === 0) {
          throw new Error('Empty recommendation list');
        }
        return {
          items: mapped,
          basisSubtitle: res.basis_subtitle,
          source: res.source,
        };
      } catch {
        const items = completed
          ? getPostCompletionRecommendations(completed, genres, existingTitles, limit)
          : getOnboardingRecommendations(genres, existingTitles, limit);
        return {
          items,
          basisSubtitle: completed
            ? `Because you finished ${completed.shortTitle ?? completed.title}`
            : 'Picked for your reading taste',
          source: 'fallback' as const,
        };
      }
    },
    [token, books, preferredGenres]
  );

  const removeTrait = useCallback(
    async (traitId: string) => {
      const authToken = requireToken();
      const snapshot = traits;
      setTraits((prev) => prev.filter((t) => t.id !== traitId));
      try {
        await deleteUserMemoryApi(authToken, traitId);
      } catch (err) {
        setTraits(snapshot);
        setError(err instanceof Error ? err.message : 'Failed to delete trait');
        throw err;
      }
    },
    [requireToken, traits]
  );

  const deleteBook = useCallback(
    async (bookId: string) => {
      const authToken = requireToken();
      const prevBooks = books;
      const prevNotes = notes;
      const prevDrafts = drafts;
      const prevRecaps = recaps;
      const prevActiveBookId = activeBookId;

      const remainingBooks = books.filter((b) => b.id !== bookId);
      setBooks(remainingBooks);
      setNotes((prev) => prev.filter((n) => n.bookId !== bookId));
      setDrafts((prev) => prev.filter((d) => d.bookId !== bookId));
      setRecaps((prev) => {
        if (!(bookId in prev)) return prev;
        const copy = { ...prev };
        delete copy[bookId];
        return copy;
      });
      if (activeBookId === bookId) {
        const nextReading = remainingBooks.find((b) => b.status === 'reading');
        setActiveBookId(nextReading?.id ?? remainingBooks[0]?.id ?? null);
      }

      try {
        await deleteBookApi(authToken, bookId);
      } catch (err) {
        setBooks(prevBooks);
        setNotes(prevNotes);
        setDrafts(prevDrafts);
        setRecaps(prevRecaps);
        setActiveBookId(prevActiveBookId);
        setError(err instanceof Error ? err.message : 'Failed to delete book');
        throw err;
      }
    },
    [requireToken, books, notes, drafts, recaps, activeBookId]
  );

  const deleteNote = useCallback(
    async (noteId: string) => {
      const authToken = requireToken();
      const prevNotes = notes;
      const prevBooks = books;
      const nextNotes = notes.filter((n) => n.id !== noteId);
      setNotes(nextNotes);
      setBooks((curr) => applyCountsToBooks(curr, nextNotes));

      try {
        await deleteNoteApi(authToken, noteId);
      } catch (err) {
        setNotes(prevNotes);
        setBooks(prevBooks);
        setError(err instanceof Error ? err.message : 'Failed to delete thought');
        throw err;
      }
    },
    [requireToken, notes, books, applyCountsToBooks]
  );

  const activeBook = useMemo(
    () => books.find((b) => b.id === activeBookId) ?? books[0] ?? null,
    [books, activeBookId]
  );

  const value = useMemo<TheiaStoreValue>(
    () => ({
      authReady,
      isAuthenticated: Boolean(token),
      userEmail,
      profile,
      updateProfile,
      token,
      isLoading,
      error,
      clearError: () => setError(null),
      signIn,
      register,
      signOut,
      refreshBootstrap,
      books,
      activeBook,
      setActiveBookId,
      updateBook,
      deleteBook,
      notes,
      getNotesForBook: (bookId: string) => {
        const targetBook = books.find((b) => b.id === bookId);
        return notes
          .filter(
            (n) =>
              n.bookId === bookId &&
              (!targetBook || n.chapter <= targetBook.currentChapter)
          )
          .sort((a, b) => {
            if (b.chapter !== a.chapter) return b.chapter - a.chapter;
            const ta = a.createdAt ? Date.parse(a.createdAt) || 0 : 0;
            const tb = b.createdAt ? Date.parse(b.createdAt) || 0 : 0;
            return tb - ta;
          });
      },
      refreshBookNotes,
      toggleNoteInclude: (noteId: string) => {
        const target = notes.find((n) => n.id === noteId);
        if (!target) return Promise.resolve();
        const nextVal = !target.includeInReview;
        return mutateNote(
          noteId,
          (n) => ({ ...n, includeInReview: nextVal }),
          { include_in_review: nextVal }
        );
      },
      toggleNotePin: (noteId: string) => {
        const target = notes.find((n) => n.id === noteId);
        if (!target) return Promise.resolve();
        const nextVal = !target.pinned;
        return mutateNote(noteId, (n) => ({ ...n, pinned: nextVal }), {
          pinned: nextVal,
        });
      },
      dropNoteQa: (noteId: string) =>
        mutateNote(noteId, (n) => ({ ...n, dropFollowupQa: true }), {
          drop_followup_qa: true,
        }),
      updateNoteText: (noteId: string, cleanedNote: string) =>
        mutateNote(noteId, (n) => ({ ...n, cleanedNote }), {
          cleaned_note: cleanedNote,
        }),
      answerNoteFollowup: (noteId: string, answer: string) =>
        mutateNote(noteId, (n) => ({ ...n, aiFollowupA: answer }), {
          ai_followup_a: answer,
        }),
      deleteNote,
      drafts,
      getDraftsForBook: (bookId: string) =>
        drafts
          .filter((d) => d.bookId === bookId)
          .sort((a, b) => a.version - b.version),
      generateDraft,
      addCommentRevision,
      suggestBookRating,
      tracker,
      leaderboard,
      refreshTracker,
      refreshLeaderboard,
      updateReadingGoal,
      logReadingSession,
      logReviewShare,
      translateText,
      transliterateText,
      recaps,
      generateRecap,
      traits,
      removeTrait,
      preferredGenres,
      setPreferredGenres,
      needsOnboarding,
      completeOnboarding,
      fetchOnboardingRecommendations,
      fetchNextRecommendations,
      lastIntake,
      submitIntakeTurn,
    }),
    [
      authReady,
      token,
      userEmail,
      profile,
      updateProfile,
      isLoading,
      error,
      signIn,
      register,
      signOut,
      refreshBootstrap,
      books,
      activeBook,
      updateBook,
      deleteBook,
      notes,
      refreshBookNotes,
      mutateNote,
      deleteNote,
      drafts,
      generateDraft,
      addCommentRevision,
      suggestBookRating,
      tracker,
      leaderboard,
      refreshTracker,
      refreshLeaderboard,
      updateReadingGoal,
      logReadingSession,
      logReviewShare,
      translateText,
      transliterateText,
      recaps,
      generateRecap,
      traits,
      removeTrait,
      preferredGenres,
      setPreferredGenres,
      needsOnboarding,
      completeOnboarding,
      fetchOnboardingRecommendations,
      fetchNextRecommendations,
      lastIntake,
      submitIntakeTurn,
    ]
  );

  return (
    <TheiaStoreContext.Provider value={value}>
      {children}
    </TheiaStoreContext.Provider>
  );
}

export function useTheiaStore(): TheiaStoreValue {
  const ctx = useContext(TheiaStoreContext);
  if (!ctx) {
    throw new Error('useTheiaStore must be used inside TheiaStoreProvider');
  }
  return ctx;
}
