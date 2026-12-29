import { useRouter } from 'expo-router';
import {
  AudioWaveform,
  BookMarked,
  Mic,
  Plus,
  Trophy,
  User,
} from 'lucide-react-native';
import React from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useResponsive } from '../lib/responsive';
import { useTheiaStore } from '../lib/store';
import { useLogoAnimation } from './LogoAnimationModal';

export interface AppShellProps {
  activeTab: 'home' | 'shelf' | 'tracker' | 'profile';
  onMicPress?: () => void;
  onNewBookPress?: () => void;
  children: React.ReactNode;
}

/**
 * Unified Minimal Editorial Web Shell (Top Masthead across every page):
 * - Desktop Web (>= 900px): Single-row top bar with Theia mark on the left and
 *   clean Shelf / Ranks / Profile navigation on the right. No left sidebar.
 * - Narrow Web (< 900px): Clean responsive bottom navigation bar.
 */
export function AppShell({
  activeTab,
  onMicPress,
  onNewBookPress,
  children,
}: AppShellProps) {
  const router = useRouter();
  const { isDesktopWeb } = useResponsive();
  const { isGuest, signOut } = useTheiaStore();
  const { triggerLogoSplash } = useLogoAnimation();

  const handleMic = () => {
    if (onMicPress) {
      onMicPress();
    } else {
      router.push('/capture');
    }
  };

  const handleSignInFromGuest = async () => {
    await signOut();
    router.replace('/');
  };

  if (isDesktopWeb) {
    const navItems: {
      key: 'shelf' | 'tracker' | 'profile';
      label: string;
      onPress: () => void;
    }[] = [
      {
        key: 'shelf',
        label: 'Shelf',
        onPress: () => router.replace('/shelf'),
      },
      {
        key: 'tracker',
        label: 'Ranks',
        onPress: () => router.push('/tracker'),
      },
      {
        key: 'profile',
        label: 'Profile',
        onPress: () => router.push('/profile'),
      },
    ];

    const resolvedActive = activeTab === 'home' ? 'shelf' : activeTab;

    return (
      <View className="flex-1 shelf3d-paper">
        {/* Guest Mode Banner */}
        {isGuest && (
          <View
            className="border-b px-6 md:px-10 py-2.5"
            style={{
              backgroundColor: '#FBF1D6',
              borderColor: 'rgba(222, 173, 85, 0.65)',
            }}
          >
            <View className="w-full max-w-[1160px] self-center flex-row items-center justify-between gap-3 flex-wrap">
              <View className="flex-row items-center gap-2.5 flex-1 min-w-[220px]">
                <View
                  className="px-2.5 py-0.5 rounded-full"
                  style={{ backgroundColor: '#DEAD55' }}
                >
                  <Text className="font-mono-bold text-[10px] text-ink uppercase">
                    Guest Mode
                  </Text>
                </View>
                <Text className="font-body text-[13px] text-ink flex-1">
                  Exploring pre-loaded classics · Sign in to add/remove books or use Live Voice.
                </Text>
              </View>
              <Pressable
                onPress={() => void handleSignInFromGuest()}
                className="px-3.5 py-1.5 rounded-full bg-primary"
              >
                <Text className="font-label text-[11px] text-on-primary">
                  Sign In / Sign Up
                </Text>
              </Pressable>
            </View>
          </View>
        )}

        {/* Minimal Single-Row Top Masthead */}
        <View className="border-b border-line px-6 md:px-10 py-4 bg-background/90">
          <View className="w-full max-w-[1160px] self-center flex-row items-center justify-between gap-4">
            <Pressable
              onPress={() => triggerLogoSplash(resolvedActive !== 'shelf')}
              accessibilityLabel="Play Theia logo animation and go to Shelf"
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
              {navItems.map((item) => {
                const isActive = item.key === resolvedActive;
                return (
                  <Pressable key={item.key} onPress={item.onPress}>
                    <Text
                      className={`text-[13px] ${
                        isActive
                          ? 'font-label text-ink underline'
                          : 'font-body-medium text-ink-2 hover:text-ink'
                      }`}
                      style={
                        isActive
                          ? ({
                              textUnderlineOffset: '5px',
                              textDecorationThickness: '1px',
                            } as object)
                          : undefined
                      }
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}

              {onNewBookPress && !isGuest && (
                <Pressable
                  onPress={onNewBookPress}
                  accessibilityLabel="Add new book"
                  className="flex-row items-center gap-1.5 px-3 py-1.5 rounded-full bg-ink active:opacity-85"
                >
                  <Plus size={13} color="#FAF4EB" strokeWidth={2.4} />
                  <Text className="font-label text-[12px] text-background">
                    New Book
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>

        {/* Main Archival Paper Canvas */}
        <View className="flex-1 web-fade-in">{children}</View>
      </View>
    );
  }

  // Narrow Mobile Web View (< 900px)
  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
      <View className="flex-1 justify-between">
        <View className="flex-1 min-w-0 web-fade-in">{children}</View>

        <View
          className="bg-surface border-t border-line px-gutter-md pt-2 pb-gutter-sm flex-row items-end justify-between"
          style={{
            shadowColor: '#172726',
            shadowOpacity: 0.05,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: -2 },
            elevation: 6,
          }}
        >
          <Pressable
            onPress={() => router.replace('/shelf')}
            className="flex-1 min-w-0 items-center gap-1 py-1"
          >
            <BookMarked
              size={20}
              color={activeTab === 'shelf' || activeTab === 'home' ? '#005552' : '#67635C'}
              strokeWidth={activeTab === 'shelf' || activeTab === 'home' ? 2.2 : 1.8}
            />
            <Text
              numberOfLines={1}
              className={`font-label text-[10px] ${
                activeTab === 'shelf' || activeTab === 'home' ? 'text-primary' : 'text-ink-2'
              }`}
            >
              Shelf
            </Text>
          </Pressable>

          <View className="flex-row items-end gap-2 -mt-7 px-1 shrink-0">
            <View className="items-center gap-0.5">
              <Pressable
                onPress={handleMic}
                accessibilityLabel="Start classic push-to-talk turn"
                className="w-14 h-14 rounded-full bg-terracotta border-4 border-background items-center justify-center active:opacity-90"
              >
                <Mic size={22} color="#FFFFFF" strokeWidth={2.2} />
              </Pressable>
              <Text className="font-label text-[9px] text-terracotta">Talk</Text>
            </View>

            <View className="items-center gap-0.5">
              <Pressable
                onPress={() => router.push('/live')}
                accessibilityLabel="Start live voice chat"
                className="w-14 h-14 rounded-full bg-primary border-4 border-background items-center justify-center active:opacity-90"
              >
                <AudioWaveform size={22} color="#FFFCF6" strokeWidth={2.2} />
              </Pressable>
              <Text className="font-label text-[9px] text-primary">Live</Text>
            </View>
          </View>

          <Pressable
            onPress={() => router.push('/tracker')}
            className="flex-1 min-w-0 items-center gap-1 py-1"
          >
            <Trophy
              size={20}
              color={activeTab === 'tracker' ? '#005552' : '#67635C'}
              strokeWidth={activeTab === 'tracker' ? 2.2 : 1.8}
            />
            <Text
              numberOfLines={1}
              className={`font-label text-[10px] ${
                activeTab === 'tracker' ? 'text-primary' : 'text-ink-2'
              }`}
            >
              Ranks
            </Text>
          </Pressable>

          <Pressable
            onPress={() => router.push('/profile')}
            className="flex-1 min-w-0 items-center gap-1 py-1"
          >
            <User
              size={20}
              color={activeTab === 'profile' ? '#005552' : '#67635C'}
              strokeWidth={activeTab === 'profile' ? 2.2 : 1.8}
            />
            <Text
              numberOfLines={1}
              className={`font-label text-[10px] ${
                activeTab === 'profile' ? 'text-primary' : 'text-ink-2'
              }`}
            >
              Profile
            </Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}
