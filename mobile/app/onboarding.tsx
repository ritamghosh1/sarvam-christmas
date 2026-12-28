import { useRouter } from 'expo-router';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Globe,
  Plus,
  Sparkles,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BookCover } from '../components/BookCover';
import { LanguagePickerModal } from '../components/LanguagePicker';
import {
  AnimatedProgressBar,
  EASE_OUT_EDITORIAL,
  EditorialPress,
  FloatingAmbientOrb,
} from '../components/Motion';
import { RecommendedBookDetailModal } from '../components/RecommendedBookDetailModal';
import {
  GENRE_OPTIONS,
  RecommendedBook,
  getOnboardingRecommendations,
  recommendedToBookStub,
} from '../lib/recommendations';
import { useResponsive } from '../lib/responsive';
import { useTheiaStore } from '../lib/store';
import { defaultVoiceForLanguage, getLanguageOption } from '../lib/types';

const PRIMARY_LANG_CODES = [
  'en-IN',
  'bn-IN',
  'hi-IN',
  'ta-IN',
  'te-IN',
  'mr-IN',
  'kn-IN',
  'ml-IN',
  'gu-IN',
  'pa-IN',
];

const STEPS = [
  { id: 1, code: '01', label: 'LANGUAGE' },
  { id: 2, code: '02', label: 'GENRES' },
  { id: 3, code: '03', label: 'PICKS' },
] as const;

const isWeb = Platform.OS === 'web';

