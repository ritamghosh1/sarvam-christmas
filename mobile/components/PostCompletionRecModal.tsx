import {
  ArrowRight,
  Check,
  Plus,
  Sparkles,
  Star,
  X,
} from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import {
  RecommendedBook,
  getPostCompletionRecommendations,
  recommendedToBookStub,
} from '../lib/recommendations';
import { useResponsive } from '../lib/responsive';
import { useMarginStore } from '../lib/store';
import { Book } from '../lib/types';
import { BookCover } from './BookCover';

interface PostCompletionRecModalProps {
  visible: boolean;
  completedBook: Book | null;
  onClose: () => void;
  onStartRecommendedBook: (rec: RecommendedBook) => Promise<void>;
  onDraftReview: (book: Book) => void;
}

/**
 * Case 2 Book Recommendations UI:
 * Triggered right when the user marks a book as Finished (without signing out).
 */
export function PostCompletionRecModal({
  visible,
  completedBook,
  onClose,
  onStartRecommendedBook,
  onDraftReview,
}: PostCompletionRecModalProps) {
  const { isDesktopWeb } = useResponsive();
  const { preferredGenres, books, updateBook } = useMarginStore();

  const [addingId, setAddingId] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({});
  const [ratingBusy, setRatingBusy] = useState(false);

  const recommendations = useMemo(() => {
    if (!completedBook) return [];
    const existingTitles = books.map((b) => b.title);
    return getPostCompletionRecommendations(
      completedBook,
      preferredGenres,
      existingTitles,
      4
    );
  }, [completedBook, preferredGenres, books]);

  if (!completedBook) return null;

  const currentRating = Math.round(completedBook.rating ?? 0);

  const handleRate = async (stars: number) => {
    if (ratingBusy) return;
    setRatingBusy(true);
    try {
      await updateBook(completedBook.id, { rating: stars });
    } catch {
      // Keep modal open even if rating sync fails
    } finally {
      setRatingBusy(false);
    }
  };

  const handleStart = async (rec: RecommendedBook) => {
    if (addingId || addedIds[rec.id]) return;
    setAddingId(rec.id);
    try {
      await onStartRecommendedBook(rec);
      setAddedIds((prev) => ({ ...prev, [rec.id]: true }));
    } finally {
      setAddingId(null);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={isDesktopWeb ? 'fade' : 'slide'}
      onRequestClose={onClose}
    >
      <View
        className={`flex-1 bg-ink/45 ${
          isDesktopWeb ? 'items-center justify-center p-6' : 'justify-end'
        }`}
      >
        <Pressable className="absolute inset-0" onPress={onClose} />

        <View
          className={`bg-background border border-line overflow-hidden ${
            isDesktopWeb ? 'rounded-xl w-full' : 'rounded-t-2xl w-full'
          }`}
          style={{
            maxWidth: isDesktopWeb ? 680 : undefined,
            maxHeight: '90%',
            shadowColor: '#172726',
            shadowOpacity: 0.16,
            shadowRadius: 24,
            shadowOffset: { width: 0, height: 10 },
          }}
        >
          <ScrollView
            contentContainerClassName={isDesktopWeb ? 'p-7 gap-6' : 'p-5 gap-5'}
            showsVerticalScrollIndicator={false}
          >
            {/* Header */}
            <View className="flex-row items-start justify-between gap-3">
              <View className="flex-row items-center gap-1.5 px-2.5 py-1 rounded-full bg-secondary/25 border border-secondary/50">
                <Sparkles size={12} color="#172726" />
                <Text className="font-mono-bold text-[10px] tracking-[0.7px] text-ink uppercase">
                  Book Completed
                </Text>
              </View>
              <Pressable
                onPress={onClose}
                accessibilityLabel="Close completion modal"
                className="w-8 h-8 rounded-full bg-surface border border-line items-center justify-center"
              >
                <X size={16} color="#172726" />
              </Pressable>
            </View>

            {/* Completed Book Summary + Rating */}
            <View className="bg-surface border border-line rounded-xl p-4 flex-row gap-4 items-center">
              <BookCover book={completedBook} width={62} height={88} />
              <View className="flex-1 min-w-0 gap-2">
                <View className="gap-0.5">
                  <Text
                    className="font-headline text-headline-sm text-ink leading-[24px]"
                    numberOfLines={2}
                  >
                    {completedBook.title}
                  </Text>
                  <Text
                    className="font-body text-body-sm text-ink-2"
                    numberOfLines={1}
                  >
                    {completedBook.author || 'Finished reading'}
                  </Text>
                </View>

                <View className="flex-row items-center gap-1.5 flex-wrap">
                  {[1, 2, 3, 4, 5].map((star) => {
                    const filled = star <= currentRating;
                    return (
                      <Pressable
                        key={star}
                        onPress={() => void handleRate(star)}
                        accessibilityLabel={`Rate ${star} stars`}
                        hitSlop={4}
                      >
                        <Star
                          size={20}
                          color={filled ? '#DEAD55' : '#DFD9D0'}
                          fill={filled ? '#DEAD55' : 'transparent'}
                          strokeWidth={1.8}
                        />
                      </Pressable>
                    );
                  })}
                  <Text className="font-mono text-[10px] text-muted pl-1">
                    {currentRating > 0 ? `${currentRating}.0 / 5` : 'Tap to rate'}
                  </Text>
                </View>
              </View>
            </View>

            {/* Quick Action Row */}
            <View className="flex-row gap-2.5">
              <Pressable
                onPress={() => {
                  onClose();
                  onDraftReview(completedBook);
                }}
                className="flex-1 min-w-0 flex-row items-center justify-center gap-2 py-3 px-3 rounded-md bg-primary active:opacity-90"
              >
                <Text
                  className="font-label text-label-md text-on-primary"
                  numberOfLines={1}
                >
                  Stage &amp; Draft Review
                </Text>
                <ArrowRight size={15} color="#FFFCF6" strokeWidth={2.2} />
              </Pressable>
              <Pressable
                onPress={onClose}
                className="px-5 py-3 rounded-md bg-surface-2 border border-line items-center justify-center shrink-0"
              >
                <Text className="font-label text-label-md text-ink">Done</Text>
              </Pressable>
            </View>

            {/* Case 2 Recommendations */}
            <View className="gap-3 pt-2 border-t border-line">
              <View className="gap-1">
                <View className="flex-row items-center justify-between gap-2 flex-wrap">
                  <Text className="font-headline text-headline-sm text-ink flex-1 min-w-0">
                    What to Read Next
                  </Text>
                  <View className="px-2 py-0.5 rounded-full bg-terracotta-soft border border-terracotta/25 shrink-0">
                    <Text className="font-mono-bold text-[9px] text-on-terracotta-soft uppercase">
                      Recommendation Engine · Preview UI
                    </Text>
                  </View>
                </View>
                <Text className="font-body text-body-sm text-ink-2">
                  Because you finished {completedBook.shortTitle ?? completedBook.title} and based on your taste.
                </Text>
              </View>

              <View className="flex-row flex-wrap gap-2.5">
                {recommendations.map((rec) => {
                  const isAdded = Boolean(addedIds[rec.id]);
                  const isAdding = addingId === rec.id;
                  return (
                    <View
                      key={rec.id}
                      style={{ width: isDesktopWeb ? '48.8%' : '100%' }}
                      className="bg-surface border border-line rounded-lg p-3 flex-row gap-3 items-start"
                    >
                      <BookCover
                        book={recommendedToBookStub(rec)}
                        width={46}
                        height={66}
                      />
                      <View className="flex-1 min-w-0 gap-1">
                        <Text
                          className="font-headline text-title-md text-ink leading-[20px]"
                          numberOfLines={1}
                        >
                          {rec.title}
                        </Text>
                        <Text
                          className="font-body text-[12px] text-ink-2"
                          numberOfLines={1}
                        >
                          {rec.author}
                        </Text>
                        <Text
                          className="font-body text-[11px] leading-[15px] text-muted"
                          numberOfLines={2}
                        >
                          {rec.reason}
                        </Text>
                        <View className="pt-1">
                          <Pressable
                            onPress={() => void handleStart(rec)}
                            disabled={isAdded || isAdding}
                            className={`self-start flex-row items-center gap-1 px-2.5 py-1 rounded-md border ${
                              isAdded
                                ? 'bg-success-soft border-success/30'
                                : 'bg-background border-line active:bg-primary-soft'
                            }`}
                          >
                            {isAdding ? (
                              <ActivityIndicator size="small" color="#005552" />
                            ) : isAdded ? (
                              <>
                                <Check size={11} color="#1B5E37" strokeWidth={2.6} />
                                <Text className="font-label text-[11px] text-on-success-soft">
                                  Added
                                </Text>
                              </>
                            ) : (
                              <>
                                <Plus size={11} color="#005552" strokeWidth={2.4} />
                                <Text className="font-label text-[11px] text-primary">
                                  Start Reading
                                </Text>
                              </>
                            )}
                          </Pressable>
                        </View>
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
