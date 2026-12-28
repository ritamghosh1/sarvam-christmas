import { useFocusEffect, useRouter } from 'expo-router';
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  Headphones,
  MessageSquareText,
  Mic,
  PenLine,
  Plus,
  Sparkles,
  Star,
  X,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppShell } from '../components/AppShell';
import { MonoBadge } from '../components/Badges';
import { BookCover } from '../components/BookCover';
import { MicToSpecsOverlay } from '../components/MicToSpecsMorph';
import {
  EditorialPress,
  StaggeredEntrance,
  SwipeableBookCard,
} from '../components/Motion';
import { PostCompletionRecModal } from '../components/PostCompletionRecModal';
import { RecommendationsModal } from '../components/RecommendationsModal';
import {
  RecommendedBook,
  getGenreLabel,
  getOnboardingRecommendations,
  getPostCompletionRecommendations,
} from '../lib/recommendations';
import { useResponsive } from '../lib/responsive';
import { useTheiaStore } from '../lib/store';
import { Book, defaultVoiceForLanguage, getLanguageOption } from '../lib/types';

const INITIAL_NOTES_LIMIT = 1;
const NOTES_PAGE_SIZE = 3;

export default function AgentHomeScreen() {
  const router = useRouter();
  const { isDesktopWeb } = useResponsive();
  const {
    authReady,
    isAuthenticated,
    needsOnboarding,
    isLoading,
    error,
    clearError,
    signIn,
    register,
    refreshBootstrap,
    books,
    activeBook,
    setActiveBookId,
    updateBook,
    submitIntakeTurn,
    profile,
    userEmail,
    preferredGenres,
    getNotesForBook,
  } = useTheiaStore();

  // Streamlined Auth state (Name, Email, Password only on Create Account)
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [isMorphing, setIsMorphing] = useState(false);

  // Create New Book modal (uses intake tool-calling + Open Library metadata)
  const [newBookOpen, setNewBookOpen] = useState(false);
  const [newBookTitle, setNewBookTitle] = useState('');
  const [newBookAuthor, setNewBookAuthor] = useState('');
  const [newBookChapter, setNewBookChapter] = useState('1');
  const [creatingBook, setCreatingBook] = useState(false);
  const [createBookError, setCreateBookError] = useState<string | null>(null);

  // Case 2 Post-Completion Recommendation Modal
  const [completedBookModal, setCompletedBookModal] = useState<Book | null>(null);
  const [finishingBookId, setFinishingBookId] = useState<string | null>(null);
  const [addingRecId, setAddingRecId] = useState<string | null>(null);
  const [addedRecIds, setAddedRecIds] = useState<Record<string, boolean>>({});
  const [recActionError, setRecActionError] = useState<string | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [recommendationsOpen, setRecommendationsOpen] = useState(false);
  const [modalRecommendations, setModalRecommendations] = useState<RecommendedBook[]>([]);
  const [visibleNotesLimit, setVisibleNotesLimit] = useState(INITIAL_NOTES_LIMIT);

  // Redirect newly registered users into the 3-step onboarding flow
  useEffect(() => {
    if (authReady && isAuthenticated && needsOnboarding) {
      router.replace('/onboarding');
    }
  }, [authReady, isAuthenticated, needsOnboarding, router]);

  // Reset overlay cleanly whenever returning to Home from Capture
  useFocusEffect(
    useCallback(() => {
      setIsMorphing(false);
    }, [])
  );

  const handleMicPress = () => {
    if (isMorphing) return;
    setIsMorphing(true);
  };

  const handleMorphComplete = useCallback(() => {
    router.push('/capture');
  }, [router]);

  const handleAuthSubmit = async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) return;
    setSigningIn(true);
    clearError();
    try {
      if (authMode === 'register') {
        await register({
          email: trimmedEmail,
          password,
          displayName: displayName.trim() || undefined,
          preferredLanguage: 'en-IN',
          preferredVoice: defaultVoiceForLanguage('en-IN'),
        });
        router.replace('/onboarding');
      } else {
        await signIn(trimmedEmail, password);
      }
    } catch {
      // Error surfaced via store.error
    } finally {
      setSigningIn(false);
    }
  };

  const readingBooks = useMemo(
    () =>
      [...books]
        .filter((b) => b.status === 'reading')
        .sort((a, b) => {
          const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
          const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
          return tb - ta;
        }),
    [books]
  );
  const finishedBooks = useMemo(
    () =>
      [...books]
        .filter((b) => b.status === 'finished')
        .sort((a, b) => {
          const ta = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
          const tb = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
          return tb - ta;
        }),
    [books]
  );
  const heroBook = useMemo(() => {
    if (activeBook && activeBook.status === 'reading') return activeBook;
    return readingBooks[0] ?? activeBook ?? null;
  }, [activeBook, readingBooks]);
  const heroIdx = heroBook
    ? Math.max(0, readingBooks.findIndex((b) => b.id === heroBook.id))
    : 0;
  const latestFinishedBook = finishedBooks[0] ?? null;
  const existingTitles = useMemo(() => books.map((b) => b.title), [books]);

  useEffect(() => {
    setVisibleNotesLimit(INITIAL_NOTES_LIMIT);
  }, [heroBook?.id]);

  const homeRecommendations = useMemo(() => {
    if (latestFinishedBook) {
      return getPostCompletionRecommendations(
        latestFinishedBook,
        preferredGenres,
        existingTitles,
        4
      );
    }
    return getOnboardingRecommendations(preferredGenres, existingTitles, 4);
  }, [latestFinishedBook, preferredGenres, existingTitles]);

  const bookNotes = heroBook ? getNotesForBook(heroBook.id) : [];
  const visibleNotes = bookNotes.slice(0, visibleNotesLimit);
  const remainingNotesCount = Math.max(0, bookNotes.length - visibleNotes.length);

  if (!authReady || (isAuthenticated && needsOnboarding)) {
    return (
      <SafeAreaView className="flex-1 bg-background items-center justify-center">
        <ActivityIndicator color="#005552" size="large" />
      </SafeAreaView>
    );
  }

  // ---------------------------------------------------------------------------
  // Unauthenticated View — Separate Desktop Web Split vs. Mobile-First Card
  // ---------------------------------------------------------------------------
  if (!isAuthenticated) {
    const canSubmit =
      !signingIn &&
      email.trim().length > 0 &&
      password.length >= (authMode === 'register' ? 6 : 1) &&
      (authMode === 'login' || displayName.trim().length > 0);

    const authCard = (
      <View
        className="bg-surface border border-line rounded-xl p-gutter-xl gap-gutter-md w-full"
        style={{
          maxWidth: 440,
          shadowColor: '#172726',
          shadowOpacity: 0.06,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 6 },
          elevation: 2,
        }}
      >
        <View className="gap-1">
          <Text className="font-headline text-headline-md text-ink">
            {authMode === 'login' ? 'Welcome back' : 'Create your desk'}
          </Text>
          <Text className="font-body text-body-sm text-ink-2">
            {authMode === 'login'
              ? 'Sign in to pick up where you left off.'
              : 'Next, you will pick your language, genres, and opening shelf.'}
          </Text>
        </View>

        <View className="flex-row bg-surface-2 rounded-lg p-1 border border-line">
          <Pressable
            onPress={() => {
              setAuthMode('login');
              clearError();
            }}
            className={`flex-1 py-2 rounded-md items-center ${
              authMode === 'login' ? 'bg-surface border border-line' : ''
            }`}
          >
            <Text
              className={`font-label text-label-md ${
                authMode === 'login' ? 'text-ink' : 'text-ink-2'
              }`}
            >
              Sign In
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setAuthMode('register');
              clearError();
            }}
            className={`flex-1 py-2 rounded-md items-center ${
              authMode === 'register' ? 'bg-surface border border-line' : ''
            }`}
          >
            <Text
              className={`font-label text-label-md ${
                authMode === 'register' ? 'text-ink' : 'text-ink-2'
              }`}
            >
              Create Account
            </Text>
          </Pressable>
        </View>

        {authMode === 'register' && (
          <View className="gap-1">
            <Text className="font-mono-bold text-[10px] tracking-[0.8px] text-muted uppercase">
              Name
            </Text>
            <TextInput
              value={displayName}
              onChangeText={setDisplayName}
              placeholder="Your name"
              placeholderTextColor="#757069"
              autoCapitalize="words"
              className="font-body text-body-md text-ink bg-background border border-line rounded-md px-gutter-md py-3"
            />
          </View>
        )}

        <View className="gap-1">
          <Text className="font-mono-bold text-[10px] tracking-[0.8px] text-muted uppercase">
            Email
          </Text>
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor="#757069"
            autoCapitalize="none"
            keyboardType="email-address"
            className="font-body text-body-md text-ink bg-background border border-line rounded-md px-gutter-md py-3"
          />
        </View>

        <View className="gap-1">
          <Text className="font-mono-bold text-[10px] tracking-[0.8px] text-muted uppercase">
            Password
          </Text>
          <View className="flex-row items-center bg-background border border-line rounded-md px-gutter-md">
            <TextInput
              value={password}
              onChangeText={setPassword}
              placeholder={
                authMode === 'register' ? 'At least 6 characters' : 'Enter password'
              }
              placeholderTextColor="#757069"
              secureTextEntry={!showPassword}
              onSubmitEditing={() => void handleAuthSubmit()}
              className="flex-1 font-body text-body-md text-ink py-3"
            />
            <Pressable
              onPress={() => setShowPassword((v) => !v)}
              className="pl-2 py-2"
            >
              {showPassword ? (
                <EyeOff size={17} color="#67635C" />
              ) : (
                <Eye size={17} color="#67635C" />
              )}
            </Pressable>
          </View>
        </View>

        {error && (
          <View className="bg-terracotta-soft border border-terracotta/30 rounded-md px-gutter-md py-2.5">
            <Text className="font-body text-body-sm text-on-terracotta-soft">
              {error}
            </Text>
          </View>
        )}

        <Pressable
          onPress={() => void handleAuthSubmit()}
          disabled={!canSubmit}
          className={`py-3.5 rounded-md items-center ${
            canSubmit ? 'bg-primary active:opacity-90' : 'bg-line'
          }`}
        >
          {signingIn ? (
            <ActivityIndicator color="#FFFCF6" />
          ) : (
            <Text className="font-label text-label-lg text-on-primary">
              {authMode === 'register' ? 'Continue →' : 'Sign In'}
            </Text>
          )}
        </Pressable>
      </View>
    );

    if (isDesktopWeb) {
      return (
        <View className="flex-1 flex-row bg-background">
          {/* Left Editorial Showcase Panel (10% deep forest teal anchor) */}
          <View
            className="bg-inverse px-14 py-12 justify-between"
            style={{ flex: 1.15 }}
          >
            <View className="flex-row items-center gap-3">
              <Image
                source={require('../assets/logo-mark.png')}
                style={{ width: 44, height: 44, borderRadius: 22 }}
                accessibilityLabel="Theia logo"
              />
              <View>
                <Text className="font-headline text-headline-md text-on-inverse">
                  Theia
                </Text>
                <Text className="font-mono text-[10px] tracking-[1px] text-primary-soft uppercase">
                  Voice-First Reading Companion
                </Text>
              </View>
            </View>

            <View className="gap-7" style={{ maxWidth: 520 }}>
              <View
                style={{
                  width: 56,
                  height: 2,
                  backgroundColor: '#DEAD55',
                  borderRadius: 999,
                }}
              />
              <Text className="font-headline text-[42px] leading-[48px] text-on-inverse">
                Remember every chapter in your own voice.
              </Text>
              <Text className="font-body text-[16px] leading-[26px] text-primary-soft">
                Speak freely in English, Bengali, Hindi, or any Indian language. Theia keeps your notes chapter-locked, spoiler-free, and grounded strictly in what you actually thought.
              </Text>

              {/* Tactile Ivory Sample Thought Card */}
              <View
                className="bg-surface rounded-xl p-5 gap-2.5 border border-line"
                style={{
                  shadowColor: '#070C0C',
                  shadowOpacity: 0.16,
                  shadowRadius: 18,
                  shadowOffset: { width: 0, height: 8 },
                }}
              >
                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center gap-2">
                    <Text className="font-title-italic text-label-lg text-primary">
                      04
                    </Text>
                    <MonoBadge label="CH. 4" />
                    <MonoBadge label="THEORY" tone="surface" />
                  </View>
                  <View className="flex-row items-center gap-1 px-2 py-0.5 rounded-full bg-terracotta-soft">
                    <Mic size={10} color="#B84E1E" />
                    <Text className="font-mono-bold text-[9px] text-on-terracotta-soft uppercase">
                      Voice Note
                    </Text>
                  </View>
                </View>
                <Text className="font-headline-italic text-title-md text-ink leading-[24px]">
                  “The house feels less like a prison and more like an archive of forgotten seasons.”
                </Text>
                <Text className="font-mono text-[10px] text-muted">
                  Piranesi · Grounded in your voice · 0 external plot details
                </Text>
              </View>
            </View>

            <View className="flex-row items-center gap-6">
              <Text className="font-mono text-[11px] text-primary-soft/90">
                22+ Indian Languages
              </Text>
              <Text className="font-mono text-[11px] text-secondary">•</Text>
              <Text className="font-mono text-[11px] text-primary-soft/90">
                Anti-Spoiler Lock
              </Text>
              <Text className="font-mono text-[11px] text-secondary">•</Text>
              <Text className="font-mono text-[11px] text-primary-soft/90">
                Grounded Reviews
              </Text>
            </View>
          </View>

          {/* Right Warm Paper Auth Panel */}
          <ScrollView
            className="bg-background"
            style={{ flex: 1 }}
            contentContainerClassName="flex-grow items-center justify-center px-10 py-12"
            keyboardShouldPersistTaps="handled"
          >
            {authCard}
          </ScrollView>
        </View>
      );
    }

    // Mobile-First Auth View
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
          <ScrollView
            className="flex-1"
            contentContainerClassName="flex-grow justify-center px-gutter-lg py-gutter-xl gap-gutter-lg"
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
            showsVerticalScrollIndicator={false}
          >
            <View className="gap-gutter-md">
              <View className="flex-row items-center gap-gutter-sm">
                <Image
                  source={require('../assets/logo-mark.png')}
                  style={{ width: 44, height: 44, borderRadius: 22 }}
                  accessibilityLabel="Theia logo"
                />
                <View className="flex-1 min-w-0">
                  <Text className="font-headline text-headline-md text-ink">
                    Theia
                  </Text>
                  <Text className="font-mono text-[10px] tracking-[1px] text-muted uppercase">
                    Reading Companion
                  </Text>
                </View>
              </View>

              <View
                style={{
                  width: 40,
                  height: 2,
                  backgroundColor: '#DEAD55',
                  borderRadius: 999,
                }}
              />
              <Text className="font-headline text-display-lg-mobile text-ink leading-[34px]">
                Remember every chapter in your own voice.
              </Text>
              <Text className="font-body text-body-md text-ink-2">
                Capture thoughts in English, Bengali, Hindi, or any Indian language—with spoiler-free recaps and grounded reviews.
              </Text>
            </View>

            {authCard}

            <View className="flex-row flex-wrap items-center justify-center gap-1.5">
              <Sparkles size={13} color="#B84E1E" />
              <Text
                className="font-body text-body-sm text-muted text-center"
                style={{ flexShrink: 1 }}
              >
                Personalized language, genres &amp; picks right after sign-up
              </Text>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // ---------------------------------------------------------------------------
  // Authenticated Home Desk (Desktop Web Workspace vs. Mobile-First Feed)
  // ---------------------------------------------------------------------------
  const openBookToCapture = (book: Book, mode: 'voice' | 'text' = 'text') => {
    setActiveBookId(book.id);
    router.push({ pathname: '/capture', params: { mode } });
  };

  const handleCreateBook = async () => {
    const title = newBookTitle.trim();
    if (!title || creatingBook) return;
    const ch = Math.max(1, parseInt(newBookChapter, 10) || 1);
    const authorPart = newBookAuthor.trim() ? ` by ${newBookAuthor.trim()}` : '';
    setCreatingBook(true);
    setCreateBookError(null);
    try {
      const res = await submitIntakeTurn({
        text: `Start a new book: "${title}"${authorPart}, starting at chapter ${ch}.`,
        languageCode: 'en-IN',
        speakReply: false,
      });
      setNewBookTitle('');
      setNewBookAuthor('');
      setNewBookChapter('1');
      setNewBookOpen(false);
      if (res.activeBook) {
        setActiveBookId(res.activeBook.id);
      }
      router.push({ pathname: '/capture', params: { mode: 'text' } });
    } catch (err) {
      setCreateBookError(
        err instanceof Error ? err.message : 'Could not add book'
      );
    } finally {
      setCreatingBook(false);
    }
  };

  const handleMarkFinished = async (book: Book) => {
    if (finishingBookId) return;
    setFinishingBookId(book.id);
    try {
      await updateBook(book.id, { status: 'finished' });
      setCompletedBookModal({ ...book, status: 'finished' });
    } finally {
      setFinishingBookId(null);
    }
  };

  const openRecommendationsModal = () => {
    setRecActionError(null);
    setModalRecommendations(homeRecommendations);
    setRecommendationsOpen(true);
  };

  const closeRecommendationsModal = () => {
    setRecActionError(null);
    setRecommendationsOpen(false);
  };

  const handleStartRecommendedBook = async (rec: RecommendedBook) => {
    if (addingRecId || addedRecIds[rec.id]) return;
    setAddingRecId(rec.id);
    setRecActionError(null);
    try {
      await submitIntakeTurn({
        text: `Start a new book: "${rec.title}" by ${rec.author}, starting at chapter 1.`,
        languageCode: 'en-IN',
        speakReply: false,
      });
      setAddedRecIds((prev) => ({ ...prev, [rec.id]: true }));
    } catch (err) {
      setRecActionError(
        err instanceof Error ? err.message : 'Could not add book'
      );
    } finally {
      setAddingRecId(null);
    }
  };

  const activeLang = getLanguageOption(profile?.preferredLanguage);
  const recommendationsBasis = latestFinishedBook
    ? `Because you finished ${latestFinishedBook.shortTitle ?? latestFinishedBook.title}`
    : preferredGenres.length > 0
    ? `Matched to ${preferredGenres.slice(0, 2).map(getGenreLabel).join(' · ')}`
    : 'Curated picks tailored to your reading taste';

  const handleSwipePrev = () => {
    if (readingBooks.length > 1 && heroIdx > 0) {
      setActiveBookId(readingBooks[heroIdx - 1].id);
    }
  };
  const handleSwipeNext = () => {
    if (readingBooks.length > 1 && heroIdx < readingBooks.length - 1) {
      setActiveBookId(readingBooks[heroIdx + 1].id);
    }
  };

  const firstName = (
    profile?.displayName?.trim() ||
    userEmail?.trim().split('@')[0] ||
    'Reader'
  ).split(/\s+/)[0];

  const recentThoughtsSection = heroBook ? (
    <StaggeredEntrance delay={90} className="gap-gutter-sm">
      <View className="flex-row items-baseline justify-between gap-2">
        <View className="flex-row items-baseline gap-1.5 flex-1 min-w-0">
          <Text
            className="font-headline text-[19px] leading-[24px] text-ink"
            numberOfLines={1}
          >
            Recent Thoughts
          </Text>
          <Text className="font-mono text-[12px] text-muted">
            · Ch. {heroBook.currentChapter}
          </Text>
        </View>
        <Pressable
          onPress={() => router.push(`/stage/${heroBook.id}`)}
          className="shrink-0"
        >
          <Text className="font-label text-label-sm text-primary">
            Stage Review →
          </Text>
        </Pressable>
      </View>

      {bookNotes.length === 0 ? (
        <EditorialPress
          onPress={() => openBookToCapture(heroBook, 'text')}
          className="bg-surface border border-line rounded-2xl p-gutter-lg gap-gutter-sm"
          style={{
            shadowColor: '#172726',
            shadowOpacity: 0.04,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 3 },
            elevation: 1,
          }}
        >
          <Text className="font-headline text-[30px] leading-[24px] text-ink">
            “
          </Text>
          <Text className="font-headline text-[19px] leading-[26px] text-ink">
            What stood out in Chapter {heroBook.currentChapter} so far?
          </Text>
          <Text className="font-body text-body-sm text-ink-2 leading-[20px]">
            Tap here to jot a quick thought, or use Talk below to speak your mind hands-free.
          </Text>
          <View className="flex-row items-center justify-between pt-gutter-sm mt-1 border-t border-line">
            <View className="flex-row items-center gap-1.5">
              <PenLine size={14} color="#005552" strokeWidth={2} />
              <Text className="font-label text-label-sm text-primary">
                Jot a thought
              </Text>
            </View>
            <Text className="font-label text-label-md text-primary">→</Text>
          </View>
        </EditorialPress>
      ) : (
        <View className="gap-gutter-sm">
          {visibleNotes.map((note, idx) => (
            <EditorialPress
              key={note.id}
              onPress={() => router.push(`/stage/${heroBook.id}`)}
              className="bg-surface border border-line rounded-lg p-gutter-md gap-1.5"
            >
              <View className="flex-row items-center justify-between gap-2">
                <View className="flex-1 min-w-0 flex-row items-center gap-gutter-sm flex-wrap">
                  <Text className="font-title-italic text-label-lg text-primary">
                    {String(idx + 1).padStart(2, '0')}
                  </Text>
                  <MonoBadge label={`CH. ${note.chapter}`} />
                  {note.tags[0] && (
                    <MonoBadge label={note.tags[0]} tone="surface" />
                  )}
                </View>
                <Text className="font-mono text-[10px] text-muted shrink-0">
                  {note.timestampLabel}
                </Text>
              </View>
              <Text className="font-body text-body-sm text-ink" numberOfLines={3}>
                {note.cleanedNote}
              </Text>
            </EditorialPress>
          ))}

          {remainingNotesCount > 0 ? (
            <Pressable
              onPress={() =>
                setVisibleNotesLimit((prev) => prev + NOTES_PAGE_SIZE)
              }
              accessibilityLabel="Load more notes"
              className="self-center flex-row items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-surface border border-line active:bg-surface-2"
            >
              <ChevronDown size={14} color="#005552" strokeWidth={2.2} />
              <Text className="font-label text-label-sm text-primary">
                More ({remainingNotesCount})
              </Text>
            </Pressable>
          ) : (
            visibleNotesLimit > INITIAL_NOTES_LIMIT &&
            bookNotes.length > INITIAL_NOTES_LIMIT && (
              <Pressable
                onPress={() => setVisibleNotesLimit(INITIAL_NOTES_LIMIT)}
                accessibilityLabel="Show fewer notes"
                className="self-center flex-row items-center gap-1 px-3 py-1 rounded-full bg-surface border border-line active:bg-surface-2"
              >
                <ChevronUp size={13} color="#67635C" strokeWidth={2.2} />
                <Text className="font-label text-[11px] text-ink-2">
                  Show less
                </Text>
              </Pressable>
            )
          )}
        </View>
      )}
    </StaggeredEntrance>
  ) : null;

  return (
    <AppShell
      activeTab="home"
      onMicPress={handleMicPress}
      onNewBookPress={() => {
        setCreateBookError(null);
        setNewBookOpen(true);
      }}
    >
      <ScrollView
        className="flex-1"
        contentContainerClassName={
          isDesktopWeb
            ? 'px-8 py-8 gap-6'
            : 'px-gutter-lg pt-gutter-sm pb-gutter-xl gap-gutter-md'
        }
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={() => void refreshBootstrap()}
            tintColor="#005552"
          />
        }
      >
        {/* Shared Compact Header Bar (Mobile & Desktop Web) */}
        <View
          className={`flex-row items-center justify-between gap-2 ${
            isDesktopWeb ? 'pb-3 border-b border-line' : 'pt-1'
          }`}
        >
          {isDesktopWeb ? (
            <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
              <Text className="font-headline text-headline-md text-ink">
                Reading Desk
              </Text>
              <View className="px-2.5 py-1 rounded-full bg-surface border border-line">
                <Text className="font-mono text-[10px] text-muted">
                  {readingBooks.length} reading · {finishedBooks.length} finished
                </Text>
              </View>
            </View>
          ) : (
            <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
              <Image
                source={require('../assets/logo-mark.png')}
                style={{ width: 38, height: 38, borderRadius: 19 }}
                accessibilityLabel="Theia logo"
              />
              <Text
                className="font-headline text-[21px] text-ink leading-[24px]"
                numberOfLines={1}
              >
                Theia
              </Text>
            </View>
          )}

          <View className="flex-row items-center gap-2 shrink-0">
            <Pressable
              onPress={openRecommendationsModal}
              accessibilityLabel="Open book recommendations"
              className="flex-row items-center gap-1.5 px-3.5 py-2 rounded-full bg-terracotta-soft border border-terracotta/25 active:opacity-90 shrink-0"
            >
              <Sparkles size={13} color="#B84E1E" />
              <Text
                numberOfLines={1}
                className="font-label text-label-sm text-on-terracotta-soft"
              >
                Picks
              </Text>
            </Pressable>

            {!isDesktopWeb && (
              <Pressable
                onPress={() => {
                  setCreateBookError(null);
                  setNewBookOpen(true);
                }}
                accessibilityLabel="Create new book"
                className="flex-row items-center gap-1.5 px-3.5 py-2 rounded-full bg-primary active:opacity-90 shrink-0"
              >
                <Plus size={14} color="#FFFCF6" strokeWidth={2.5} />
                <Text
                  numberOfLines={1}
                  className="font-label text-label-sm text-on-primary"
                >
                  New Book
                </Text>
              </Pressable>
            )}
          </View>
        </View>

        {error && (
          <Pressable
            onPress={clearError}
            className="bg-terracotta-soft border border-terracotta/30 rounded-md px-gutter-md py-gutter-sm"
          >
            <Text className="font-body text-body-sm text-on-terracotta-soft">
              {error} (tap to dismiss)
            </Text>
          </Pressable>
        )}

        {/* Editorial Hero Greeting */}
        {!isDesktopWeb && (
          <StaggeredEntrance delay={15} className="pt-1 pb-0.5">
            <Text className="font-headline text-[27px] leading-[33px] text-ink tracking-[-0.4px]">
              Welcome back, {firstName} — ready for your next{' '}
              <Text className="font-headline-italic text-primary">
                reading adventure?
              </Text>
            </Text>
          </StaggeredEntrance>
        )}

        {/* Focused Last Read Book Hero (Dropdown + Swipeable Card) */}
        <StaggeredEntrance delay={40} className="gap-gutter-md">
          {readingBooks.length > 0 && heroBook && (
            <View className="flex-row items-center justify-between gap-2 bg-surface border border-line rounded-2xl px-3 py-2">
              <View className="flex-row items-center gap-2 shrink-0">
                <View className="w-8 h-8 rounded-full bg-primary-soft items-center justify-center">
                  <BookOpen size={15} color="#005552" strokeWidth={2} />
                </View>
                <Text className="font-mono-bold text-[11px] tracking-[0.8px] text-muted uppercase">
                  Last Read
                </Text>
              </View>

              <EditorialPress
                onPress={() => setSwitcherOpen(true)}
                containerStyle={{ flex: 1, maxWidth: '64%' }}
                className="flex-row items-center justify-between gap-1.5 px-3.5 py-2 rounded-full bg-background border border-line"
                accessibilityLabel="Switch active reading book"
              >
                <Text
                  className="font-label text-label-sm text-ink"
                  style={{ flexShrink: 1 }}
                  numberOfLines={1}
                >
                  {heroBook.shortTitle ?? heroBook.title} · Ch. {heroBook.currentChapter}
                </Text>
                <ChevronDown size={14} color="#172726" />
              </EditorialPress>
            </View>
          )}

          {heroBook ? (
            <View className="gap-2.5">
              <SwipeableBookCard
                enabled={!isDesktopWeb && readingBooks.length > 1}
                canSwipePrev={heroIdx > 0}
                canSwipeNext={heroIdx < readingBooks.length - 1}
                onSwipePrev={handleSwipePrev}
                onSwipeNext={handleSwipeNext}
              >
                <View
                  style={{
                    shadowColor: '#172726',
                    shadowOpacity: 0.06,
                    shadowRadius: 14,
                    shadowOffset: { width: 0, height: 4 },
                    elevation: 2,
                  }}
                  className="bg-surface rounded-2xl p-gutter-lg gap-gutter-md border border-line"
                >
                  <Pressable
                    onPress={() => openBookToCapture(heroBook, 'text')}
                    className="flex-row items-start gap-gutter-md"
                  >
                    <BookCover book={heroBook} width={78} height={114} />
                    <View className="flex-1 min-w-0 gap-1.5">
                      <View className="flex-row items-center justify-between gap-1.5">
                        <View className="flex-1 min-w-0 flex-row items-center gap-1.5 flex-wrap">
                          <MonoBadge label={`CH. ${heroBook.currentChapter}`} />
                          <View className="flex-row items-center gap-1 px-2 py-0.5 rounded-full bg-success-soft">
                            <View className="w-1.5 h-1.5 rounded-full bg-success" />
                            <Text className="font-mono-bold text-[9px] text-on-success-soft uppercase">
                              {heroBook.status === 'finished' ? 'Finished' : 'Active'}
                            </Text>
                          </View>
                        </View>

                        {heroBook.status === 'finished' ? (
                          <EditorialPress
                            onPress={() => {
                              setActiveBookId(heroBook.id);
                              router.push(`/draft/${heroBook.id}`);
                            }}
                            accessibilityLabel={`View draft for ${heroBook.title}`}
                            className="flex-row items-center gap-1 px-3 py-1.5 rounded-full bg-surface-2 border border-line shrink-0"
                          >
                            <Text
                              numberOfLines={1}
                              className="font-label text-[11px] text-ink"
                            >
                              Draft
                            </Text>
                          </EditorialPress>
                        ) : (
                          <EditorialPress
                            onPress={() => void handleMarkFinished(heroBook)}
                            disabled={finishingBookId === heroBook.id}
                            accessibilityLabel={`Mark ${heroBook.title} finished`}
                            className="flex-row items-center gap-1 px-3 py-1.5 rounded-full bg-background border border-line shrink-0"
                          >
                            {finishingBookId === heroBook.id ? (
                              <ActivityIndicator size="small" color="#172726" />
                            ) : (
                              <>
                                <CheckCircle2 size={12} color="#172726" strokeWidth={2} />
                                <Text
                                  numberOfLines={1}
                                  className="font-label text-[11px] text-ink"
                                >
                                  Finish
                                </Text>
                              </>
                            )}
                          </EditorialPress>
                        )}
                      </View>

                      <Text
                        className="font-headline text-[21px] text-ink leading-[26px] pt-0.5"
                        style={{ flexShrink: 1 }}
                        numberOfLines={2}
                      >
                        {heroBook.title}
                      </Text>

                      <Text
                        className="font-body text-body-sm text-ink-2"
                        style={{ flexShrink: 1 }}
                        numberOfLines={1}
                      >
                        {heroBook.author || 'Author pending'}
                      </Text>

                      {heroBook.rating ? (
                        <View className="flex-row items-center gap-1 pt-0.5">
                          <Star size={12} color="#DEAD55" fill="#DEAD55" />
                          <Text className="font-mono-bold text-[10px] text-ink">
                            {heroBook.rating}/5
                          </Text>
                        </View>
                      ) : null}

                      <View className="pt-1 gap-1.5">
                        <View className="flex-row items-center justify-between gap-2">
                          <Text className="font-mono text-[10px] text-muted">
                            {heroBook.thoughtCount}{' '}
                            {heroBook.thoughtCount === 1 ? 'thought' : 'thoughts'} saved
                          </Text>
                          <Text className="font-mono text-[10px] text-muted">
                            Ch. {heroBook.currentChapter}
                          </Text>
                        </View>
                        <View className="h-1.5 rounded-full bg-surface-2 overflow-hidden">
                          <View
                            className="h-full rounded-full bg-primary"
                            style={{
                              width: `${Math.min(100, Math.max(8, heroBook.thoughtCount * 10))}%`,
                            }}
                          />
                        </View>
                      </View>
                    </View>
                  </Pressable>

                  {/* 3 Equal Editorial Action Buttons (clean single row at 393px) */}
                  <View className="flex-row items-center gap-2 pt-gutter-md border-t border-line">
                    <EditorialPress
                      onPress={() => openBookToCapture(heroBook, 'text')}
                      containerStyle={{ flex: 1 }}
                      className="flex-row items-center justify-center gap-1.5 px-3 py-2.5 rounded-full bg-primary-soft"
                    >
                      <PenLine size={14} color="#004340" strokeWidth={2} />
                      <Text
                        numberOfLines={1}
                        className="font-label text-label-sm text-on-primary-soft"
                      >
                        Write
                      </Text>
                    </EditorialPress>

                    <EditorialPress
                      onPress={() => {
                        setActiveBookId(heroBook.id);
                        router.push('/recap-sheet');
                      }}
                      containerStyle={{ flex: 1 }}
                      className="flex-row items-center justify-center gap-1.5 px-3 py-2.5 rounded-full bg-terracotta-soft"
                    >
                      <Headphones size={14} color="#B84E1E" strokeWidth={2} />
                      <Text
                        numberOfLines={1}
                        className="font-label text-label-sm text-on-terracotta-soft"
                      >
                        Recap
                      </Text>
                    </EditorialPress>

                    <EditorialPress
                      onPress={() => {
                        setActiveBookId(heroBook.id);
                        router.push(`/stage/${heroBook.id}`);
                      }}
                      containerStyle={{ flex: 1 }}
                      accessibilityLabel="Open review and post creation flow"
                      className="flex-row items-center justify-center gap-1.5 px-3 py-2.5 rounded-full bg-primary"
                    >
                      <MessageSquareText size={14} color="#FFFCF6" strokeWidth={2} />
                      <Text
                        numberOfLines={1}
                        className="font-label text-label-sm text-on-primary"
                      >
                        Review
                      </Text>
                    </EditorialPress>
                  </View>
                </View>
              </SwipeableBookCard>

              {/* Subtle pagination dots when multiple active books exist */}
              {readingBooks.length > 1 && (
                <View className="flex-row items-center justify-center gap-1.5 pt-0.5">
                  {readingBooks.map((b, i) => (
                    <Pressable
                      key={b.id}
                      hitSlop={6}
                      onPress={() => setActiveBookId(b.id)}
                      accessibilityLabel={`Select ${b.title}`}
                      style={{
                        width: i === heroIdx ? 18 : 6,
                        height: 6,
                        borderRadius: 999,
                        backgroundColor: i === heroIdx ? '#005552' : '#DFD9D0',
                      }}
                    />
                  ))}
                </View>
              )}
            </View>
          ) : (
            <View className="bg-surface border border-line rounded-xl p-gutter-lg items-center gap-gutter-md">
              <View className="w-12 h-12 rounded-full bg-surface-2 border border-line items-center justify-center">
                <BookOpen size={22} color="#005552" />
              </View>
              <View className="items-center gap-1">
                <Text className="font-headline text-headline-sm text-ink text-center">
                  No books on your desk yet
                </Text>
                <Text className="font-body text-body-sm text-ink-2 text-center">
                  Open tailored picks, add a book manually, or talk to Theia.
                </Text>
              </View>
              <View className="flex-row flex-wrap items-center justify-center gap-gutter-sm">
                <EditorialPress
                  onPress={() => setNewBookOpen(true)}
                  className="px-gutter-md py-2.5 rounded-full bg-primary"
                >
                  <Text className="font-label text-label-md text-on-primary">
                    + Add Book
                  </Text>
                </EditorialPress>
                <EditorialPress
                  onPress={handleMicPress}
                  className="px-gutter-md py-2.5 rounded-full bg-terracotta-soft border border-terracotta/30"
                >
                  <Text className="font-label text-label-md text-on-terracotta-soft">
                    Talk to Theia
                  </Text>
                </EditorialPress>
                <EditorialPress
                  onPress={openRecommendationsModal}
                  accessibilityLabel="Open book recommendations"
                  className="flex-row items-center gap-1.5 px-gutter-md py-2.5 rounded-full bg-surface-2 border border-line"
                >
                  <Sparkles size={13} color="#B84E1E" />
                  <Text className="font-label text-label-md text-ink">
                    Picks
                  </Text>
                </EditorialPress>
              </View>
            </View>
          )}
        </StaggeredEntrance>

        {/* Recent Thoughts (initially 1 note, paginated on demand via 'More') */}
        {recentThoughtsSection}
      </ScrollView>

      {/* Create New Book Modal (Centered dialog on Desktop Web, bottom sheet on Mobile) */}
      <Modal
        visible={newBookOpen}
        transparent
        animationType={isDesktopWeb ? 'fade' : 'slide'}
        onRequestClose={() => setNewBookOpen(false)}
      >
        <KeyboardAvoidingView
          behavior={
            Platform.OS === 'ios'
              ? 'padding'
              : Platform.OS === 'android'
              ? 'height'
              : undefined
          }
          className="flex-1"
        >
          <View
            className={`flex-1 bg-ink/40 ${
              isDesktopWeb ? 'items-center justify-center p-6' : 'justify-end'
            }`}
          >
            <Pressable
              className="absolute inset-0"
              onPress={() => setNewBookOpen(false)}
            />
            <View
              className={`bg-background border border-line overflow-hidden px-gutter-lg pt-gutter-lg pb-gutter-xl w-full ${
                isDesktopWeb ? 'rounded-xl' : 'rounded-t-2xl border-t'
              }`}
              style={{
                maxWidth: isDesktopWeb ? 480 : undefined,
                maxHeight: '85%',
              }}
            >
              <ScrollView
                style={{ flexShrink: 1 }}
                keyboardShouldPersistTaps="handled"
                bounces={false}
                showsVerticalScrollIndicator={false}
                contentContainerClassName="gap-gutter-md"
              >
                <View className="flex-row items-center justify-between">
                  <Text className="font-headline text-headline-sm text-ink">
                    Add a New Book
                  </Text>
                  <Pressable
                    onPress={() => setNewBookOpen(false)}
                    className="w-8 h-8 rounded-full bg-surface border border-line items-center justify-center"
                  >
                    <X size={16} color="#172726" />
                  </Pressable>
                </View>

                <View className="gap-1">
                  <Text className="font-mono-bold text-[10px] tracking-[0.8px] text-muted uppercase">
                    Book Title
                  </Text>
                  <TextInput
                    value={newBookTitle}
                    onChangeText={setNewBookTitle}
                    placeholder="e.g. Pather Panchali, Piranesi, Dune"
                    placeholderTextColor="#757069"
                    className="font-body text-body-md text-ink bg-surface border border-line rounded-md px-gutter-md py-3"
                  />
                </View>

                <View className="flex-row gap-gutter-sm">
                  <View className="flex-1 min-w-0 gap-1">
                    <Text className="font-mono-bold text-[10px] tracking-[0.8px] text-muted uppercase">
                      Author (optional)
                    </Text>
                    <TextInput
                      value={newBookAuthor}
                      onChangeText={setNewBookAuthor}
                      placeholder="Auto-fetched if blank"
                      placeholderTextColor="#757069"
                      className="font-body text-body-md text-ink bg-surface border border-line rounded-md px-gutter-md py-3"
                    />
                  </View>
                  <View className="w-24 gap-1 shrink-0">
                    <Text className="font-mono-bold text-[10px] tracking-[0.8px] text-muted uppercase">
                      Chapter
                    </Text>
                    <TextInput
                      value={newBookChapter}
                      onChangeText={setNewBookChapter}
                      keyboardType="number-pad"
                      placeholder="1"
                      placeholderTextColor="#757069"
                      className="font-body text-body-md text-ink bg-surface border border-line rounded-md px-gutter-md py-3 text-center"
                    />
                  </View>
                </View>

                {createBookError && (
                  <Text className="font-body text-body-sm text-danger">
                    {createBookError}
                  </Text>
                )}

                <Pressable
                  onPress={() => void handleCreateBook()}
                  disabled={creatingBook || !newBookTitle.trim()}
                  className={`py-3.5 rounded-md items-center ${
                    creatingBook || !newBookTitle.trim() ? 'bg-line' : 'bg-primary'
                  }`}
                >
                  {creatingBook ? (
                    <ActivityIndicator color="#FFFCF6" />
                  ) : (
                    <Text className="font-label text-label-lg text-on-primary">
                      Add Book &amp; Open →
                    </Text>
                  )}
                </Pressable>
              </ScrollView>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Active Book Switcher Modal / Dropdown */}
      <Modal
        visible={switcherOpen}
        transparent
        animationType={isDesktopWeb ? 'fade' : 'slide'}
        onRequestClose={() => setSwitcherOpen(false)}
      >
        <View
          className={`flex-1 bg-ink/40 ${
            isDesktopWeb ? 'items-center justify-center p-6' : 'justify-end'
          }`}
        >
          <Pressable
            className="absolute inset-0"
            onPress={() => setSwitcherOpen(false)}
          />
          <View
            className={`bg-background border border-line px-gutter-lg pt-gutter-lg pb-gutter-xl gap-gutter-sm w-full ${
              isDesktopWeb ? 'rounded-xl' : 'rounded-t-2xl border-t'
            }`}
            style={{ maxWidth: isDesktopWeb ? 460 : undefined, maxHeight: '70%' }}
          >
            <View className="flex-row items-center justify-between pb-1">
              <Text className="font-headline text-headline-sm text-ink">
                Switch Active Book
              </Text>
              <Pressable
                onPress={() => setSwitcherOpen(false)}
                className="w-8 h-8 rounded-full bg-surface border border-line items-center justify-center"
              >
                <X size={16} color="#172726" />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerClassName="gap-2">
              {readingBooks.map((b) => {
                const selected = heroBook?.id === b.id;
                return (
                  <EditorialPress
                    key={b.id}
                    onPress={() => {
                      setActiveBookId(b.id);
                      setSwitcherOpen(false);
                    }}
                    className={`flex-row items-center gap-3 p-3 rounded-xl border ${
                      selected
                        ? 'bg-primary-soft border-primary/40'
                        : 'bg-surface border-line'
                    }`}
                  >
                    <BookCover book={b} width={38} height={54} />
                    <View className="flex-1 min-w-0 gap-0.5">
                      <Text
                        className="font-headline text-title-md text-ink"
                        style={{ flexShrink: 1 }}
                        numberOfLines={1}
                      >
                        {b.title}
                      </Text>
                      <Text className="font-mono text-[10px] text-muted">
                        Ch. {b.currentChapter} · {b.thoughtCount} notes
                      </Text>
                    </View>
                    {selected && <Check size={17} color="#005552" strokeWidth={2.5} />}
                  </EditorialPress>
                );
              })}

              <EditorialPress
                onPress={() => {
                  setSwitcherOpen(false);
                  setCreateBookError(null);
                  setNewBookOpen(true);
                }}
                className="flex-row items-center justify-center gap-1.5 py-3 rounded-xl border border-dashed border-primary/50 bg-surface mt-1"
              >
                <Plus size={15} color="#005552" />
                <Text className="font-label text-label-md text-primary">
                  Start a New Book
                </Text>
              </EditorialPress>
            </ScrollView>
          </View>
        </View>
      </Modal>

      <RecommendationsModal
        visible={recommendationsOpen}
        onClose={closeRecommendationsModal}
        recommendations={
          recommendationsOpen ? modalRecommendations : homeRecommendations
        }
        basisSubtitle={recommendationsBasis}
        addingRecId={addingRecId}
        addedRecIds={addedRecIds}
        error={recActionError}
        onStartRecommendedBook={handleStartRecommendedBook}
      />

      <PostCompletionRecModal
        visible={Boolean(completedBookModal)}
        completedBook={completedBookModal}
        onClose={() => setCompletedBookModal(null)}
        onStartRecommendedBook={handleStartRecommendedBook}
        onDraftReview={(book) => {
          setActiveBookId(book.id);
          router.push(`/stage/${book.id}`);
        }}
      />

      <MicToSpecsOverlay
        visible={isMorphing}
        onComplete={handleMorphComplete}
      />
    </AppShell>
  );
}