function SelectableSpringTile({
  selected,
  delay = 0,
  width,
  onPress,
  children,
}: {
  selected: boolean;
  delay?: number;
  width: string;
  onPress: () => void;
  children: React.ReactNode;
}) {
  const reduced = useReducedMotion();
  const enterOpacity = useSharedValue(reduced ? 1 : 0);
  const enterY = useSharedValue(reduced ? 0 : 14);
  const pop = useSharedValue(1);

  useEffect(() => {
    if (reduced) return;
    enterOpacity.set(
      withDelay(delay, withTiming(1, { duration: 280, easing: EASE_OUT_EDITORIAL }))
    );
    enterY.set(
      withDelay(delay, withTiming(0, { duration: 300, easing: EASE_OUT_EDITORIAL }))
    );
  }, [delay, enterOpacity, enterY, reduced]);

  const handlePress = () => {
    if (!reduced) {
      pop.set(
        withSequence(
          withTiming(0.94, { duration: 70, easing: EASE_OUT_EDITORIAL }),
          withSpring(1.03, { damping: 14, stiffness: 280 }),
          withSpring(1, { damping: 18, stiffness: 260 })
        )
      );
    }
    onPress();
  };

  const animStyle = useAnimatedStyle(() => ({
    opacity: enterOpacity.get(),
    transform: [{ translateY: enterY.get() }, { scale: pop.get() }],
  }));

  return (
    <Animated.View style={[animStyle, { width: width as `${number}%` }]}>
      <Pressable
        onPress={handlePress}
        className={`p-3.5 rounded-xl border gap-1.5 ${
          isWeb ? 'web-spotlight web-tilt-card web-card-hover web-btn' : ''
        } ${
          selected
            ? 'bg-primary border-primary'
            : 'bg-background border-line active:bg-surface-2'
        }`}
        style={
          selected
            ? {
                shadowColor: '#005552',
                shadowOpacity: 0.22,
                shadowRadius: 12,
                shadowOffset: { width: 0, height: 5 },
                elevation: 3,
              }
            : undefined
        }
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

export default function OnboardingScreen() {
  const router = useRouter();
  const { isDesktopWeb } = useResponsive();
  const reduced = useReducedMotion();
  const {
    profile,
    updateProfile,
    preferredGenres,
    setPreferredGenres,
    completeOnboarding,
    submitIntakeTurn,
    fetchOnboardingRecommendations,
    books,
  } = useTheiaStore();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedLang, setSelectedLang] = useState<string>(
    profile?.preferredLanguage || 'en-IN'
  );
  const [langModalVisible, setLangModalVisible] = useState(false);
  const [selectedGenres, setSelectedGenres] = useState<string[]>(
    preferredGenres.length > 0 ? preferredGenres : []
  );
  const [savingLang, setSavingLang] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [liveRecs, setLiveRecs] = useState<RecommendedBook[] | null>(null);
  const [recSource, setRecSource] = useState<'sarvam_ai' | 'fallback'>('sarvam_ai');
  const [loadingRecs, setLoadingRecs] = useState(false);
  const [selectedRecBook, setSelectedRecBook] = useState<RecommendedBook | null>(null);

  // Directional fly-off / fly-in step deck choreography
  const deckX = useSharedValue(0);
  const deckY = useSharedValue(0);
  const deckRot = useSharedValue(0);
  const deckScale = useSharedValue(1);
  const deckOpacity = useSharedValue(1);
  const isTransitioningRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const animateToStep = useCallback(
    (target: 1 | 2 | 3) => {
      if (target === step || isTransitioningRef.current) return;
      if (reduced) {
        setStep(target);
        return;
      }
      isTransitioningRef.current = true;
      const dir = target > step ? 1 : -1;

      // Phase 1: Fly current question card off screen with subtle tilt
      deckX.set(withTiming(-dir * 160, { duration: 200, easing: EASE_OUT_EDITORIAL }));
      deckY.set(withTiming(-14, { duration: 200, easing: EASE_OUT_EDITORIAL }));
      deckRot.set(withTiming(-dir * 2.4, { duration: 200, easing: EASE_OUT_EDITORIAL }));
      deckScale.set(withTiming(0.94, { duration: 200, easing: EASE_OUT_EDITORIAL }));
      deckOpacity.set(withTiming(0, { duration: 190, easing: EASE_OUT_EDITORIAL }));

      timerRef.current = setTimeout(() => {
        setStep(target);
        // Phase 2: Spring incoming question card in from opposite side
        deckX.set(dir * 160);
        deckY.set(18);
        deckRot.set(dir * 2.0);
        deckScale.set(0.95);
        deckOpacity.set(0);

        deckX.set(
          withSpring(0, {
            damping: 19,
            stiffness: 210,
            mass: 0.85,
            reduceMotion: ReduceMotion.System,
          })
        );
        deckY.set(
          withSpring(0, {
            damping: 19,
            stiffness: 210,
            reduceMotion: ReduceMotion.System,
          })
        );
        deckRot.set(
          withSpring(0, {
            damping: 18,
            stiffness: 200,
            reduceMotion: ReduceMotion.System,
          })
        );
        deckScale.set(
          withSpring(1, {
            damping: 18,
            stiffness: 210,
            reduceMotion: ReduceMotion.System,
          })
        );
        deckOpacity.set(
          withTiming(1, { duration: 240, easing: EASE_OUT_EDITORIAL })
        );
        isTransitioningRef.current = false;
      }, 205);
    },
    [deckOpacity, deckRot, deckScale, deckX, deckY, reduced, step]
  );

  const deckAnimStyle = useAnimatedStyle(() => ({
    opacity: deckOpacity.get(),
    transform: [
      { translateX: deckX.get() },
      { translateY: deckY.get() },
      { rotateZ: `${deckRot.get()}deg` },
      { scale: deckScale.get() },
    ],
  }));

  const primaryLangOptions = useMemo(
    () => PRIMARY_LANG_CODES.map((code) => getLanguageOption(code)),
    []
  );
  const chosenLang = getLanguageOption(selectedLang);
  const isCustomLang = !PRIMARY_LANG_CODES.includes(selectedLang);

  const existingTitles = useMemo(() => books.map((b) => b.title), [books]);
  const fallbackRecommendations = useMemo(
    () => getOnboardingRecommendations(selectedGenres, existingTitles, 6),
    [selectedGenres, existingTitles]
  );

  useEffect(() => {
    if (step !== 3) return;
    let cancelled = false;
    setLoadingRecs(true);
    void fetchOnboardingRecommendations(selectedGenres, 6)
      .then((res) => {
        if (!cancelled) {
          setLiveRecs(res.items);
          setRecSource(res.source);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRecs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [step, selectedGenres, fetchOnboardingRecommendations]);

  const recommendations = liveRecs ?? (loadingRecs ? [] : fallbackRecommendations);

  const toggleGenre = (id: string) => {
    setSelectedGenres((prev) =>
      prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id]
    );
  };

  const handleContinueFromLanguage = async () => {
    setSavingLang(true);
    setActionError(null);
    try {
      await updateProfile({
        preferred_language: selectedLang,
        preferred_voice: defaultVoiceForLanguage(selectedLang),
      });
    } catch {
      // Never block onboarding if backend profile sync is transiently unavailable
    } finally {
      setSavingLang(false);
      animateToStep(2);
    }
  };

  const handleContinueFromGenres = () => {
    if (selectedGenres.length === 0) return;
    setPreferredGenres(selectedGenres);
    setActionError(null);
    animateToStep(3);
  };

  const handleAddBook = async (rec: RecommendedBook) => {
    if (addingId || addedIds[rec.id]) return;
    setAddingId(rec.id);
    setActionError(null);
    try {
      await submitIntakeTurn({
        text: `Start a new book: "${rec.title}" by ${rec.author}, starting at chapter 1.`,
        languageCode: 'en-IN',
        speakReply: false,
      });
      setAddedIds((prev) => ({ ...prev, [rec.id]: true }));
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : `Could not add ${rec.title}`
      );
    } finally {
      setAddingId(null);
    }
  };

  const handleFinish = () => {
    setPreferredGenres(selectedGenres);
    completeOnboarding();
    router.replace('/');
  };

  const content = (
    <View className="gap-6">
      {/* Top Progress Header (No Skip Option — Mandatory Setup) */}
      <View className="gap-4">
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-2.5">
            <Image
              source={require('../assets/logo-mark.png')}
              style={{ width: 38, height: 38, borderRadius: 19 }}
              accessibilityLabel="Theia logo"
            />
            <Text className="font-headline text-headline-sm text-ink">
              Theia
            </Text>
          </View>

          <View className="px-3.5 py-1.5 rounded-full bg-surface-2 border border-line">
            <Text className="font-mono-bold text-[10px] tracking-[1px] text-primary uppercase">
              Step 0{step} / 03
            </Text>
          </View>
        </View>

        {/* Step Indicator Pills */}
        <View className="flex-row items-center gap-2">
          {STEPS.map((s) => {
            const active = s.id === step;
            const done = s.id < step;
            return (
              <View
                key={s.id}
                className={`flex-1 min-w-0 flex-row items-center justify-center gap-1 px-1.5 py-2 rounded-full border ${
                  active
                    ? 'bg-primary border-primary'
                    : done
                    ? 'bg-primary-soft border-primary/25'
                    : 'bg-surface-2 border-line'
                }`}
              >
                {done ? (
                  <Check size={12} color="#004340" strokeWidth={2.6} />
                ) : (
                  <Text
                    numberOfLines={1}
                    className={`font-mono-bold text-[10px] ${
                      active ? 'text-secondary' : 'text-muted'
                    }`}
                  >
                    {s.code}
                  </Text>
                )}
                <Text
                  numberOfLines={1}
                  style={{ flexShrink: 1 }}
                  className={`font-mono-bold text-[10px] tracking-[0.4px] ${
                    active
                      ? 'text-on-primary'
                      : done
                      ? 'text-on-primary-soft'
                      : 'text-muted'
                  }`}
                >
                  {s.label}
                </Text>
              </View>
            );
          })}
        </View>

        <AnimatedProgressBar
          progress={step / 3}
          trackColor="#DFD9D0"
          fillColor="#005552"
          height={6}
        />
      </View>

      {/* Directional Fly-Off / Fly-In Step Deck */}
      <Animated.View style={deckAnimStyle}>
        {/* Step 1: Preferred AI Response Language */}
        {step === 1 && (
          <View key="onboard-step-1" className="gap-5">
            <View className="gap-1.5">
              <Text className="font-headline text-display-lg-mobile text-ink leading-[34px]">
                Which language should Theia speak with you?
              </Text>
              <Text className="font-body text-body-md text-ink-2">
                You can mix English naturally anytime—and change your language later in Profile.
              </Text>
            </View>

            <View className="flex-row flex-wrap gap-2.5">
              {primaryLangOptions.map((opt, idx) => {
                const selected = selectedLang === opt.code;
                return (
                  <SelectableSpringTile
                    key={opt.code}
                    selected={selected}
                    delay={idx * 26}
                    width={isDesktopWeb ? '18.2%' : '48%'}
                    onPress={() => setSelectedLang(opt.code)}
                  >
                    <View className="flex-row items-center justify-between">
                      <Text
                        className={`font-headline text-headline-sm ${
                          selected ? 'text-on-primary' : 'text-ink'
                        }`}
                        numberOfLines={1}
                      >
                        {opt.native}
                      </Text>
                      {selected && (
                        <View className="w-4 h-4 rounded-full bg-secondary items-center justify-center">
                          <Check size={10} color="#172726" strokeWidth={3} />
                        </View>
                      )}
                    </View>
                    <Text
                      className={`font-label text-label-sm ${
                        selected ? 'text-primary-soft' : 'text-ink-2'
                      }`}
                      numberOfLines={1}
                    >
                      {opt.short === 'EN' ? 'English' : opt.label}
                    </Text>
                  </SelectableSpringTile>
                );
              })}
            </View>

            <EditorialPress
              onPress={() => setLangModalVisible(true)}
              className={`flex-row items-center justify-between px-4 py-3.5 rounded-xl border ${
                isCustomLang
                  ? 'bg-primary-soft border-primary/40'
                  : 'bg-surface-2 border-line'
              }`}
            >
              <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
                <Globe size={17} color="#005552" strokeWidth={2} />
                <View className="flex-1 min-w-0">
                  <Text className="font-label text-label-md text-ink">
                    {isCustomLang
                      ? `${chosenLang.label} (${chosenLang.native})`
                      : 'Browse all 22+ Indian languages'}
                  </Text>
                  <Text className="font-body text-body-sm text-ink-2">
                    {isCustomLang
                      ? 'Selected · tap to change'
                      : 'Assamese, Urdu, Nepali, Odia, Konkani, Maithili & more'}
                  </Text>
                </View>
              </View>
              <ArrowRight size={16} color="#005552" />
            </EditorialPress>

            <View className="flex-row justify-end pt-3 border-t border-line">
              <EditorialPress
                onPress={() => void handleContinueFromLanguage()}
                disabled={savingLang}
                style={{ minHeight: 50, borderRadius: 12 }}
                className={`flex-row items-center gap-2 px-7 bg-primary ${
                  isWeb ? 'web-magnetic web-cta-shimmer' : ''
                }`}
              >
                {savingLang ? (
                  <ActivityIndicator color="#FFFCF6" size="small" />
                ) : (
                  <>
                    <Text className="font-label text-label-lg text-on-primary">
                      Continue
                    </Text>
                    <View className={isWeb ? 'web-cta-arrow' : undefined}>
                      <ArrowRight size={16} color="#FFFCF6" strokeWidth={2.2} />
                    </View>
                  </>
                )}
              </EditorialPress>
            </View>
          </View>
        )}

        {/* Step 2: Favorite Reading Genres (Required: >= 1) */}
        {step === 2 && (
          <View key="onboard-step-2" className="gap-5">
            <View className="flex-row items-start justify-between gap-3">
              <View className="gap-1.5 flex-1 min-w-0">
                <Text className="font-headline text-display-lg-mobile text-ink leading-[34px]">
                  Pick genres you gravitate toward
                </Text>
                <Text className="font-body text-body-md text-ink-2">
                  Choose at least one favorite so we can curate your opening shelf.
                </Text>
              </View>
              <View className="px-3 py-1 rounded-full bg-surface-2 border border-line shrink-0">
                <Text className="font-mono-bold text-[10px] text-ink uppercase">
                  {selectedGenres.length} selected
                </Text>
              </View>
            </View>

            <View className="flex-row flex-wrap gap-2.5">
              {GENRE_OPTIONS.map((genre, idx) => {
                const selected = selectedGenres.includes(genre.id);
                return (
                  <SelectableSpringTile
                    key={genre.id}
                    selected={selected}
                    delay={idx * 24}
                    width={isDesktopWeb ? '31.8%' : '48%'}
                    onPress={() => toggleGenre(genre.id)}
                  >
                    <View className="flex-row items-center justify-between gap-1.5">
                      <Text
                        className={`font-headline text-title-md flex-1 ${
                          selected ? 'text-on-primary' : 'text-ink'
                        }`}
                        numberOfLines={1}
                      >
                        {genre.label}
                      </Text>
                      {selected && (
                        <View className="w-4 h-4 rounded-full bg-secondary items-center justify-center">
                          <Check size={10} color="#172726" strokeWidth={3} />
                        </View>
                      )}
                    </View>
                    <Text
                      className={`font-body text-body-sm ${
                        selected ? 'text-primary-soft' : 'text-ink-2'
                      }`}
                      numberOfLines={1}
                    >
                      {genre.tagline}
                    </Text>
                  </SelectableSpringTile>
                );
              })}
            </View>

            <View className="flex-row flex-wrap items-center justify-between pt-3 border-t border-line gap-2">
              <EditorialPress
                onPress={() => animateToStep(1)}
                className="flex-row items-center gap-1.5 px-4 py-3 rounded-xl bg-surface-2 border border-line"
              >
                <ArrowLeft size={15} color="#172726" />
                <Text className="font-label text-label-md text-ink">Back</Text>
              </EditorialPress>

              <EditorialPress
                onPress={handleContinueFromGenres}
                disabled={selectedGenres.length === 0}
                style={{ minHeight: 50, borderRadius: 12 }}
                className={`flex-row items-center gap-2 ${
                  isDesktopWeb ? 'px-7' : 'px-5'
                } ${
                  selectedGenres.length > 0
                    ? `bg-primary ${isWeb ? 'web-magnetic web-cta-shimmer' : ''}`
                    : 'bg-line'
                }`}
              >
                <Text
                  className={`font-label text-label-lg ${
                    selectedGenres.length > 0 ? 'text-on-primary' : 'text-muted'
                  }`}
                >
                  {selectedGenres.length > 0
                    ? 'See Recommendations'
                    : 'Pick at least 1 genre'}
                </Text>
                <ArrowRight
                  size={16}
                  color={selectedGenres.length > 0 ? '#FFFCF6' : '#757069'}
                  strokeWidth={2.2}
                />
              </EditorialPress>
            </View>
          </View>
        )}

        {/* Step 3: Case 1 Book Recommendations UI */}
        {step === 3 && (
          <View key="onboard-step-3" className="gap-5">
            <View className="gap-2">
              <View className="flex-row items-center gap-2 flex-wrap">
                <View className="flex-row items-center gap-1 px-2.5 py-1 rounded-full bg-primary-soft border border-primary/25">
                  <Sparkles size={11} color="#005552" />
                  <Text className="font-mono-bold text-[10px] tracking-[0.5px] text-on-primary-soft uppercase">
                    {loadingRecs
                      ? 'Curating with Sarvam AI...'
                      : recSource === 'sarvam_ai'
                      ? 'Sarvam AI Recommendations'
                      : 'Genre Recommendations'}
                  </Text>
                </View>
              </View>
              <Text className="font-headline text-display-lg-mobile text-ink leading-[34px]">
                Picked for your shelf
              </Text>
              <Text className="font-body text-body-md text-ink-2">
                Start any book below now, or head straight to your reading desk and add your own.
              </Text>
            </View>

            {actionError && (
              <View className="bg-terracotta-soft border border-terracotta/30 rounded-xl px-3.5 py-2.5">
                <Text className="font-body text-body-sm text-on-terracotta-soft">
                  {actionError}
                </Text>
              </View>
            )}

            {loadingRecs && liveRecs === null ? (
              <View className="bg-background border border-line rounded-xl py-12 px-6 items-center justify-center gap-3">
                <ActivityIndicator size="small" color="#005552" />
                <Text className="font-headline text-title-md text-ink">
                  Finding your recommendations...
                </Text>
                <Text className="font-body text-body-sm text-muted text-center">
                  Curating books from your chosen genres and language with Sarvam AI.
                </Text>
              </View>
            ) : (
              <View className="flex-row flex-wrap gap-3">
                {recommendations.map((rec) => {
                  const isAdded = Boolean(addedIds[rec.id]);
                  const isAdding = addingId === rec.id;
                  return (
                    <Pressable
                      key={rec.id}
                      onPress={() => setSelectedRecBook(rec)}
                      style={{ width: isDesktopWeb ? '48.8%' : '100%' }}
                      className={`bg-background border border-line rounded-xl p-3.5 flex-row gap-3.5 items-start active:bg-surface-2 ${
                        isWeb ? 'web-spotlight web-tilt-card web-card-hover' : ''
                      }`}
                    >
                      <BookCover
                        book={recommendedToBookStub(rec)}
                        width={54}
                        height={76}
                      />
                      <View className="flex-1 min-w-0 gap-1.5">
                        <View className="flex-row items-center justify-between gap-2">
                          <View className="px-2 py-0.5 rounded-full bg-primary-soft">
                            <Text className="font-mono-bold text-[9px] text-on-primary-soft uppercase">
                              {rec.matchTag}
                            </Text>
                          </View>
                        </View>
                        <Text
                          className="font-headline text-title-md text-ink leading-[21px]"
                          numberOfLines={2}
                        >
                          {rec.title}
                        </Text>
                        <Text
                          className="font-body text-body-sm text-ink-2"
                          numberOfLines={1}
                        >
                          {rec.author}
                        </Text>
                        <Text
                          className="font-body text-[12px] leading-[17px] text-muted"
                          numberOfLines={2}
                        >
                          {rec.reason}
                        </Text>
                        <View className="pt-1 flex-row items-center justify-between gap-2">
                          <Pressable
                            onPress={(e) => {
                              e.stopPropagation();
                              void handleAddBook(rec);
                            }}
                            disabled={isAdded || isAdding}
                            className={`flex-row items-center gap-1.5 px-3 py-1.5 rounded-md border ${
                              isAdded
                                ? 'bg-success-soft border-success/30'
                                : 'bg-surface border-line active:bg-primary-soft'
                            }`}
                          >
                            {isAdding ? (
                              <ActivityIndicator size="small" color="#005552" />
                            ) : isAdded ? (
                              <>
                                <Check size={12} color="#1B5E37" strokeWidth={2.6} />
                                <Text className="font-label text-label-sm text-on-success-soft">
                                  Added
                                </Text>
                              </>
                            ) : (
                              <>
                                <Plus size={12} color="#005552" strokeWidth={2.4} />
                                <Text className="font-label text-label-sm text-primary">
                                  Start Reading
                                </Text>
                              </>
                            )}
                          </Pressable>
                          <Text className="font-mono text-[10px] text-primary">
                            Details →
                          </Text>
                        </View>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            )}

            <View className="flex-row flex-wrap items-center justify-between pt-3 border-t border-line gap-3">
              <EditorialPress
                onPress={() => animateToStep(2)}
                className="flex-row items-center gap-1.5 px-4 py-3 rounded-xl bg-surface-2 border border-line"
              >
                <ArrowLeft size={15} color="#172726" />
                <Text className="font-label text-label-md text-ink">Genres</Text>
              </EditorialPress>

              <EditorialPress
                onPress={handleFinish}
                style={{ minHeight: 50, borderRadius: 12 }}
                className={`flex-row items-center gap-2 bg-inverse ${
                  isDesktopWeb ? 'px-7' : 'px-5'
                } ${isWeb ? 'web-magnetic web-cta-shimmer' : ''}`}
              >
                <Text className="font-label text-label-lg text-on-inverse">
                  Enter My Reading Desk
                </Text>
                <View className={isWeb ? 'web-cta-arrow' : undefined}>
                  <ArrowRight size={16} color="#FFFCF6" strokeWidth={2.2} />
                </View>
              </EditorialPress>
            </View>
          </View>
        )}
      </Animated.View>
    </View>
  );

  return (
    <SafeAreaView
      className="flex-1 bg-background"
      edges={['top', 'bottom']}
      style={{ position: 'relative', overflow: 'hidden' }}
    >
      <FloatingAmbientOrb color="#DEAD55" size={280} top={-90} right={-90} opacity={0.18} duration={6000} />
      <FloatingAmbientOrb color="#B84E1E" size={260} bottom={-100} left={-90} opacity={0.12} duration={6800} />

      <ScrollView
        className="flex-1"
        contentContainerClassName={
          isDesktopWeb
            ? 'flex-grow justify-center items-center px-8 py-10'
            : 'flex-grow px-gutter-lg py-gutter-lg'
        }
        showsVerticalScrollIndicator={false}
      >
        {isDesktopWeb ? (
          <View
            className="w-full bg-surface rounded-2xl p-9 web-auth-card-glow overflow-hidden"
            style={{
              maxWidth: 840,
              position: 'relative',
              shadowColor: '#004340',
              shadowOpacity: 0.08,
              shadowRadius: 24,
              shadowOffset: { width: 0, height: 8 },
            }}
          >
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: 2.5,
                backgroundColor: '#DEAD55',
                opacity: 0.85,
              }}
            />
            {content}
          </View>
        ) : (
          content
        )}
      </ScrollView>

      <LanguagePickerModal
        visible={langModalVisible}
        selectedCode={selectedLang}
        onSelect={(opt) => setSelectedLang(opt.code)}
        onClose={() => setLangModalVisible(false)}
        title="All Sarvam Languages"
        subtitle="Pick the language Theia listens for and responds in."
      />
      <RecommendedBookDetailModal
        book={selectedRecBook}
        visible={Boolean(selectedRecBook)}
        isAdding={selectedRecBook ? addingId === selectedRecBook.id : false}
        isAdded={selectedRecBook ? Boolean(addedIds[selectedRecBook.id]) : false}
        onClose={() => setSelectedRecBook(null)}
        onStartReading={handleAddBook}
      />
    </SafeAreaView>
  );
}
