import { useRouter } from 'expo-router';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Globe,
  Plus,
  Sparkles,
} from 'lucide-react-native';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BookCover } from '../components/BookCover';
import { LanguagePickerModal } from '../components/LanguagePicker';
import {
  AnimatedProgressBar,
  StaggeredEntrance,
} from '../components/Motion';
import { RecommendedBookDetailModal } from '../components/RecommendedBookDetailModal';
import {
  GENRE_OPTIONS,
  RecommendedBook,
  getOnboardingRecommendations,
  recommendedToBookStub,
} from '../lib/recommendations';
import { useResponsive } from '../lib/responsive';
import { useMarginStore } from '../lib/store';
import {
  defaultVoiceForLanguage,
  getLanguageOption,
} from '../lib/types';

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

export default function OnboardingScreen() {
  const router = useRouter();
  const { isDesktopWeb } = useResponsive();
  const {
    profile,
    updateProfile,
    preferredGenres,
    setPreferredGenres,
    completeOnboarding,
    submitIntakeTurn,
    fetchOnboardingRecommendations,
    books,
  } = useMarginStore();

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

  const handleSkip = () => {
    completeOnboarding();
    router.replace('/');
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
      setStep(2);
    }
  };

  const handleContinueFromGenres = () => {
    setPreferredGenres(selectedGenres);
    setActionError(null);
    setStep(3);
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
      {/* Top Progress Header */}
      <View className="gap-4">
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-2.5">
            <View className="w-9 h-9 rounded-full border border-ink bg-background items-center justify-center">
              <Text className="font-title-italic text-title-md text-ink">
                T
              </Text>
            </View>
            <Text className="font-headline text-headline-sm text-ink">
              Theia
            </Text>
          </View>

          <Pressable
            onPress={handleSkip}
            className="px-3 py-1.5 rounded-full bg-surface-2 border border-line active:opacity-80"
          >
            <Text className="font-label text-label-sm text-ink-2">
              Skip for now
            </Text>
          </Pressable>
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
                  <Check size={12} color="#122B28" strokeWidth={2.6} />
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
          trackColor="#EAE1D1"
          fillColor="#183834"
          height={5}
        />
      </View>

      {/* Step 1: Preferred AI Response Language */}
      {step === 1 && (
        <StaggeredEntrance key="onboard-step-1" offsetY={12} className="gap-5">
          <View className="gap-1.5">
            <Text className="font-headline text-display-lg-mobile text-ink leading-[34px]">
              Which language should Theia speak with you?
            </Text>
            <Text className="font-body text-body-md text-ink-2">
              You can mix English naturally anytime—and change your language later in Profile.
            </Text>
          </View>

          <View className="flex-row flex-wrap gap-2.5">
            {primaryLangOptions.map((opt) => {
              const selected = selectedLang === opt.code;
              return (
                <Pressable
                  key={opt.code}
                  onPress={() => setSelectedLang(opt.code)}
                  style={{ width: isDesktopWeb ? '18.2%' : '48%' }}
                  className={`web-spotlight web-tilt-card web-card-hover web-btn p-3.5 rounded-lg border gap-1.5 ${
                    selected
                      ? 'bg-primary border-primary'
                      : 'bg-background border-line active:bg-surface-2'
                  }`}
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
                        <Check size={10} color="#1A2422" strokeWidth={3} />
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
                </Pressable>
              );
            })}
          </View>

          <Pressable
            onPress={() => setLangModalVisible(true)}
            className={`flex-row items-center justify-between px-4 py-3.5 rounded-lg border ${
              isCustomLang
                ? 'bg-primary-soft border-primary/40'
                : 'bg-surface-2 border-line active:opacity-80'
            }`}
          >
            <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
              <Globe size={17} color="#183834" strokeWidth={2} />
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
            <ArrowRight size={16} color="#183834" />
          </Pressable>

          <View className="flex-row justify-end pt-2 border-t border-line">
            <Pressable
              onPress={() => void handleContinueFromLanguage()}
              disabled={savingLang}
              className="web-btn web-magnetic web-cta-shimmer flex-row items-center gap-2 px-6 py-3.5 rounded-md bg-primary active:opacity-90"
            >
              {savingLang ? (
                <ActivityIndicator color="#FFFDF8" size="small" />
              ) : (
                <>
                  <Text className="font-label text-label-lg text-on-primary">
                    Continue
                  </Text>
                  <ArrowRight size={16} color="#FFFDF8" strokeWidth={2.2} />
                </>
              )}
            </Pressable>
          </View>
        </StaggeredEntrance>
      )}

      {/* Step 2: Favorite Reading Genres */}
      {step === 2 && (
        <StaggeredEntrance key="onboard-step-2" offsetY={12} className="gap-5">
          <View className="flex-row items-start justify-between gap-3">
            <View className="gap-1.5 flex-1 min-w-0">
              <Text className="font-headline text-display-lg-mobile text-ink leading-[34px]">
                Pick genres you gravitate toward
              </Text>
              <Text className="font-body text-body-md text-ink-2">
                Choose a few favorites so we can curate your opening shelf.
              </Text>
            </View>
            <View className="px-3 py-1 rounded-full bg-surface-2 border border-line shrink-0">
              <Text className="font-mono-bold text-[10px] text-ink uppercase">
                {selectedGenres.length} selected
              </Text>
            </View>
          </View>

          <View className="flex-row flex-wrap gap-2.5">
            {GENRE_OPTIONS.map((genre) => {
              const selected = selectedGenres.includes(genre.id);
              return (
                <Pressable
                  key={genre.id}
                  onPress={() => toggleGenre(genre.id)}
                  style={{ width: isDesktopWeb ? '31.8%' : '48%' }}
                  className={`web-spotlight web-tilt-card web-card-hover web-btn p-3.5 rounded-lg border gap-1 ${
                    selected
                      ? 'bg-primary border-primary'
                      : 'bg-background border-line active:bg-surface-2'
                  }`}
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
                        <Check size={10} color="#1A2422" strokeWidth={3} />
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
                </Pressable>
              );
            })}
          </View>

          <View className="flex-row flex-wrap items-center justify-between pt-2 border-t border-line gap-2">
            <Pressable
              onPress={() => setStep(1)}
              className="flex-row items-center gap-1.5 px-4 py-3 rounded-md bg-surface-2 border border-line"
            >
              <ArrowLeft size={15} color="#1A2422" />
              <Text className="font-label text-label-md text-ink">Back</Text>
            </Pressable>

            <Pressable
              onPress={handleContinueFromGenres}
              className={`web-btn web-magnetic web-cta-shimmer flex-row items-center gap-2 py-3.5 rounded-md bg-primary active:opacity-90 ${
                isDesktopWeb ? 'px-6' : 'px-4'
              }`}
            >
              <Text className="font-label text-label-lg text-on-primary">
                See Recommendations
              </Text>
              <ArrowRight size={16} color="#FFFDF8" strokeWidth={2.2} />
            </Pressable>
          </View>
        </StaggeredEntrance>
      )}

      {/* Step 3: Case 1 Book Recommendations UI */}
      {step === 3 && (
        <StaggeredEntrance key="onboard-step-3" offsetY={12} className="gap-5">
          <View className="gap-2">
            <View className="flex-row items-center gap-2 flex-wrap">
              <View className="flex-row items-center gap-1 px-2.5 py-1 rounded-full bg-primary-soft border border-primary/25">
                <Sparkles size={11} color="#183834" />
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
            <View className="bg-terracotta-soft border border-terracotta/30 rounded-md px-3.5 py-2.5">
              <Text className="font-body text-body-sm text-on-terracotta-soft">
                {actionError}
              </Text>
            </View>
          )}

          {loadingRecs && liveRecs === null ? (
            <View className="bg-background border border-line rounded-xl py-12 px-6 items-center justify-center gap-3">
              <ActivityIndicator size="small" color="#183834" />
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
                  className="bg-background border border-line rounded-lg p-3.5 flex-row gap-3.5 items-start active:bg-surface-2 web-card-hover"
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
                          <ActivityIndicator size="small" color="#183834" />
                        ) : isAdded ? (
                          <>
                            <Check size={12} color="#1B5E37" strokeWidth={2.6} />
                            <Text className="font-label text-label-sm text-on-success-soft">
                              Added
                            </Text>
                          </>
                        ) : (
                          <>
                            <Plus size={12} color="#183834" strokeWidth={2.4} />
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

          <View className="flex-row flex-wrap items-center justify-between pt-2 border-t border-line gap-3">
            <Pressable
              onPress={() => setStep(2)}
              className="flex-row items-center gap-1.5 px-4 py-3 rounded-md bg-surface-2 border border-line"
            >
              <ArrowLeft size={15} color="#1A2422" />
              <Text className="font-label text-label-md text-ink">Genres</Text>
            </Pressable>

            <Pressable
              onPress={handleFinish}
              className={`web-btn web-magnetic web-cta-shimmer flex-row items-center gap-2 py-3.5 rounded-md bg-inverse active:opacity-90 ${
                isDesktopWeb ? 'px-6' : 'px-4'
              }`}
            >
              <Text className="font-label text-label-lg text-on-inverse">
                Enter My Reading Desk
              </Text>
              <ArrowRight size={16} color="#FFFDF8" strokeWidth={2.2} />
            </Pressable>
          </View>
        </StaggeredEntrance>
      )}
    </View>
  );

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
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
            className="w-full bg-surface border border-line rounded-xl p-8"
            style={{
              maxWidth: 820,
              shadowColor: '#1A2422',
              shadowOpacity: 0.06,
              shadowRadius: 20,
              shadowOffset: { width: 0, height: 6 },
            }}
          >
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
