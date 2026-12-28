import { ArrowRight, Eye, EyeOff, Sparkles } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  LayoutChangeEvent,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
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
import { EASE_OUT_EDITORIAL, EditorialPress } from './Motion';

export interface AuthScreenProps {
  authMode: 'login' | 'register';
  onChangeMode: (mode: 'login' | 'register') => void;
  displayName: string;
  onChangeDisplayName: (v: string) => void;
  email: string;
  onChangeEmail: (v: string) => void;
  password: string;
  onChangePassword: (v: string) => void;
  showPassword: boolean;
  onTogglePassword: () => void;
  signingIn: boolean;
  canSubmit: boolean;
  error: string | null;
  onSubmit: () => void;
}

/**
 * Pure Native Mobile Auth Screen (iOS / Android).
 * Desktop split showcase, marquee, and pointer FX live cleanly in `AuthScreen.web.tsx`.
 * Uses static input border colors on native to avoid the TextInput focus-loop bug.
 */
export function AuthScreen({
  authMode,
  onChangeMode,
  displayName,
  onChangeDisplayName,
  email,
  onChangeEmail,
  password,
  onChangePassword,
  showPassword,
  onTogglePassword,
  signingIn,
  canSubmit,
  error,
  onSubmit,
}: AuthScreenProps) {
  const reduced = useReducedMotion();
  const [trackWidth, setTrackWidth] = useState(0);

  const breath = useSharedValue(1);
  const thumbX = useSharedValue(0);
  const shakeX = useSharedValue(0);
  const nameOpacity = useSharedValue(authMode === 'register' ? 1 : 0);
  const nameShift = useSharedValue(authMode === 'register' ? 0 : -8);
  const copyOpacity = useSharedValue(1);
  const cardOpacity = useSharedValue(reduced ? 1 : 0);
  const cardY = useSharedValue(reduced ? 0 : 18);

  useEffect(() => {
    if (reduced) return;
    breath.set(
      withRepeat(
        withSequence(
          withTiming(1.05, { duration: 1600, easing: Easing.inOut(Easing.ease) }),
          withTiming(1, { duration: 1600, easing: Easing.inOut(Easing.ease) })
        ),
        -1,
        true
      )
    );
    cardOpacity.set(
      withDelay(80, withTiming(1, { duration: 380, easing: EASE_OUT_EDITORIAL }))
    );
    cardY.set(
      withDelay(80, withTiming(0, { duration: 380, easing: EASE_OUT_EDITORIAL }))
    );
  }, [breath, cardOpacity, cardY, reduced]);

  useEffect(() => {
    const target = authMode === 'register' && trackWidth > 0 ? (trackWidth - 8) / 2 : 0;
    thumbX.set(
      reduced
        ? target
        : withSpring(target, {
            damping: 20,
            stiffness: 220,
            mass: 0.8,
            reduceMotion: ReduceMotion.System,
          })
    );
    nameOpacity.set(
      withTiming(authMode === 'register' ? 1 : 0, {
        duration: 220,
        easing: EASE_OUT_EDITORIAL,
      })
    );
    nameShift.set(
      withTiming(authMode === 'register' ? 0 : -8, {
        duration: 220,
        easing: EASE_OUT_EDITORIAL,
      })
    );
    copyOpacity.set(0.3);
    copyOpacity.set(withTiming(1, { duration: 240, easing: EASE_OUT_EDITORIAL }));
  }, [authMode, copyOpacity, nameOpacity, nameShift, reduced, thumbX, trackWidth]);

  useEffect(() => {
    if (!error || reduced) return;
    shakeX.set(
      withSequence(
        withTiming(-7, { duration: 55 }),
        withTiming(6, { duration: 55 }),
        withTiming(-4, { duration: 55 }),
        withTiming(3, { duration: 55 }),
        withTiming(0, { duration: 55 })
      )
    );
  }, [error, reduced, shakeX]);

  const emblemStyle = useAnimatedStyle(() => ({
    transform: [{ scale: breath.get() }],
  }));
  const cardStyle = useAnimatedStyle(() => ({
    opacity: cardOpacity.get(),
    transform: [{ translateY: cardY.get() }, { translateX: shakeX.get() }],
  }));
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: thumbX.get() }],
  }));
  const nameStyle = useAnimatedStyle(() => ({
    opacity: nameOpacity.get(),
    transform: [{ translateY: nameShift.get() }],
  }));
  const copyStyle = useAnimatedStyle(() => ({
    opacity: copyOpacity.get(),
  }));

  const handleTrackLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    setTrackWidth(w);
    if (authMode === 'register') {
      thumbX.set((w - 8) / 2);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          className="flex-1"
          contentContainerClassName="flex-grow justify-center px-gutter-lg py-gutter-xl gap-gutter-lg"
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
          showsVerticalScrollIndicator={false}
        >
          {/* Mobile Brand Header (Concept C) */}
          <View className="gap-gutter-md">
            <View className="flex-row items-center gap-gutter-sm">
              <Animated.View style={emblemStyle}>
                <Image
                  source={require('../assets/logo-mark.png')}
                  style={{ width: 44, height: 44, borderRadius: 22 }}
                  accessibilityLabel="Theia logo"
                />
              </Animated.View>
              <View className="flex-1 min-w-0">
                <Text className="font-headline text-headline-md text-ink">
                  Theia
                </Text>
                <Text className="font-mono text-[10px] tracking-[1px] text-muted uppercase">
                  Reading Companion
                </Text>
              </View>
            </View>

            <View
              style={{
                width: 48,
                height: 2.5,
                backgroundColor: '#DEAD55',
                borderRadius: 999,
              }}
            />
            <Text className="font-headline text-display-lg-mobile text-ink leading-[34px]">
              Remember every chapter in your own voice.
            </Text>
            <Text className="font-body text-body-md text-ink-2">
              Capture thoughts in English, Bengali, Hindi, or any Indian language—with spoiler-free recaps and grounded reviews.
            </Text>
          </View>

          {/* Native Auth Card */}
          <Animated.View
            style={[
              cardStyle,
              {
                shadowColor: '#004340',
                shadowOpacity: 0.08,
                shadowRadius: 20,
                shadowOffset: { width: 0, height: 8 },
                elevation: 3,
              },
            ]}
            className="bg-surface border border-line rounded-xl p-gutter-xl gap-gutter-md w-full"
          >
            <Animated.View style={copyStyle} className="gap-1">
              <View className="flex-row items-center gap-2">
                <Text className="font-headline text-headline-md text-ink">
                  {authMode === 'login' ? 'Welcome back' : 'Create your desk'}
                </Text>
                {authMode === 'register' && (
                  <View className="px-2 py-0.5 rounded-full bg-primary-soft border border-primary/20">
                    <Text className="font-mono-bold text-[9px] text-primary uppercase">
                      New
                    </Text>
                  </View>
                )}
              </View>
              <Text className="font-body text-body-sm text-ink-2">
                {authMode === 'login'
                  ? 'Sign in to jump straight back to your Reading Desk.'
                  : 'Next, you will pick your language, genres, and opening shelf.'}
              </Text>
            </Animated.View>

            {/* Sliding Segmented Control */}
            <View
              onLayout={handleTrackLayout}
              className="flex-row bg-surface-2 rounded-lg p-1 border border-line"
              style={{ position: 'relative' }}
            >
              {trackWidth > 0 && (
                <Animated.View
                  pointerEvents="none"
                  style={[
                    thumbStyle,
                    {
                      position: 'absolute',
                      top: 4,
                      left: 4,
                      bottom: 4,
                      width: (trackWidth - 8) / 2,
                      borderRadius: 6,
                      backgroundColor: '#FFFCF6',
                      borderWidth: 1,
                      borderColor: 'rgba(0, 85, 82, 0.16)',
                    },
                  ]}
                />
              )}
              <Pressable
                onPress={() => onChangeMode('login')}
                accessibilityRole="tab"
                accessibilityState={{ selected: authMode === 'login' }}
                className="flex-1 py-2.5 rounded-md items-center justify-center"
                style={{ zIndex: 1 }}
              >
                <Text
                  className={`font-label text-label-md ${
                    authMode === 'login' ? 'text-primary' : 'text-ink-2'
                  }`}
                >
                  Sign In
                </Text>
              </Pressable>
              <Pressable
                onPress={() => onChangeMode('register')}
                accessibilityRole="tab"
                accessibilityState={{ selected: authMode === 'register' }}
                className="flex-1 py-2.5 rounded-md items-center justify-center"
                style={{ zIndex: 1 }}
              >
                <Text
                  className={`font-label text-label-md ${
                    authMode === 'register' ? 'text-primary' : 'text-ink-2'
                  }`}
                >
                  Create Account
                </Text>
              </Pressable>
            </View>

            {authMode === 'register' && (
              <Animated.View style={nameStyle} className="gap-1.5">
                <Text className="font-mono-bold text-[10px] tracking-[0.8px] text-muted uppercase">
                  Name
                </Text>
                <View
                  className="border rounded-md px-gutter-md"
                  style={{ borderColor: '#DFD9D0', backgroundColor: '#FAF4EB' }}
                >
                  <TextInput
                    value={displayName}
                    onChangeText={onChangeDisplayName}
                    placeholder="Your name"
                    placeholderTextColor="#67635C"
                    autoCapitalize="words"
                    className="font-body text-body-md text-ink py-3"
                  />
                </View>
              </Animated.View>
            )}

            <View className="gap-1.5">
              <Text className="font-mono-bold text-[10px] tracking-[0.8px] text-muted uppercase">
                Email
              </Text>
              <View
                className="border rounded-md px-gutter-md"
                style={{ borderColor: '#DFD9D0', backgroundColor: '#FAF4EB' }}
              >
                <TextInput
                  value={email}
                  onChangeText={onChangeEmail}
                  placeholder="you@example.com"
                  placeholderTextColor="#67635C"
                  autoCapitalize="none"
                  keyboardType="email-address"
                  className="font-body text-body-md text-ink py-3"
                />
              </View>
            </View>

            <View className="gap-1.5">
              <Text className="font-mono-bold text-[10px] tracking-[0.8px] text-muted uppercase">
                Password
              </Text>
              <View
                className="flex-row items-center border rounded-md px-gutter-md"
                style={{ borderColor: '#DFD9D0', backgroundColor: '#FAF4EB' }}
              >
                <TextInput
                  value={password}
                  onChangeText={onChangePassword}
                  placeholder={
                    authMode === 'register'
                      ? 'At least 6 characters'
                      : 'Enter password'
                  }
                  placeholderTextColor="#67635C"
                  secureTextEntry={!showPassword}
                  onSubmitEditing={onSubmit}
                  className="flex-1 font-body text-body-md text-ink py-3"
                />
                <Pressable onPress={onTogglePassword} hitSlop={8} className="pl-2 py-2">
                  {showPassword ? (
                    <EyeOff size={17} color="#67635C" />
                  ) : (
                    <Eye size={17} color="#67635C" />
                  )}
                </Pressable>
              </View>
            </View>

            {error && (
              <View className="bg-terracotta-soft border border-terracotta/30 rounded-md px-gutter-md py-2.5">
                <Text className="font-body text-body-sm text-on-terracotta-soft">
                  {error}
                </Text>
              </View>
            )}

            <EditorialPress
              onPress={onSubmit}
              disabled={!canSubmit}
              className={`py-3.5 rounded-md flex-row items-center justify-center gap-2 ${
                canSubmit ? 'bg-primary' : 'bg-line'
              }`}
            >
              {signingIn ? (
                <ActivityIndicator color="#FFFCF6" />
              ) : (
                <>
                  <Text
                    className={`font-label text-label-lg ${
                      canSubmit ? 'text-on-primary' : 'text-muted'
                    }`}
                  >
                    {authMode === 'register' ? 'Continue to Setup' : 'Sign In'}
                  </Text>
                  <ArrowRight
                    size={16}
                    color={canSubmit ? '#FFFCF6' : '#67635C'}
                    strokeWidth={2.2}
                  />
                </>
              )}
            </EditorialPress>

            <View className="flex-row items-center justify-center gap-1.5 pt-1">
              <Sparkles size={12} color="#B84E1E" />
              <Text className="font-body text-[12px] text-muted text-center">
                {authMode === 'login'
                  ? 'Returning readers land straight on your desk'
                  : 'Quick 3-step setup right after account creation'}
              </Text>
            </View>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
