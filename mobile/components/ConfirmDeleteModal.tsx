import { Trash2, X } from 'lucide-react-native';
import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  Text,
  View,
} from 'react-native';
import { useResponsive } from '../lib/responsive';

export interface ConfirmDeleteModalProps {
  visible: boolean;
  title: string;
  subtitle: string;
  confirmLabel?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Cross-platform delete confirmation dialog styled in Warm Editorial Paper.
 * Avoids Alert.alert (react-native-web drops multi-button native alerts).
 */
export function ConfirmDeleteModal({
  visible,
  title,
  subtitle,
  confirmLabel = 'Delete',
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmDeleteModalProps) {
  const { isDesktopWeb } = useResponsive();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={busy ? () => {} : onCancel}
    >
      <View
        className={`flex-1 bg-ink/45 ${
          isDesktopWeb ? 'items-center justify-center p-6' : 'items-center justify-center px-6'
        }`}
      >
        <Pressable
          className="absolute inset-0"
          onPress={busy ? undefined : onCancel}
        />
        <View
          className="bg-background border border-line rounded-2xl p-gutter-lg gap-gutter-md w-full"
          style={{
            maxWidth: 400,
            shadowColor: '#172726',
            shadowOpacity: 0.14,
            shadowRadius: 20,
            shadowOffset: { width: 0, height: 8 },
            elevation: 6,
          }}
        >
          <View className="flex-row items-start justify-between gap-3">
            <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
              <View className="w-10 h-10 rounded-full bg-terracotta-soft border border-danger/25 items-center justify-center shrink-0">
                <Trash2 size={18} color="#C4382A" strokeWidth={2} />
              </View>
              <Text
                className="font-headline text-headline-sm text-ink flex-1 min-w-0"
                style={{ flexShrink: 1 }}
              >
                {title}
              </Text>
            </View>
            <Pressable
              onPress={onCancel}
              disabled={busy}
              accessibilityLabel="Cancel deletion"
              className="w-8 h-8 rounded-full bg-surface border border-line items-center justify-center shrink-0"
            >
              <X size={15} color="#172726" />
            </Pressable>
          </View>

          <Text className="font-body text-body-sm text-ink-2 leading-[20px]">
            {subtitle}
          </Text>

          <View className="flex-row items-center gap-gutter-sm pt-1">
            <Pressable
              onPress={onCancel}
              disabled={busy}
              className="flex-1 py-2.5 rounded-md bg-surface border border-line items-center active:bg-surface-2"
            >
              <Text className="font-label text-label-md text-ink">Cancel</Text>
            </Pressable>

            <Pressable
              onPress={onConfirm}
              disabled={busy}
              className="flex-1 py-2.5 rounded-md bg-danger items-center justify-center active:opacity-90"
            >
              {busy ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text className="font-label text-label-md text-white">
                  {confirmLabel}
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
