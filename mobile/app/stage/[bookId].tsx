import { useLocalSearchParams, useRouter } from 'expo-router';
import { Pin } from 'lucide-react-native';
import React, { ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackButton, HomeButton } from '../../components/BackButton';
import { MonoBadge } from '../../components/Badges';
import { ProfileButton } from '../../components/ProfileButton';
import { useMarginStore } from '../../lib/store';
import { BookMemoryNote } from '../../lib/types';

type FilterMode = 'all' | 'included' | 'pinned';

function ThoughtCard({
  note,
  onToggleInclude,
  onTogglePin,
  onDropQa,
  onUpdateText,
  onInputFocus,
  onInputBlur,
}: {
  note: BookMemoryNote;
  onToggleInclude: () => void;
  onTogglePin: () => void;
  onDropQa: () => void;
  onUpdateText: (text: string) => void;
  onInputFocus?: () => void;
  onInputBlur?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState(note.cleanedNote);

  useEffect(() => {
    setDraftText(note.cleanedNote);
  }, [note.cleanedNote]);

  const animatedOpacity = useAnimatedStyle(() => ({
    opacity: withTiming(note.includeInReview ? 1 : 0.45, { duration: 160 }),
  }));

  const primaryTag = note.tags[0] ?? 'REACTION';

  return (
    <Animated.View
      style={animatedOpacity}
      className={`border border-line rounded-lg p-gutter-lg gap-gutter-md ${
        note.includeInReview ? 'bg-surface' : 'bg-surface-2'
      }`}
    >
      <View className="flex-row items-center justify-between gap-gutter-sm">
        <View className="flex-row items-center gap-gutter-sm flex-wrap flex-1 min-w-0">
          <Text
            className={`font-mono-bold text-[11px] ${
              note.includeInReview ? 'text-muted' : 'text-ink-2 line-through'
            }`}
          >
            {note.timestampLabel}
          </Text>
          <MonoBadge
            label={primaryTag}
            tone={
              !note.includeInReview
                ? 'surface'
                : primaryTag === 'QUOTE'
                ? 'terracotta'
                : 'neutral'
            }
            strikethrough={!note.includeInReview}
          />
        </View>

        <View className="flex-row items-center gap-gutter-sm shrink-0">
          <Pressable
            onPress={onTogglePin}
            accessibilityLabel={note.pinned ? 'Unpin note' : 'Pin note verbatim'}
            hitSlop={8}
          >
            <Pin
              size={18}
              color={note.pinned ? '#C24B27' : '#6E6B63'}
              fill={note.pinned ? '#C24B27' : 'transparent'}
              strokeWidth={1.9}
            />
          </Pressable>

          <Pressable
            onPress={onToggleInclude}
            accessibilityRole="switch"
            accessibilityState={{ checked: note.includeInReview }}
            className={`w-9 h-5 rounded-full p-0.5 justify-center ${
              note.includeInReview ? 'bg-primary items-end' : 'bg-line items-start'
            }`}
          >
            <View className="w-4 h-4 rounded-full bg-surface" />
          </Pressable>
        </View>
      </View>

      {editing ? (
        <View className="gap-gutter-sm">
          <TextInput
            value={draftText}
            onChangeText={setDraftText}
            onFocus={onInputFocus}
            onBlur={onInputBlur}
            multiline
            className="font-body text-body-md text-ink bg-background border border-line rounded-DEFAULT p-gutter-sm"
          />
          <View className="flex-row gap-gutter-sm justify-end">
            <Pressable
              onPress={() => {
                setDraftText(note.cleanedNote);
                setEditing(false);
              }}
              className="px-gutter-md py-1.5 rounded-DEFAULT bg-surface-2 border border-line"
            >
              <Text className="font-label text-label-sm text-ink-2">Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                onUpdateText(draftText.trim() || note.cleanedNote);
                setEditing(false);
              }}
              className="px-gutter-md py-1.5 rounded-DEFAULT bg-primary"
            >
              <Text className="font-label text-label-sm text-on-primary">Save</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable onPress={() => setEditing(true)}>
          <Text
            className={`font-body text-body-md ${
              note.includeInReview ? 'text-ink' : 'text-ink-2'
            }`}
          >
            {note.cleanedNote}
          </Text>
        </Pressable>
      )}

      {note.aiFollowupQ && !note.dropFollowupQa && (
        <View className="bg-surface-2 border border-line rounded-DEFAULT p-gutter-sm flex-row items-center justify-between gap-gutter-sm">
          <Text className="font-body text-body-sm text-ink-2 flex-1 min-w-0">
            AI asked: {note.aiFollowupQ}
            {note.aiFollowupA ? `\nYou: ${note.aiFollowupA}` : ''}
          </Text>
          <Pressable
            onPress={onDropQa}
            className="px-gutter-sm py-1 rounded-DEFAULT bg-surface border border-line active:bg-background shrink-0"
          >
            <Text className="font-mono-bold text-[11px] text-ink">× Drop Q&amp;A</Text>
          </Pressable>
        </View>
      )}
    </Animated.View>
  );
}

