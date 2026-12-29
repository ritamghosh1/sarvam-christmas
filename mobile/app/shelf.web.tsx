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
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { BookCover } from '../components/BookCover';
import { ConfirmDeleteModal } from '../components/ConfirmDeleteModal';
import { useLogoAnimation } from '../components/LogoAnimationModal';
import { PostCompletionRecModal } from '../components/PostCompletionRecModal';
import { RecommendedBookDetailModal } from '../components/RecommendedBookDetailModal';
import {
  RecommendedBook,
  getPostCompletionRecommendations,
  recommendedToBookStub,
} from '../lib/recommendations';
import { useTheiaStore } from '../lib/store';
import { Book } from '../lib/types';

type ShelfFilter = 'all' | 'reading' | 'finished' | 'memory';

function formatLastRead(iso?: string | null): string {
  if (!iso) return 'Not yet';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return 'Not yet';
  const diffSec = Math.max(0, (Date.now() - ts) / 1000);
  const hours = diffSec / 3600;
  const days = Math.floor(diffSec / 86400);
  if (hours < 1) return 'Just now';
  if (hours < 24) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.max(2, Math.floor(days / 7))} weeks ago`;
  return `${Math.max(2, Math.floor(days / 30))} months ago`;
}

function bookHeight(book: Book, index: number): number {
  const heights = [238, 218, 248, 226, 254, 232, 242];
  return heights[index % heights.length];
}

/**
 * Web-only 3D Bookshelf (`/shelf`).
 * Light-mode archival paper aesthetic — native mobile uses `shelf.tsx`.
 */
export default function ShelfWebScreen() {
  const router = useRouter();
  const { triggerLogoSplash } = useLogoAnimation();
  const {
    books,
    traits,
    removeTrait,
    activeBook,
    setActiveBookId,
    updateBook,
    deleteBook,
    submitIntakeTurn,
    fetchNextRecommendations,
    getNotesForBook,
    preferredGenres,
  } = useTheiaStore();

  const [filter, setFilter] = useState<ShelfFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(activeBook?.id ?? null);
  const [finishingId, setFinishingId] = useState<string | null>(null);
  const [bookPendingDelete, setBookPendingDelete] = useState<Book | null>(null);
  const [deletingBook, setDeletingBook] = useState(false);
  const [completedModalBook, setCompletedModalBook] = useState<Book | null>(null);
  const [addingRecId, setAddingRecId] = useState<string | null>(null);
  const [addedRecIds, setAddedRecIds] = useState<Record<string, boolean>>({});
  const [liveNextReads, setLiveNextReads] = useState<RecommendedBook[] | null>(null);
  const [loadingNextReads, setLoadingNextReads] = useState(false);
  const [selectedRecBook, setSelectedRecBook] = useState<RecommendedBook | null>(null);

  const readingBooks = useMemo(() => books.filter((b) => b.status === 'reading'), [books]);
  const finishedBooks = useMemo(() => books.filter((b) => b.status === 'finished'), [books]);
  const latestFinished = finishedBooks[0] ?? null;

  const visibleBooks = useMemo(() => {
    if (filter === 'reading') return readingBooks;
    if (filter === 'finished') return finishedBooks;
    return books;
  }, [books, filter, finishedBooks, readingBooks]);

  // Keep a valid book pulled forward on the shelf
  useEffect(() => {
    if (visibleBooks.length === 0) {
      setSelectedId(null);
      return;
    }
    if (selectedId && visibleBooks.some((b) => b.id === selectedId)) return;
    if (activeBook && visibleBooks.some((b) => b.id === activeBook.id)) {
      setSelectedId(activeBook.id);
      return;
    }
    setSelectedId(visibleBooks[0].id);
  }, [activeBook, selectedId, visibleBooks]);

  const pulledBook = useMemo(
    () => visibleBooks.find((b) => b.id === selectedId) ?? visibleBooks[0] ?? null,
    [selectedId, visibleBooks]
  );

  // Rule 3: Anti-spoiler filter — only display notes <= current_chapter
  const latestNote = useMemo(() => {
    if (!pulledBook) return null;
    const notes = getNotesForBook(pulledBook.id).filter(
      (n) => n.chapter <= pulledBook.currentChapter
    );
    return notes[0] ?? null;
  }, [getNotesForBook, pulledBook]);

  const fallbackNextReads = useMemo(() => {
    if (!latestFinished) return [];
    return getPostCompletionRecommendations(
      latestFinished,
      preferredGenres,
      books.map((b) => b.title),
      4
    );
  }, [books, latestFinished, preferredGenres]);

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
        if (!cancelled) setLiveNextReads(res.items);
      })
      .finally(() => {
        if (!cancelled) setLoadingNextReads(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchNextRecommendations, latestFinished, preferredGenres]);

  const nextReads = liveNextReads ?? (loadingNextReads ? [] : fallbackNextReads);

  const handleSelectBook = (book: Book) => {
    setSelectedId(book.id);
    setActiveBookId(book.id);
  };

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

  const handleConfirmDeleteBook = async () => {
    if (!bookPendingDelete || deletingBook) return;
    setDeletingBook(true);
    try {
      await deleteBook(bookPendingDelete.id);
      setBookPendingDelete(null);
    } finally {
      setDeletingBook(false);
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

  const navItems: { label: string; active?: boolean; onPress: () => void }[] = [
    { label: 'Desk', onPress: () => router.replace('/') },
    { label: 'Shelf', active: true, onPress: () => {} },
    { label: 'Ranks', onPress: () => router.push('/tracker') },
    { label: 'Profile', onPress: () => router.push('/profile') },
  ];

  const inlineThumbBook = pulledBook ?? activeBook ?? books[0] ?? null;

  return (
    <View className="flex-1 shelf3d-paper">
      {/* Minimal single-row top masthead (no sidebar, no redundant Live Call CTA) */}
      <View className="border-b border-line px-6 md:px-10 py-4">
        <View className="w-full max-w-[1160px] self-center flex-row items-center justify-between gap-4">
          <Pressable
            onPress={() => triggerLogoSplash(true)}
            accessibilityLabel="Play Theia logo animation and go home"
            className="flex-row items-center gap-2.5 shrink-0"
          >
            <Image
              source={require('../assets/logo-mark.png')}
              style={{ width: 32, height: 32, borderRadius: 16 }}
              accessibilityLabel="Theia logo"
            />
            <Text className="font-body-medium text-[18px] text-ink tracking-[-0.4px]">
              Theia
            </Text>
          </Pressable>

          <View className="flex-row items-center gap-6">
            {navItems.map((item) => (
              <Pressable key={item.label} onPress={item.onPress}>
                <Text
                  className={`text-[13px] ${
                    item.active
                      ? 'font-label text-ink underline'
                      : 'font-body-medium text-ink-2 hover:text-ink'
                  }`}
                  style={
                    item.active
                      ? ({ textUnderlineOffset: '5px', textDecorationThickness: '1px' } as object)
                      : undefined
                  }
                >
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>

      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingBottom: 64 }}
        showsVerticalScrollIndicator={false}
      >
        <View className="w-full max-w-[1160px] self-center px-6 md:px-10 pt-10 gap-8">
          {/* Clean tight-tracked neo-grotesque display headline with baseline-aligned inline cover */}
          <View className="items-center gap-5">
            <Text
              className="shelf3d-headline text-ink text-center"
              style={{
                fontSize: 52,
                lineHeight: 58,
                letterSpacing: -2.1,
              }}
            >
              {'One Shelf for '}
              {inlineThumbBook ? (
                <Pressable
                  onPress={() => handleSelectBook(inlineThumbBook)}
                  className="shelf3d-inline-book"
                  style={{
                    backgroundColor: inlineThumbBook.coverPalette.bg,
                    borderWidth: 1,
                    borderColor: 'rgba(23, 39, 38, 0.14)',
                  }}
                >
                  {inlineThumbBook.coverUrl ? (
                    <Image
                      source={{ uri: inlineThumbBook.coverUrl }}
                      style={{ width: '100%', height: '100%' }}
                      resizeMode="cover"
                    />
                  ) : (
                    <Text
                      numberOfLines={2}
                      style={{
                        color: inlineThumbBook.coverPalette.text,
                        fontSize: 8,
                        lineHeight: 9,
                        fontWeight: '700',
                        paddingHorizontal: 3,
                        textAlign: 'center',
                      }}
                    >
                      {inlineThumbBook.shortTitle ?? inlineThumbBook.title}
                    </Text>
                  )}
                </Pressable>
              ) : null}
              {' Every Book.'}
            </Text>

            {/* Minimal underline filter strip */}
            <View className="flex-row flex-wrap items-center justify-center gap-6">
              {(
                [
                  { key: 'all', label: `All (${books.length})` },
                  { key: 'reading', label: `Reading (${readingBooks.length})` },
                  { key: 'finished', label: `Finished (${finishedBooks.length})` },
                  { key: 'memory', label: `Memory (${traits.length})` },
                ] as { key: ShelfFilter; label: string }[]
              ).map((t) => {
                const active = filter === t.key;
                return (
                  <Pressable key={t.key} onPress={() => setFilter(t.key)}>
                    <Text
                      className={`font-mono text-[11px] uppercase tracking-[0.8px] ${
                        active ? 'text-ink underline' : 'text-muted hover:text-ink'
                      }`}
                      style={
                        active
                          ? ({ textUnderlineOffset: '5px', textDecorationThickness: '1px' } as object)
                          : undefined
                      }
                    >
                      {t.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {filter === 'memory' ? (
            /* Cross-Book Reading Memory */
            <View className="max-w-[760px] w-full self-center border-t border-b border-line py-8 gap-5">
              <Text className="font-headline text-headline-sm text-ink">
                Reading Memory
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {traits.map((t, idx) => {
                  const primaryChip = idx === 0;
                  return (
                    <View
                      key={t.id}
                      className={`flex-row items-center gap-2 px-3.5 py-1.5 rounded-full ${
                        primaryChip
                          ? 'bg-ink'
                          : 'bg-surface border border-line'
                      }`}
                    >
                      <Text
                        className={`font-label text-label-md ${
                          primaryChip ? 'text-background' : 'text-ink'
                        }`}
                      >
                        {t.trait}
                      </Text>
                      <Pressable
                        onPress={() => void removeTrait(t.id)}
                        accessibilityLabel={`Remove ${t.trait}`}
                        hitSlop={6}
                      >
                        <X
                          size={13}
                          color={primaryChip ? '#FAF4EB' : '#67635C'}
                          strokeWidth={2.2}
                        />
                      </Pressable>
                    </View>
                  );
                })}
                {traits.length === 0 && (
                  <Text className="font-body text-body-sm text-muted">
                    No reading traits saved yet.
                  </Text>
                )}
              </View>
            </View>
          ) : visibleBooks.length === 0 ? (
            <View className="max-w-[560px] w-full self-center py-16 items-center gap-4 border-t border-b border-line">
              <Text className="font-headline text-headline-sm text-ink">
                Empty shelf
              </Text>
              <Pressable
                onPress={() => router.replace('/')}
                className="px-5 py-2.5 rounded-md bg-ink"
              >
                <Text className="font-label text-label-sm text-background">
                  Add a book
                </Text>
              </Pressable>
            </View>
          ) : (
            <View className="gap-8">
              {/* True CSS 3D Bookshelf */}
              <View className="shelf3d-viewport">
                <View className="shelf3d-row">
                  {visibleBooks.map((book, idx) => {
                    const isPulled = pulledBook?.id === book.id;
                    const h = bookHeight(book, idx);
                    const { bg, accent, text } = book.coverPalette;
                    return (
                      <Pressable
                        key={book.id}
                        onPress={() => handleSelectBook(book)}
                        accessibilityLabel={`Select ${book.title}`}
                        className={`shelf3d-slot ${
                          isPulled ? 'shelf3d-pulled' : 'shelf3d-resting'
                        }`}
                        style={{ height: h }}
                      >
                        <View className="shelf3d-body" style={{ height: h }}>
                          {/* Spine */}
                          <View
                            className="shelf3d-face shelf3d-spine"
                            style={{ backgroundColor: bg }}
                          >
                            <View
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: 999,
                                backgroundColor: accent,
                              }}
                            />
                            <Text
                              className="shelf3d-spine-title"
                              style={{ color: text }}
                            >
                              {book.shortTitle ?? book.title}
                            </Text>
                            <Text
                              className="font-mono text-[9px]"
                              style={{ color: text, opacity: 0.78 }}
                            >
                              {book.currentChapter}
                            </Text>
                          </View>

                          {/* Front Cover */}
                          <View
                            className="shelf3d-face shelf3d-front"
                            style={{
                              backgroundColor: bg,
                              padding: book.coverUrl ? 0 : 14,
                              paddingLeft: book.coverUrl ? 0 : 18,
                              justifyContent: 'space-between',
                            }}
                          >
                            {book.coverUrl ? (
                              <Image
                                source={{ uri: book.coverUrl }}
                                style={{ width: '100%', height: '100%' }}
                                resizeMode="cover"
                              />
                            ) : (
                              <>
                                <View className="flex-row items-center justify-between gap-1">
                                  <View
                                    style={{
                                      width: 24,
                                      height: 2,
                                      backgroundColor: accent,
                                      opacity: 0.85,
                                    }}
                                  />
                                  <Text
                                    className="font-mono text-[9px]"
                                    style={{ color: text, opacity: 0.78 }}
                                  >
                                    CH. {book.currentChapter}
                                  </Text>
                                </View>
                                <View className="gap-1.5">
                                  <Text
                                    numberOfLines={3}
                                    style={{
                                      color: text,
                                      fontFamily: 'Fraunces_500Medium',
                                      fontSize: 17,
                                      lineHeight: 20,
                                    }}
                                  >
                                    {book.title}
                                  </Text>
                                  <Text
                                    numberOfLines={1}
                                    style={{
                                      color: text,
                                      opacity: 0.76,
                                      fontSize: 11,
                                    }}
                                  >
                                    {book.author || ''}
                                  </Text>
                                </View>
                                <Text
                                  className="font-mono text-[9px]"
                                  style={{ color: text, opacity: 0.7 }}
                                >
                                  {book.thoughtCount} notes
                                </Text>
                              </>
                            )}
                          </View>

                          {/* Cream page block edge */}
                          <View className="shelf3d-face shelf3d-pages" />
                        </View>
                      </Pressable>
                    );
                  })}
                </View>

                {/* Architectural light oak / limestone shelf ledge */}
                <View className="shelf3d-plank-top" />
                <View className="shelf3d-plank-front" />
              </View>

              {/* Minimal Unboxed Active Book Folio */}
              {pulledBook && (
                <View
                  key={pulledBook.id}
                  className="shelf3d-folio-enter max-w-[940px] w-full self-center pt-6 flex-row flex-wrap gap-8 items-start"
                >
                  <View style={{ flex: 1, minWidth: 280 }} className="gap-2.5">
                    <Text className="font-mono text-[11px] uppercase tracking-[0.8px] text-muted">
                      {pulledBook.status === 'finished' ? 'Finished' : 'Reading'} · Ch.{' '}
                      {pulledBook.currentChapter} · Last read {formatLastRead(pulledBook.updatedAt)}
                    </Text>
                    <Text className="font-headline text-[30px] leading-[36px] text-ink">
                      {pulledBook.title}
                    </Text>
                    {pulledBook.author ? (
                      <Text className="font-body text-body-md text-ink-2">
                        {pulledBook.author}
                      </Text>
                    ) : null}

                    <View className="flex-row flex-wrap items-center gap-2 pt-3">
                      <Pressable
                        onPress={() => {
                          setActiveBookId(pulledBook.id);
                          router.push('/live');
                        }}
                        className="px-4 py-2.5 rounded-md bg-ink active:opacity-85"
                      >
                        <Text className="font-label text-label-sm text-background">
                          Live Call
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={() => {
                          setActiveBookId(pulledBook.id);
                          router.push('/capture');
                        }}
                        className="px-4 py-2.5 rounded-md border border-ink active:bg-surface-2"
                      >
                        <Text className="font-label text-label-sm text-ink">
                          Talk
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={() => {
                          setActiveBookId(pulledBook.id);
                          router.push('/recap-sheet');
                        }}
                        className="px-4 py-2.5 rounded-md border border-line bg-surface active:bg-surface-2"
                      >
                        <Text className="font-label text-label-sm text-ink">
                          Recap
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={() => {
                          setActiveBookId(pulledBook.id);
                          router.push(
                            pulledBook.status === 'finished'
                              ? `/draft/${pulledBook.id}`
                              : `/stage/${pulledBook.id}`
                          );
                        }}
                        className="px-4 py-2.5 rounded-md border border-line bg-surface active:bg-surface-2"
                      >
                        <Text className="font-label text-label-sm text-primary">
                          {pulledBook.status === 'finished' ? 'Draft' : 'Review'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>

                  <View
                    style={{ flex: 1.2, minWidth: 280 }}
                    className="border-t md:border-t-0 md:border-l border-line pt-6 md:pt-0 md:pl-8 gap-3.5"
                  >
                    {latestNote ? (
                      <Text className="font-headline-italic text-[19px] leading-[28px] text-ink">
                        “{latestNote.cleanedNote}”
                      </Text>
                    ) : (
                      <Text className="font-body text-body-sm text-muted">
                        No notes saved for Ch. {pulledBook.currentChapter} yet.
                      </Text>
                    )}

                    <View className="flex-row flex-wrap items-center gap-5 pt-1">
                      {pulledBook.status !== 'finished' && (
                        <Pressable
                          onPress={() => void handleMarkFinished(pulledBook)}
                          disabled={finishingId === pulledBook.id}
                          className="flex-row items-center gap-1.5"
                        >
                          {finishingId === pulledBook.id ? (
                            <ActivityIndicator size="small" color="#172726" />
                          ) : (
                            <>
                              <CheckCircle2 size={14} color="#172726" strokeWidth={2} />
                              <Text className="font-body-medium text-body-sm text-ink underline">
                                Mark finished
                              </Text>
                            </>
                          )}
                        </Pressable>
                      )}

                      <Pressable
                        onPress={() => setBookPendingDelete(pulledBook)}
                        className="flex-row items-center gap-1.5"
                      >
                        <Trash2 size={13} color="#67635C" strokeWidth={2} />
                        <Text className="font-body text-body-sm text-ink-2 hover:text-danger">
                          Delete
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
              )}

              {/* Next Reads (only when user has finished a book) */}
              {finishedBooks.length > 0 && latestFinished && nextReads.length > 0 && (
                <View className="max-w-[940px] w-full self-center border-t border-line pt-8 gap-4">
                  <View className="flex-row items-center gap-2">
                    <Sparkles size={14} color="#B84E1E" />
                    <Text className="font-headline text-headline-sm text-ink">
                      Next Reads
                    </Text>
                  </View>
                  <View className="flex-row flex-wrap gap-4">
                    {nextReads.map((rec) => {
                      const isAdded = Boolean(addedRecIds[rec.id]);
                      const isAdding = addingRecId === rec.id;
                      return (
                        <Pressable
                          key={rec.id}
                          onPress={() => setSelectedRecBook(rec)}
                          style={{ width: '48.5%', minWidth: 260 }}
                          className="bg-surface border border-line rounded-md p-3.5 flex-row gap-3 items-start hover:border-ink/40"
                        >
                          <BookCover
                            book={recommendedToBookStub(rec)}
                            width={46}
                            height={66}
                          />
                          <View className="flex-1 min-w-0 gap-1">
                            <Text className="font-headline text-title-md text-ink" numberOfLines={1}>
                              {rec.title}
                            </Text>
                            <Text className="font-body text-[12px] text-ink-2" numberOfLines={1}>
                              {rec.author}
                            </Text>
                            <Pressable
                              onPress={(e) => {
                                e.stopPropagation();
                                void handleStartRecommendedBook(rec);
                              }}
                              disabled={isAdded || isAdding}
                              className="self-start flex-row items-center gap-1 pt-1"
                            >
                              {isAdding ? (
                                <ActivityIndicator size="small" color="#005552" />
                              ) : isAdded ? (
                                <>
                                  <Check size={12} color="#1B5E37" strokeWidth={2.4} />
                                  <Text className="font-label text-[11px] text-on-success-soft">
                                    Added
                                  </Text>
                                </>
                              ) : (
                                <>
                                  <Plus size={12} color="#005552" strokeWidth={2.4} />
                                  <Text className="font-label text-[11px] text-primary">
                                    Start Reading
                                  </Text>
                                </>
                              )}
                            </Pressable>
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}
            </View>
          )}
        </View>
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
        subtitle="Removes this book, its saved notes, and any drafts."
        confirmLabel="Delete"
        busy={deletingBook}
        onCancel={() => setBookPendingDelete(null)}
        onConfirm={() => void handleConfirmDeleteBook()}
      />
    </View>
  );
}
