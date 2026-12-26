import { Check, Plus, Sparkles, X } from 'lucide-react-native';
import React from 'react';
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
  recommendedToBookStub,
} from '../lib/recommendations';
import { useResponsive } from '../lib/responsive';
import { BookCover } from './BookCover';

interface RecommendationsModalProps {
  visible: boolean;
  onClose: () => void;
  recommendations: RecommendedBook[];
  basisSubtitle: string;
  addingRecId: string | null;
  addedRecIds: Record<string, boolean>;
  error?: string | null;
  onStartRecommendedBook: (rec: RecommendedBook) => Promise<void> | void;
}

export function RecommendationsModal({
  visible,
  onClose,
  recommendations,
  basisSubtitle,
  addingRecId,
  addedRecIds,
  error,
  onStartRecommendedBook,
}: RecommendationsModalProps) {
  const { isDesktopWeb } = useResponsive();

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
        <Pressable
          className="absolute inset-0"
          onPress={onClose}
          accessibilityLabel="Close recommendations backdrop"
        />

        <View
          className={`bg-background border border-line overflow-hidden w-full ${
            isDesktopWeb ? 'rounded-xl' : 'rounded-t-2xl border-t'
          }`}
          style={{
            maxWidth: isDesktopWeb ? 640 : undefined,
            maxHeight: '85%',
            shadowColor: '#172726',
            shadowOpacity: 0.16,
            shadowRadius: 24,
            shadowOffset: { width: 0, height: 10 },
            elevation: 8,
          }}
        >
          {/* Sticky Modal Header */}
          <View className="flex-row items-start justify-between gap-3 px-gutter-lg pt-gutter-lg pb-gutter-md border-b border-line bg-surface">
            <View className="flex-1 min-w-0 gap-1">
              <View className="flex-row items-center gap-1.5 flex-wrap">
                <Sparkles size={14} color="#B84E1E" />
                <Text
                  className="font-headline text-headline-sm text-ink"
                  style={{ flexShrink: 1 }}
                >
                  Recommended for You
                </Text>
                <View className="px-2 py-0.5 rounded-full bg-terracotta-soft border border-terracotta/25">
                  <Text className="font-mono-bold text-[9px] text-on-terracotta-soft uppercase">
                    Preview
                  </Text>
                </View>
              </View>
              <Text
                className="font-body text-body-sm text-ink-2"
                style={{ flexShrink: 1 }}
              >
                {basisSubtitle}
              </Text>
            </View>

            <Pressable
              onPress={onClose}
              accessibilityLabel="Close recommendations"
              className="w-8 h-8 rounded-full bg-background border border-line items-center justify-center shrink-0"
            >
              <X size={16} color="#172726" />
            </Pressable>
          </View>

          <ScrollView
            style={{ flexShrink: 1 }}
            showsVerticalScrollIndicator={false}
            contentContainerClassName={
              isDesktopWeb ? 'p-6 gap-3' : 'p-gutter-lg gap-2.5 pb-gutter-xl'
            }
          >
            {error ? (
              <View className="bg-danger/10 border border-danger/30 rounded-md px-gutter-md py-2.5">
                <Text
                  className="font-body text-body-sm text-danger"
                  style={{ flexShrink: 1 }}
                >
                  {error}
                </Text>
              </View>
            ) : null}

            {recommendations.map((rec) => {
              const isAdded = Boolean(addedRecIds[rec.id]);
              const isAdding = addingRecId === rec.id;

              return (
                <View
                  key={rec.id}
                  className="bg-surface border border-line rounded-lg p-3 flex-row gap-3 items-start"
                >
                  <BookCover
                    book={recommendedToBookStub(rec)}
                    width={46}
                    height={66}
                  />
                  <View className="flex-1 min-w-0 gap-1">
                    <View className="flex-row items-center justify-between gap-2">
                      <Text
                        className="font-headline text-title-md text-ink flex-1"
                        style={{ flexShrink: 1 }}
                        numberOfLines={1}
                      >
                        {rec.title}
                      </Text>
                      <View className="px-2 py-0.5 rounded-full bg-surface-2 border border-line shrink-0">
                        <Text className="font-mono text-[9px] text-muted uppercase">
                          {rec.matchTag}
                        </Text>
                      </View>
                    </View>
                    <Text
                      className="font-body text-[12px] text-ink-2"
                      style={{ flexShrink: 1 }}
                      numberOfLines={1}
                    >
                      {rec.author}
                    </Text>
                    <Text
                      className="font-body text-[11px] leading-[16px] text-muted"
                      style={{ flexShrink: 1 }}
                      numberOfLines={3}
                    >
                      {rec.reason}
                    </Text>
                    <View className="pt-1">
                      <Pressable
                        onPress={() => void onStartRecommendedBook(rec)}
                        disabled={isAdded || isAdding}
                        className={`self-start flex-row items-center gap-1 px-2.5 py-1.5 rounded-md border ${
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
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