export default function StagingAreaScreen() {
  const router = useRouter();
  const { bookId } = useLocalSearchParams<{ bookId: string }>();
  const {
    books,
    activeBook,
    getNotesForBook,
    refreshBookNotes,
    toggleNoteInclude,
    toggleNotePin,
    dropNoteQa,
    updateNoteText,
  } = useMarginStore();

  const book = books.find((b) => b.id === bookId) ?? activeBook;
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<FilterMode>('all');
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const groupOffsetsRef = useRef<Record<string, number>>({});
  const cardOffsetsRef = useRef<Record<string, { group: string; y: number }>>({});
  const focusedCardIdRef = useRef<string | null>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const performScrollToCard = useCallback((noteId: string) => {
    const entry = cardOffsetsRef.current[noteId];
    if (!entry) return;
    const groupY = groupOffsetsRef.current[entry.group] ?? 0;
    const targetY = Math.max(0, groupY + entry.y - 16);
    scrollRef.current?.scrollTo({ y: targetY, animated: true });
  }, []);

  const scrollToCard = (noteId: string) => {
    focusedCardIdRef.current = noteId;
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      if (focusedCardIdRef.current === noteId) {
        performScrollToCard(noteId);
      }
    }, 300);
  };

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => {
      const noteId = focusedCardIdRef.current;
      if (!noteId) return;
      requestAnimationFrame(() => {
        if (focusedCardIdRef.current === noteId) {
          performScrollToCard(noteId);
        }
      });
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      focusedCardIdRef.current = null;
    });
    return () => {
      showSub.remove();
      hideSub.remove();
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    };
  }, [performScrollToCard]);

  useEffect(() => {
    if (book) {
      void refreshBookNotes(book.id).catch(() => {});
    }
  }, [book, refreshBookNotes]);

  const allNotes = book ? getNotesForBook(book.id) : [];
  const includedCount = allNotes.filter((n) => n.includeInReview).length;
  const pinnedCount = allNotes.filter((n) => n.pinned).length;

  const visibleNotes = useMemo(() => {
    if (filter === 'included') return allNotes.filter((n) => n.includeInReview);
    if (filter === 'pinned') return allNotes.filter((n) => n.pinned);
    return allNotes;
  }, [allNotes, filter]);

  const groupedNotes = useMemo(() => {
    const map = new Map<string, BookMemoryNote[]>();
    for (const note of visibleNotes) {
      const existing = map.get(note.chapterGroupLabel) ?? [];
      existing.push(note);
      map.set(note.chapterGroupLabel, existing);
    }
    return Array.from(map.entries());
  }, [visibleNotes]);

  const handleRefresh = async () => {
    if (!book) return;
    setRefreshing(true);
    try {
      await refreshBookNotes(book.id);
    } finally {
      setRefreshing(false);
    }
  };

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
        <View className="flex-1 justify-between">
          {/* Header & Filter Chips */}
          <View className="px-gutter-lg pt-gutter-md pb-gutter-md gap-gutter-md">
            <View className="flex-row items-center justify-between gap-gutter-sm">
              <View className="flex-row items-center gap-gutter-sm flex-1 min-w-0">
                <BackButton size={38} label="Back" />
                <Text
                  className="font-headline text-headline-sm text-ink flex-1 min-w-0"
                  numberOfLines={1}
                >
                  Stage · {book?.shortTitle ?? book?.title ?? 'Book'}
                </Text>
              </View>
              <View className="flex-row items-center gap-gutter-xs shrink-0">
                <HomeButton size={36} />
                <ProfileButton size={36} />
              </View>
            </View>

            <View className="flex-row items-center gap-gutter-sm flex-wrap">
              {(
                [
                  { key: 'all', label: `All ${allNotes.length}` },
                  { key: 'included', label: `Included ${includedCount}` },
                  { key: 'pinned', label: `Pinned ${pinnedCount}` },
                ] as const
              ).map((chip) => {
                const active = filter === chip.key;
                return (
                  <Pressable
                    key={chip.key}
                    onPress={() => setFilter(chip.key)}
                    className={`px-gutter-md py-1.5 rounded-full ${
                      active ? 'bg-primary' : 'bg-surface border border-line'
                    }`}
                  >
                    <Text
                      className={`font-label text-label-md ${
                        active ? 'text-on-primary' : 'text-ink'
                      }`}
                    >
                      {chip.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Scrollable Chapter-Grouped Thought Cards */}
          <ScrollView
            ref={scrollRef}
            className="flex-1"
            contentContainerClassName="px-gutter-lg pb-gutter-xl gap-gutter-lg"
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={handleRefresh}
                tintColor="#183834"
              />
            }
          >
            {groupedNotes.map(([groupLabel, groupItems]) => (
              <View
                key={groupLabel}
                className="gap-gutter-md"
                onLayout={(e) => {
                  groupOffsetsRef.current[groupLabel] = e.nativeEvent.layout.y;
                }}
              >
                <View className="flex-row items-center gap-gutter-sm">
                  <Text className="font-mono-bold text-[11px] tracking-[0.5px] text-ink-2">
                    {groupLabel} · {groupItems.length} NOTES
                  </Text>
                  <View className="flex-1 h-px bg-line" />
                </View>

                {groupItems.map((note) => (
                  <View
                    key={note.id}
                    onLayout={(e) => {
                      cardOffsetsRef.current[note.id] = {
                        group: groupLabel,
                        y: e.nativeEvent.layout.y,
                      };
                    }}
                  >
                    <ThoughtCard
                      note={note}
                      onToggleInclude={() => void toggleNoteInclude(note.id)}
                      onTogglePin={() => void toggleNotePin(note.id)}
                      onDropQa={() => void dropNoteQa(note.id)}
                      onUpdateText={(txt) => void updateNoteText(note.id, txt)}
                      onInputFocus={() => scrollToCard(note.id)}
                      onInputBlur={() => {
                        if (focusedCardIdRef.current === note.id) {
                          focusedCardIdRef.current = null;
                        }
                      }}
                    />
                  </View>
                ))}
              </View>
            ))}

            {groupedNotes.length === 0 && (
              <View className="bg-surface border border-line rounded-lg p-gutter-lg items-center gap-gutter-xs">
                <Text className="font-title text-title-md text-ink">
                  No notes in this view
                </Text>
                <Text className="font-body text-body-sm text-ink-2 text-center">
                  Record or type a thought on Home to populate your staging area.
                </Text>
              </View>
            )}
          </ScrollView>

          {/* Sticky Bottom Action Bar */}
          <View className="bg-surface border-t border-line px-gutter-lg py-gutter-md flex-row items-center justify-between gap-gutter-sm">
            <Text
              className="font-body text-body-sm text-ink-2 flex-1 min-w-0"
              numberOfLines={1}
            >
              {includedCount} notes selected · {pinnedCount} pinned
            </Text>

            <Pressable
              onPress={() => book && router.push(`/draft/${book.id}`)}
              disabled={!book || includedCount === 0}
              className={`px-gutter-lg py-2.5 rounded-md shrink-0 ${
                !book || includedCount === 0 ? 'bg-line' : 'bg-terracotta'
              }`}
            >
              <Text className="font-label text-label-lg text-on-terracotta">
                Generate Draft →
              </Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
