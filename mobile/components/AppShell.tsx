import { useRouter } from 'expo-router';
import {
  AudioWaveform,
  BookMarked,
  Home,
  Keyboard,
  Mic,
  Plus,
  Trophy,
  User,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Modal, Pressable, Text, View } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useResponsive } from '../lib/responsive';
import { useTheiaStore } from '../lib/store';
import { getLanguageOption } from '../lib/types';
import { LiveToSongbirdOverlay } from './LiveToSongbirdMorph';

interface AppShellProps {
  activeTab: 'home' | 'shelf' | 'tracker' | 'profile';
  onMicPress?: () => void;
  onNewBookPress?: () => void;
  children: React.ReactNode;
}

/**
 * Adaptive layout shell:
 * - Desktop Web (>= 900px): Persistent editorial left sidebar + wide centered canvas.
 * - Mobile-First (iOS / Android / narrow web): Full-bleed view + elevated 5-tab footer.
 */
export function AppShell({
  activeTab,
  onMicPress,
  onNewBookPress,
  children,
}: AppShellProps) {
  const router = useRouter();
  const { isDesktopWeb } = useResponsive();
  const { profile, userEmail, books } = useTheiaStore();

  const activeLang = getLanguageOption(profile?.preferredLanguage);
  const readingCount = books.filter((b) => b.status === 'reading').length;

  const handleMic = () => {
    if (onMicPress) {
      onMicPress();
    } else {
      router.push('/capture');
    }
  };

  const reduced = useReducedMotion();
  const launchingLiveRef = useRef(false);
  const [liveMorphVisible, setLiveMorphVisible] = useState(false);

  // Clean press feedback for the now-steady Talk mic button (bounce/pulse removed)
  const talkScale = useSharedValue(1);

  // "Mockingjay Signal" animation for Live button: calm idle gold echo + dual tap bloom
  const liveScale = useSharedValue(1);
  const idleRingScale = useSharedValue(1);
  const idleRingOpacity = useSharedValue(0);
  const tapGoldScale = useSharedValue(1);
  const tapGoldOpacity = useSharedValue(0);
  const tapTealScale = useSharedValue(1);
  const tapTealOpacity = useSharedValue(0);

  useEffect(() => {
    if (isDesktopWeb || reduced) {
      idleRingScale.value = 1;
      idleRingOpacity.value = 0;
      return;
    }
    const easeOut = Easing.bezier(0.23, 1, 0.32, 1);
    idleRingScale.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 0 }),
        withTiming(1.56, {
          duration: 1500,
          easing: easeOut,
          reduceMotion: ReduceMotion.System,
        }),
        withTiming(1.56, { duration: 1700 })
      ),
      -1,
      false
    );
    idleRingOpacity.value = withRepeat(
      withSequence(
        withTiming(0.7, { duration: 120 }),
        withTiming(0, {
          duration: 1380,
          easing: easeOut,
          reduceMotion: ReduceMotion.System,
        }),
        withTiming(0, { duration: 1700 })
      ),
      -1,
      false
    );
  }, [isDesktopWeb, reduced, idleRingScale, idleRingOpacity]);

  const handleLivePress = () => {
    if (launchingLiveRef.current) return;
    launchingLiveRef.current = true;
    if (reduced) {
      launchingLiveRef.current = false;
      router.push('/live');
      return;
    }
    const easeOut = Easing.bezier(0.23, 1, 0.32, 1);
    liveScale.value = withSequence(
      withTiming(0.94, { duration: 75, easing: easeOut }),
      withSpring(1.03, { dampingRatio: 0.72, duration: 220 }),
      withSpring(1, { dampingRatio: 0.85, duration: 200 })
    );
    // Staggered bloom behind the button, then launch full-screen songbird morph
    tapGoldScale.value = 1;
    tapGoldOpacity.value = 0.88;
    tapGoldScale.value = withTiming(1.86, { duration: 420, easing: easeOut });
    tapGoldOpacity.value = withTiming(0, { duration: 420, easing: easeOut });

    tapTealScale.value = 1;
    tapTealOpacity.value = 0;
    tapTealScale.value = withDelay(
      70,
      withTiming(1.66, { duration: 420, easing: easeOut })
    );
    tapTealOpacity.value = withDelay(
      70,
      withSequence(
        withTiming(0.68, { duration: 30 }),
        withTiming(0, { duration: 390, easing: easeOut })
      )
    );

    setLiveMorphVisible(true);
  };

  const handleLiveMorphComplete = useCallback(() => {
    setLiveMorphVisible(false);
    launchingLiveRef.current = false;
    router.push('/live');
  }, [router]);

  const talkPressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: talkScale.value }],
  }));
  const livePressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: liveScale.value }],
  }));
  const idleRingStyle = useAnimatedStyle(() => ({
    transform: [{ scale: idleRingScale.value }],
    opacity: idleRingOpacity.value,
  }));
  const tapGoldStyle = useAnimatedStyle(() => ({
    transform: [{ scale: tapGoldScale.value }],
    opacity: tapGoldOpacity.value,
  }));
  const tapTealStyle = useAnimatedStyle(() => ({
    transform: [{ scale: tapTealScale.value }],
    opacity: tapTealOpacity.value,
  }));

  if (isDesktopWeb) {
    const navItems: {
      key: 'home' | 'shelf' | 'tracker' | 'write' | 'profile';
      label: string;
      icon: typeof Home;
      onPress: () => void;
      badge?: string;
    }[] = [
      {
        key: 'home',
        label: 'Reading Desk',
        icon: Home,
        onPress: () => router.replace('/'),
        badge: readingCount > 0 ? String(readingCount) : undefined,
      },
      {
        key: 'shelf',
        label: 'My Shelf',
        icon: BookMarked,
        onPress: () => router.push('/shelf'),
        badge: books.length > 0 ? String(books.length) : undefined,
      },
      {
        key: 'tracker',
        label: 'Tracker & Ranks',
        icon: Trophy,
        onPress: () => router.push('/tracker'),
      },
      {
        key: 'write',
        label: 'Write Thought',
        icon: Keyboard,
        onPress: () =>
          router.push({ pathname: '/capture', params: { mode: 'text' } }),
      },
      {
        key: 'profile',
        label: 'Profile & Voice',
        icon: User,
        onPress: () => router.push('/profile'),
      },
    ];

    const displayName =
      profile?.displayName?.trim() || userEmail?.split('@')[0] || 'Reader';
    const initial = displayName[0]?.toUpperCase() ?? 'T';

    return (
      <View className="flex-1 flex-row bg-background">
        {/* Persistent Editorial Left Sidebar */}
        <View
          className="bg-surface border-r border-line px-5 py-6 justify-between"
          style={{ width: 268 }}
        >
          <View className="gap-7">
            {/* Brand Lockup */}
            <Pressable
              onPress={() => router.replace('/')}
              className="web-btn flex-row items-center gap-3 px-1"
            >
              <Image
                source={require('../assets/logo-mark.png')}
                style={{ width: 40, height: 40, borderRadius: 20 }}
                accessibilityLabel="Theia logo"
              />
              <View>
                <Text className="font-headline text-headline-md text-ink leading-[24px]">
                  Theia
                </Text>
                <Text className="font-mono text-[10px] tracking-[0.9px] text-muted uppercase">
                  Reading Companion
                </Text>
              </View>
            </Pressable>

            {/* Primary Navigation */}
            <View className="gap-1.5">
              <Text className="font-mono-bold text-[10px] tracking-[1px] text-muted uppercase px-3 pb-1">
                Workspace
              </Text>
              {navItems.map((item) => {
                const isActive = item.key === activeTab;
                const Icon = item.icon;
                return (
                  <Pressable
                    key={item.key}
                    onPress={item.onPress}
                    className={`web-nav-pill flex-row items-center justify-between px-3 py-2.5 rounded-md border ${
                      isActive
                        ? 'bg-primary-soft border-primary/25'
                        : 'bg-transparent border-transparent hover:bg-surface-2'
                    }`}
                  >
                    {isActive && <View className="web-nav-active-bar" />}
                    <View className="flex-row items-center gap-3">
                      <Icon
                        size={18}
                        color={isActive ? '#005552' : '#67635C'}
                        strokeWidth={isActive ? 2.2 : 1.8}
                      />
                      <Text
                        className={`font-label text-label-lg ${
                          isActive ? 'text-primary' : 'text-ink-2'
                        }`}
                      >
                        {item.label}
                      </Text>
                    </View>
                    {item.badge && (
                      <View
                        className={`px-2 py-0.5 rounded-full ${
                          isActive ? 'bg-primary/15' : 'bg-surface-2'
                        }`}
                      >
                        <Text
                          className={`font-mono-bold text-[10px] ${
                            isActive ? 'text-primary' : 'text-muted'
                          }`}
                        >
                          {item.badge}
                        </Text>
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>

            {/* Primary Editorial Action Stack */}
            <View className="gap-2.5 pt-2 border-t border-line">
              <Pressable
                onPress={handleMic}
                accessibilityLabel="Talk to Theia"
                className="web-btn web-magnetic web-mic-aura flex-row items-center justify-center gap-2 py-3 rounded-md bg-terracotta active:opacity-90"
                style={{
                  shadowColor: '#172726',
                  shadowOpacity: 0.1,
                  shadowRadius: 8,
                  shadowOffset: { width: 0, height: 3 },
                }}
              >
                <Mic size={17} color="#FFFFFF" strokeWidth={2.2} />
                <Text className="font-label text-label-lg text-on-terracotta">
                  Talk to Theia
                </Text>
              </Pressable>

              <Pressable
                onPress={() => router.push('/live')}
                accessibilityLabel="Start live voice chat"
                className="web-btn web-magnetic flex-row items-center justify-center gap-2 py-2.5 rounded-md bg-primary-soft border border-primary/30 active:opacity-90"
              >
                <AudioWaveform size={16} color="#004340" strokeWidth={2.2} />
                <Text className="font-label text-label-md text-on-primary-soft">
                  Live Voice
                </Text>
              </Pressable>

              {onNewBookPress && (
                <Pressable
                  onPress={onNewBookPress}
                  accessibilityLabel="Add new book"
                  className="web-btn web-magnetic web-cta-shimmer flex-row items-center justify-center gap-2 py-2.5 rounded-md bg-primary active:opacity-90"
                >
                  <Plus size={16} color="#FFFCF6" strokeWidth={2.4} />
                  <Text className="font-label text-label-md text-on-primary">
                    New Book
                  </Text>
                </Pressable>
              )}
            </View>
          </View>

          {/* Bottom Profile & Language Card */}
          <Pressable
            onPress={() => router.push('/profile')}
            className="web-spotlight web-card-hover web-btn flex-row items-center gap-3 p-3 rounded-lg bg-background border border-line hover:bg-surface-2"
          >
            <View className="w-9 h-9 rounded-full bg-inverse items-center justify-center">
              <Text className="font-headline text-title-md text-on-inverse">
                {initial}
              </Text>
            </View>
            <View className="flex-1 min-w-0">
              <Text
                className="font-label text-label-md text-ink"
                numberOfLines={1}
              >
                {displayName}
              </Text>
              <Text
                className="font-mono text-[10px] text-muted"
                numberOfLines={1}
              >
                {activeLang.native} · {activeLang.short}
              </Text>
            </View>
          </Pressable>
        </View>

        {/* Main Wide Web Canvas */}
        <View
          className="flex-1 bg-background overflow-hidden"
          style={{ position: 'relative' }}
        >
          {/* Ambient drifting warm paper glow */}
          <View
            pointerEvents="none"
            className="web-orb-a"
            style={{
              position: 'absolute',
              top: -140,
              right: -120,
              width: 380,
              height: 380,
              borderRadius: 999,
              backgroundColor: 'rgba(222, 173, 85, 0.14)',
              ...({ filter: 'blur(78px)' } as object),
            }}
          />
          <View
            pointerEvents="none"
            className="web-orb-b"
            style={{
              position: 'absolute',
              bottom: -160,
              left: -80,
              width: 340,
              height: 340,
              borderRadius: 999,
              backgroundColor: 'rgba(184, 78, 30, 0.09)',
              ...({ filter: 'blur(82px)' } as object),
            }}
          />
          <View
            className="flex-1 web-fade-in"
            style={{
              width: '100%',
              maxWidth: 1120,
              alignSelf: 'center',
              zIndex: 1,
            }}
          >
            {children}
          </View>
        </View>
      </View>
    );
  }

  // Mobile-First View
  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
      <View className="flex-1 justify-between">
        <View className="flex-1 min-w-0">{children}</View>

        {/* Elevated 5-Tab Bottom Navigation Bar */}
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
            onPress={() => router.replace('/')}
            className="flex-1 min-w-0 items-center gap-1 py-1"
          >
            <Home
              size={20}
              color={activeTab === 'home' ? '#005552' : '#67635C'}
              strokeWidth={activeTab === 'home' ? 2.2 : 1.8}
            />
            <Text
              numberOfLines={1}
              className={`font-label text-[10px] ${
                activeTab === 'home' ? 'text-primary' : 'text-ink-2'
              }`}
            >
              Home
            </Text>
          </Pressable>

          <Pressable
            onPress={() => router.push('/shelf')}
            className="flex-1 min-w-0 items-center gap-1 py-1"
          >
            <BookMarked
              size={20}
              color={activeTab === 'shelf' ? '#005552' : '#67635C'}
              strokeWidth={activeTab === 'shelf' ? 2.2 : 1.8}
            />
            <Text
              numberOfLines={1}
              className={`font-label text-[10px] ${
                activeTab === 'shelf' ? 'text-primary' : 'text-ink-2'
              }`}
            >
              Shelf
            </Text>
          </Pressable>

          <View className="flex-row items-end gap-2 -mt-7 px-1 shrink-0">
            <Animated.View style={talkPressStyle} className="items-center gap-0.5">
              <Pressable
                onPress={handleMic}
                onPressIn={() => {
                  if (!reduced) {
                    talkScale.value = withTiming(0.94, { duration: 90 });
                  }
                }}
                onPressOut={() => {
                  if (!reduced) {
                    talkScale.value = withSpring(1, {
                      dampingRatio: 0.85,
                      duration: 200,
                    });
                  }
                }}
                accessibilityLabel="Start classic push-to-talk turn"
                className="w-14 h-14 rounded-full bg-terracotta border-4 border-background items-center justify-center active:opacity-90"
                style={{
                  shadowColor: '#172726',
                  shadowOpacity: 0.18,
                  shadowRadius: 10,
                  shadowOffset: { width: 0, height: 4 },
                  elevation: 5,
                }}
              >
                <Mic size={22} color="#FFFFFF" strokeWidth={2.2} />
              </Pressable>
              <Text className="font-label text-[9px] text-terracotta">Talk</Text>
            </Animated.View>

            <View className="items-center gap-0.5">
              <View
                style={{
                  width: 56,
                  height: 56,
                  alignItems: 'center',
                  justifyContent: 'center',
                  position: 'relative',
                }}
              >
                {/* Calm idle Mockingjay signal ring (muted gold) */}
                <Animated.View
                  pointerEvents="none"
                  style={[
                    idleRingStyle,
                    {
                      position: 'absolute',
                      width: 56,
                      height: 56,
                      borderRadius: 28,
                      borderWidth: 1.5,
                      borderColor: '#DEAD55',
                    },
                  ]}
                />
                {/* Tap bloom ring 1: muted gold */}
                <Animated.View
                  pointerEvents="none"
                  style={[
                    tapGoldStyle,
                    {
                      position: 'absolute',
                      width: 56,
                      height: 56,
                      borderRadius: 28,
                      borderWidth: 2,
                      borderColor: '#DEAD55',
                    },
                  ]}
                />
                {/* Tap bloom ring 2: forest teal echo */}
                <Animated.View
                  pointerEvents="none"
                  style={[
                    tapTealStyle,
                    {
                      position: 'absolute',
                      width: 56,
                      height: 56,
                      borderRadius: 28,
                      borderWidth: 2,
                      borderColor: '#005552',
                    },
                  ]}
                />
                <Animated.View style={livePressStyle}>
                  <Pressable
                    onPress={handleLivePress}
                    accessibilityLabel="Start live voice chat"
                    className="w-14 h-14 rounded-full bg-primary border-4 border-background items-center justify-center active:opacity-90"
                    style={{
                      shadowColor: '#172726',
                      shadowOpacity: 0.18,
                      shadowRadius: 10,
                      shadowOffset: { width: 0, height: 4 },
                      elevation: 5,
                    }}
                  >
                    <AudioWaveform size={22} color="#FFFCF6" strokeWidth={2.2} />
                  </Pressable>
                </Animated.View>
              </View>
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

      <Modal
        visible={liveMorphVisible}
        transparent
        animationType="none"
        statusBarTranslucent
        onRequestClose={() => {
          setLiveMorphVisible(false);
          launchingLiveRef.current = false;
        }}
      >
        <LiveToSongbirdOverlay
          visible={liveMorphVisible}
          onComplete={handleLiveMorphComplete}
        />
      </Modal>
    </SafeAreaView>
  );
}
