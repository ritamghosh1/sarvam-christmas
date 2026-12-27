import { Check, Search, X } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useResponsive } from '../lib/responsive';
import { LANGUAGE_OPTIONS, LanguageOption } from '../lib/types';

interface LanguagePickerModalProps {
  visible: boolean;
  selectedCode: string;
  onSelect: (option: LanguageOption) => void;
  onClose: () => void;
  title?: string;
  subtitle?: string;
}

export function LanguagePickerModal({
  visible,
  selectedCode,
  onSelect,
  onClose,
  title = 'Choose your language',
  subtitle = 'Theia transcribes code-mixed speech and responds in your chosen language.',
}: LanguagePickerModalProps) {
  const { isDesktopWeb } = useResponsive();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return LANGUAGE_OPTIONS;
    return LANGUAGE_OPTIONS.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.native.toLowerCase().includes(q) ||
        o.code.toLowerCase().includes(q) ||
        o.short.toLowerCase().includes(q)
    );
  }, [query]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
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
        <View
          className={`flex-1 bg-ink/40 ${
            isDesktopWeb ? 'items-center justify-center p-6' : 'justify-end'
          }`}
        >
          <Pressable className="absolute inset-0" onPress={onClose} />
          <View
            className={`bg-background border-line px-gutter-lg pt-gutter-lg pb-gutter-xl gap-gutter-md overflow-hidden ${
              isDesktopWeb
                ? 'border rounded-2xl'
                : 'border-t rounded-t-2xl'
            }`}
            style={{
              width: '100%',
              maxWidth: isDesktopWeb ? 440 : undefined,
              maxHeight: '85%',
            }}
          >
            <View className="flex-row items-start justify-between gap-gutter-md">
              <View className="flex-1 min-w-0 gap-1">
                <Text className="font-headline text-headline-sm text-ink">
                  {title}
                </Text>
                <Text className="font-body text-body-sm text-ink-2">
                  {subtitle}
                </Text>
              </View>
              <Pressable
                onPress={onClose}
                accessibilityLabel="Close language picker"
                className="w-8 h-8 rounded-full bg-surface border border-line items-center justify-center shrink-0"
              >
                <X size={16} color="#1A2422" />
              </Pressable>
            </View>

            <View className="flex-row items-center gap-gutter-sm bg-surface border border-line rounded-md px-gutter-md py-2.5">
              <Search size={15} color="#6E6B63" />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search Bengali, Hindi, Tamil, English..."
                placeholderTextColor="#6E6B63"
                autoCorrect={false}
                className="flex-1 min-w-0 font-body text-body-md text-ink p-0"
              />
              {query.length > 0 && (
                <Pressable onPress={() => setQuery('')}>
                  <X size={14} color="#6E6B63" />
                </Pressable>
              )}
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              className="flex-shrink max-h-96"
              style={{ flexShrink: 1 }}
            >
              <View className="gap-gutter-xs pb-gutter-md">
                {filtered.map((opt) => {
                  const selected = opt.code === selectedCode;
                  return (
                    <Pressable
                      key={opt.code}
                      onPress={() => {
                        onSelect(opt);
                        setQuery('');
                        onClose();
                      }}
                      className={`flex-row items-center justify-between gap-gutter-sm px-gutter-md py-3 rounded-md border ${
                        selected
                          ? 'bg-primary-soft border-primary/40'
                          : 'bg-surface border-line active:bg-surface-2'
                      }`}
                    >
                      <View className="flex-row items-center gap-gutter-md flex-1 min-w-0">
                        <View
                          className={`min-w-[44px] px-2 py-1 rounded bg-surface-2 border border-line items-center shrink-0 ${
                            selected ? 'bg-primary border-primary' : ''
                          }`}
                        >
                          <Text
                            className={`font-mono-bold text-[11px] ${
                              selected ? 'text-on-primary' : 'text-ink'
                            }`}
                          >
                            {opt.native}
                          </Text>
                        </View>
                        <View className="flex-1 min-w-0">
                          <Text
                            className={`font-label text-label-md ${
                              selected ? 'text-on-primary-soft' : 'text-ink'
                            }`}
                            numberOfLines={1}
                          >
                            {opt.label}
                          </Text>
                          <Text
                            className="font-mono text-[10px] text-muted"
                            numberOfLines={1}
                          >
                            {opt.code}
                            {opt.ttsSupported ? ' · Voice reply + STT' : ' · STT + text reply'}
                          </Text>
                        </View>
                      </View>
                      {selected && (
                        <Check
                          size={17}
                          color="#183834"
                          strokeWidth={2.5}
                          className="shrink-0"
                        />
                      )}
                    </Pressable>
                  );
                })}
                {filtered.length === 0 && (
                  <Text className="font-body text-body-sm text-muted text-center py-gutter-lg">
                    No matching language found.
                  </Text>
                )}
              </View>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
