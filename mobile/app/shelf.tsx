import { useRouter } from 'expo-router';
import {
  Check,
  CheckCircle2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { AppShell } from '../components/AppShell';
import { MonoBadge } from '../components/Badges';
import { BookCover } from '../components/BookCover';
import { ConfirmDeleteModal } from '../components/ConfirmDeleteModal';
import { StaggeredEntrance } from '../components/Motion';
import { PostCompletionRecModal } from '../components/PostCompletionRecModal';
import { RecommendedBookDetailModal } from '../components/RecommendedBookDetailModal';
import {
  RecommendedBook,
  getPostCompletionRecommendations,
  recommendedToBookStub,
} from '../lib/recommendations';
import { useResponsive } from '../lib/responsive';
import { useTheiaStore } from '../lib/store';
import { Book } from '../lib/types';

type ShelfTab = 'shelf' | 'memory';

export default function ShelfScreen() {
  const router = useRouter();
  const { isDesktopWeb, width } = useResponsive();
  const colWidth = Math.max(92, Math.floor((Math.min(width, 600) - 32 - 24) / 3));
  const {
    books,
    traits,
    removeTrait,
    setActiveBookId,
    updateBook,
    deleteBook,
    submitIntakeTurn,
    fetchNextRecommendations,
    preferredGenres,
  } = useTheiaStore();

  const [tab, setTab] = useState<ShelfTab>('shelf');
  const [finishingId, setFinishingId] = useState<string | null>(null);
  const [bookPendingDelete, setBookPendingDelete] = useState<Book | null>(null);
  const [deletingBook, setDeletingBook] = useState(false);

  const handleConfirmDeleteBook = async () => {
    if (!bookPendingDelete || deletingBook) return;
    setDeletingBook(true);
    try {
      await deleteBook(bookPendingDelete.id);
      setBookPendingDelete(null);
    } catch {
      // Error surfaced via store.error
    } finally {
      setDeletingBook(false);
    }
  };
  const [completedModalBook, setCompletedModalBook] = useState<Book | null>(
    null
  );
  const [addingRecId, setAddingRecId] = useState<string | null>(null);
  const [addedRecIds, setAddedRecIds] = useState<Record<string, boolean>>({});
  const [liveNextReads, setLiveNextReads] = useState<RecommendedBook[] | null>(null);
  const [nextReadsSource, setNextReadsSource] = useState<'sarvam_ai' | 'fallback'>('sarvam_ai');
  const [loadingNextReads, setLoadingNextReads] = useState(false);
  const [selectedRecBook, setSelectedRecBook] = useState<RecommendedBook | null>(null);

  const currentlyReading = useMemo(
    () => books.filter((b) => b.status === 'reading'),
    [books]
  );
  const finishedBooks = useMemo(
    () => books.filter((b) => b.status === 'finished'),
    [books]
  );
  const latestFinished = finishedBooks[0] ?? null;

  const fallbackNextReads = useMemo(() => {
    if (!latestFinished) return [];
    const existing = books.map((b) => b.title);
    return getPostCompletionRecommendations(
      latestFinished,
      preferredGenres,
      existing,
      4
    );
  }, [latestFinished, preferredGenres, books]);

  useEffect(() => {
    if (!latestFinished) return;
    let cancelled = false;
    setLoadingNextReads(true);
    void fetchNextRecommendations({
      completedBook: latestFinished,
      genres: preferredGenres,
      limit: 4,
    })
      .then((res) => {
        if (!cancelled) {
          setLiveNextReads(res.items);
          setNextReadsSource(res.source);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingNextReads(false);
      });
    return () => {
      cancelled = true;
    };
  }, [latestFinished, preferredGenres, fetchNextRecommendations]);

  const nextReads = liveNextReads ?? (loadingNextReads ? [] : fallbackNextReads);

  const handleMarkFinished = async (book: Book) => {
    if (finishingId) return;
    setFinishingId(book.id);
    try {
      await updateBook(book.id, { status: 'finished' });
      setCompletedModalBook({ ...book, status: 'finished' });
    } finally {
      setFinishingId(null);
    }
  };

  const handleStartRecommendedBook = async (rec: RecommendedBook) => {
    if (addingRecId || addedRecIds[rec.id]) return;
    setAddingRecId(rec.id);
    try {
      await submitIntakeTurn({
        text: `Start a new book: "${rec.title}" by ${rec.author}, starting at chapter 1.`,
        languageCode: 'en-IN',
        speakReply: false,
      });
      setAddedRecIds((prev) => ({ ...prev, [rec.id]: true }));
    } finally {
      setAddingRecId(null);
    }
  };

  return (
    <AppShell activeTab="shelf">
      <ScrollView
        className="flex-1"
        contentContainerClassName={
          isDesktopWeb
            ? 'px-8 py-8 gap-7'
            : 'px-gutter-lg py-gutter-md gap-gutter-lg'
        }
        showsVerticalScrollIndicator={false}
      >
        {/* Top Header Row */}
        <View className="gap-1">
          <Text
            className={`font-headline text-ink ${
              isDesktopWeb ? 'text-headline-lg' : 'text-headline-md'
            }`}
            numberOfLines={1}
          >
            Shelf &amp; Memory
          </Text>
          <Text className="font-body text-body-sm text-ink-2">
            Track finished books, rate your reads, and curate your cross-book taste profile.
          </Text>
        </View>

        {/* Segmented Control */}
        <View
          className="flex-row rounded-DEFAULT border border-line overflow-hidden bg-surface"
          style={isDesktopWeb ? { maxWidth: 420 } : undefined}
        >
          <Pressable
            onPress={() => setTab('shelf')}
            className={`web-filter-pill flex-1 py-gutter-md items-center ${
              tab === 'shelf' ? 'bg-inverse' : 'bg-surface'
            }`}
          >
            <Text
              className={`font-label text-label-md ${
                tab === 'shelf' ? 'text-on-inverse' : 'text-ink-2'
              }`}
            >
              My Shelf ({books.length})
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setTab('memory')}
            className={`web-filter-pill flex-1 py-gutter-md items-center ${
              tab === 'memory' ? 'bg-inverse' : 'bg-surface'
            }`}
          >
            <Text
              className={`font-label text-label-md ${
                tab === 'memory' ? 'text-on-inverse' : 'text-ink-2'
              }`}
            >
              Reading Memory ({traits.length})
            </Text>
          </Pressable>
        </View>

        {tab === 'shelf' ? (
          <StaggeredEntrance key="shelf-tab" offsetY={10} className="gap-gutter-lg">
            {/* Currently Reading */}
            <View className="gap-gutter-md">
              <Text className="font-headline text-headline-md text-ink">
                Currently Reading
              </Text>

              {currentlyReading.length > 0 ? (
                <View className="flex-row flex-wrap gap-gutter-md">
                  {currentlyReading.map((book) => {
                    const isFinishing = finishingId === book.id;
                    return (
                      <View
                        key={book.id}
                        style={{ width: isDesktopWeb ? '48.8%' : '100%' }}
                        className={`bg-surface border border-line rounded-xl p-gutter-md gap-gutter-md ${
                          isDesktopWeb ? 'web-spotlight web-tilt-card web-card-hover' : ''
                        }`}
                      >
                        <View className="flex-row items-center gap-gutter-md">
                          <View className={isDesktopWeb ? 'web-book-lift' : undefined}>
                            <BookCover book={book} width={48} height={68} />
                          </View>
                          <View className="flex-1 min-w-0 gap-1">
                            <View className="flex-row items-center gap-gutter-sm flex-wrap">
                              <Text
                                className="font-title text-title-md text-ink"
                                style={{ flexShrink: 1 }}
                                numberOfLines={2}
                              >
                                {book.title}
                              </Text>
                              <MonoBadge label={`CH. ${book.currentChapter}`} />
                            </View>
                            <Text
                              className="font-body text-body-sm text-ink-2"
                              numberOfLines={1}
                            >
                              {book.author || 'Author pending'} · {book.thoughtCount} thoughts
                            </Text>
                          </View>
                        </View>

                        <View className="flex-row items-center gap-2 pt-2 border-t border-line">
                          <Pressable
                            onPress={() => {
                              setActiveBookId(book.id);
                              router.replace('/');
                            }}
                            className="flex-1 min-w-0 py-2 rounded-md bg-primary-soft items-center active:opacity-80"
                          >
                            <Text
                              className="font-label text-label-sm text-on-primary-soft"
                              numberOfLines={1}
                            >
                              Resume
                            </Text>
                          </Pressable>

                          <Pressable
                            onPress={() => void handleMarkFinished(book)}
                            disabled={isFinishing}
                            className="flex-row items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-background border border-secondary/70 active:bg-secondary/20 shrink-0"
                          >
                            {isFinishing ? (
                              <ActivityIndicator size="small" color="#172726" />
                            ) : (
                              <>
                                <CheckCircle2
                                  size={13}
                                  color="#172726"
                                  strokeWidth={2}
                                />
                                <Text className="font-label text-label-sm text-ink">
                                  Mark Finished
                                </Text>
                              </>
                            )}
                          </Pressable>

                          <Pressable
                            onPress={() => setBookPendingDelete(book)}
                            accessibilityLabel={`Delete ${book.title}`}
                            hitSlop={6}
                            className="w-9 h-9 rounded-md bg-background border border-line items-center justify-center active:bg-terracotta-soft shrink-0"
                          >
                            <Trash2 size={14} color="#8D867C" strokeWidth={2} />
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : (
                <View className="bg-surface border border-line rounded-lg p-gutter-lg">
                  <Text className="font-body text-body-sm text-ink-2">
                    No books currently in progress. Start one from your Reading Desk.
                  </Text>
                </View>
              )}
            </View>

            {/* Finished & Reviewed (4-col desktop web, 3-col mobile Letterboxd grid) */}
            {finishedBooks.length > 0 && (
              <View className="gap-gutter-md">
                <Text className="font-headline text-headline-sm text-ink">
                  Finished &amp; Reviewed
                </Text>

                <View className="flex-row flex-wrap gap-gutter-md">
                  {finishedBooks.map((book) => (
                    <View
                      key={book.id}
                      style={{ width: isDesktopWeb ? 148 : colWidth }}
                      className="gap-gutter-xs"
                    >
                      <Pressable
                        onPress={() => {
                          setActiveBookId(book.id);
                          router.push(`/draft/${book.id}`);
                        }}
                        className="gap-gutter-xs"
                      >
                        <View className={isDesktopWeb ? 'web-book-lift' : undefined}>
                          <BookCover
                            book={book}
                            width={isDesktopWeb ? 148 : colWidth}
                            height={isDesktopWeb ? 202 : Math.round(colWidth * 1.35)}
                            showPostedDot
                          />
                        </View>
                        <Text
                          className="font-title text-body-sm text-ink"
                          numberOfLines={2}
                        >
                          {book.shortTitle ?? book.title}
                        </Text>
                        <Text
                          className="font-label text-[11px] text-ink-2"
                          numberOfLines={1}
                        >
                          {book.author}
                        </Text>
                      </Pressable>
                      <View className="flex-row items-center justify-between gap-1">
                        {book.rating != null ? (
                          <Text className="font-mono-bold text-[11px] text-ink flex-1 min-w-0" numberOfLines={1}>
                            {'★'.repeat(Math.round(book.rating))}
                            {'☆'.repeat(Math.max(0, 5 - Math.round(book.rating)))}{' '}
                            · {book.rating.toFixed(1)}
                          </Text>
                        ) : (
                          <Text className="font-mono text-[10px] text-muted flex-1 min-w-0">
                            Unrated
                          </Text>
                        )}
                        <Pressable
                          onPress={() => setBookPendingDelete(book)}
                          accessibilityLabel={`Delete ${book.title}`}
                          hitSlop={6}
                          className="p-1 rounded-full active:bg-terracotta-soft shrink-0"
                        >
                          <Trash2 size={12} color="#8D867C" strokeWidth={2} />
                        </Pressable>
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {/* Case 2: Next Reads Based on Your Shelf */}
            {finishedBooks.length > 0 && latestFinished && (
              <View className="gap-gutter-md pt-2 border-t border-line">
                <View className="flex-row items-center justify-between gap-2 flex-wrap">
                  <View className="gap-0.5 flex-1 min-w-0">
                    <View className="flex-row items-center gap-1.5">
                      <Sparkles size={14} color="#B84E1E" />
                      <Text
                        className="font-headline text-headline-sm text-ink"
                        style={{ flexShrink: 1 }}
                      >
                        Next Reads Based on Your Shelf
                      </Text>
                    </View>
                    <Text className="font-body text-body-sm text-ink-2">
                      Because you finished {latestFinished.shortTitle ?? latestFinished.title} and your saved preferences.
                    </Text>
                  </View>
                  <View className="px-2.5 py-0.5 rounded-full bg-primary-soft border border-primary/25 shrink-0">
                    <Text className="font-mono-bold text-[9px] text-on-primary-soft uppercase">
                      {loadingNextReads
                        ? 'Finding...'
                        : nextReadsSource === 'sarvam_ai'
                        ? 'Sarvam AI'
                        : 'Curated'}
                    </Text>
                  </View>
                </View>

                {loadingNextReads && liveNextReads === null ? (
                  <View className="bg-surface border border-line rounded-xl py-10 px-6 items-center justify-center gap-2.5">
                    <ActivityIndicator size="small" color="#005552" />
                    <Text className="font-headline text-title-md text-ink">
                      Finding your recommendations...
                    </Text>
                    <Text className="font-body text-body-sm text-muted text-center">
                      Matching books to {latestFinished.shortTitle ?? latestFinished.title} and your reading notes.
                    </Text>
                  </View>
                ) : (
                <View className="flex-row flex-wrap gap-gutter-md">
                  {nextReads.map((rec) => {
                    const isAdded = Boolean(addedRecIds[rec.id]);
                    const isAdding = addingRecId === rec.id;
                    return (
                      <Pressable
                        key={rec.id}
                        onPress={() => setSelectedRecBook(rec)}
                        style={{ width: isDesktopWeb ? '48.8%' : '100%' }}
                        className="bg-surface border border-line rounded-lg p-3.5 flex-row gap-3 items-start active:bg-surface-2 web-card-hover"
                      >
                        <BookCover
                          book={recommendedToBookStub(rec)}
                          width={48}
                          height={68}
                        />
                        <View className="flex-1 min-w-0 gap-1">
                          <Text
                            className="font-headline text-title-md text-ink"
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
                            className="font-body text-[11px] leading-[16px] text-muted"
                            numberOfLines={2}
                          >
                            {rec.reason}
                          </Text>
                          <View className="pt-1 flex-row items-center justify-between gap-2">
                            <Pressable
                              onPress={(e) => {
                                e.stopPropagation();
                                void handleStartRecommendedBook(rec);
                              }}
                              disabled={isAdded || isAdding}
                              className={`flex-row items-center gap-1 px-2.5 py-1 rounded-md border ${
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
              </View>
            )}
          </StaggeredEntrance>
        ) : (
        <StaggeredEntrance key="memory-tab" offsetY={10}>
        {/* Cross-Book Taste Profile */}
        <View className="web-spotlight web-card-hover bg-surface border border-line rounded-lg p-gutter-lg gap-gutter-md">
          <View className="gap-gutter-xs">
            <Text className="font-headline text-headline-sm text-ink">
              Your Cross-Book Taste Profile
            </Text>
            <Text className="font-body text-body-sm text-ink-2">
              Used only for tone—never adds facts to reviews.
            </Text>
          </View>

          <View className="flex-row flex-wrap gap-gutter-sm">
            {traits.map((t, idx) => {
              const primaryChip = idx === 0;
              return (
                <View
                  key={t.id}
                  style={{ maxWidth: '100%' }}
                  className={`flex-row items-center gap-gutter-xs px-gutter-md py-1.5 rounded-full ${
                    primaryChip
                      ? 'bg-inverse'
                      : 'bg-surface-2 border border-line'
                  }`}
                >
                  <Text
                    style={{ flexShrink: 1 }}
                    className={`font-label text-label-md ${
                      primaryChip ? 'text-on-inverse' : 'text-ink'
                    }`}
                  >
                    {t.trait}
                  </Text>
                  <Pressable
                    onPress={() => void removeTrait(t.id)}
                    accessibilityLabel={`Remove ${t.trait}`}
                    hitSlop={6}
                    className="shrink-0"
                  >
                    <X
                      size={13}
                      color={primaryChip ? '#FFFDF9' : '#67635C'}
                      strokeWidth={2.2}
                    />
                  </Pressable>
                </View>
              );
            })}

            {traits.length === 0 && (
              <Text className="font-body text-body-sm text-muted">
                No cross-book taste traits learned yet.
              </Text>
            )}
          </View>
        </View>
        </StaggeredEntrance>
        )}
      </ScrollView>

      <PostCompletionRecModal
        visible={Boolean(completedModalBook)}
        completedBook={completedModalBook}
        onClose={() => setCompletedModalBook(null)}
        onStartRecommendedBook={handleStartRecommendedBook}
        onDraftReview={(book) => {
          setActiveBookId(book.id);
          router.push(`/stage/${book.id}`);
        }}
      />
      <RecommendedBookDetailModal
        book={selectedRecBook}
        visible={Boolean(selectedRecBook)}
        isAdding={selectedRecBook ? addingRecId === selectedRecBook.id : false}
        isAdded={selectedRecBook ? Boolean(addedRecIds[selectedRecBook.id]) : false}
        onClose={() => setSelectedRecBook(null)}
        onStartReading={handleStartRecommendedBook}
      />

      <ConfirmDeleteModal
        visible={Boolean(bookPendingDelete)}
        title={bookPendingDelete ? `Delete “${bookPendingDelete.title}”?` : 'Delete book?'}
        subtitle="This permanently removes this book, all of its saved thoughts, and any generated drafts."
        confirmLabel="Delete Book"
        busy={deletingBook}
        onCancel={() => setBookPendingDelete(null)}
        onConfirm={() => void handleConfirmDeleteBook()}
      />
    </AppShell>
  );
}
