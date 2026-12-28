import { Pin, Star } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
  Pressable,
  PressableProps,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  ReduceMotion,
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

export const EASE_OUT_EDITORIAL = Easing.bezier(0.23, 1, 0.32, 1);

interface EditorialPressProps extends PressableProps {
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  className?: string;
  scaleTo?: number;
  children: React.ReactNode;
}

/**
 * Tactile editorial press feedback (scale 0.97 on press-in, 120ms ease-out).
 */
export function EditorialPress({
  style,
  containerStyle,
  className,
  scaleTo = 0.97,
  onPressIn,
  onPressOut,
  children,
  ...rest
}: EditorialPressProps) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  const flat = StyleSheet.flatten([containerStyle, style]);
  const outerLayoutStyle: ViewStyle | undefined =
    flat &&
    (flat.flex !== undefined ||
      flat.flexGrow !== undefined ||
      flat.minWidth !== undefined ||
      flat.maxWidth !== undefined)
      ? {
          flex: flat.flex,
          flexGrow: flat.flexGrow,
          minWidth: flat.minWidth,
          maxWidth: flat.maxWidth,
        }
      : undefined;

  return (
    <Animated.View style={[animStyle, outerLayoutStyle]}>
      <Pressable
        className={className}
        style={style}
        onPressIn={(e) => {
          if (!reduced) {
            scale.set(
              withTiming(scaleTo, {
                duration: 110,
                easing: EASE_OUT_EDITORIAL,
                reduceMotion: ReduceMotion.System,
              })
            );
          }
          onPressIn?.(e);
        }}
        onPressOut={(e) => {
          if (!reduced) {
            scale.set(
              withSpring(1, {
                duration: 240,
                dampingRatio: 0.85,
                reduceMotion: ReduceMotion.System,
              })
            );
          }
          onPressOut?.(e);
        }}
        {...rest}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

interface StaggeredEntranceProps {
  delay?: number;
  offsetY?: number;
  style?: StyleProp<ViewStyle>;
  className?: string;
  children: React.ReactNode;
}

/**
 * Calm editorial entrance animation: subtle translateY + scale(0.98) + opacity fade.
 * Never starts from scale(0) and respects system reduced-motion settings.
 */
export function StaggeredEntrance({
  delay = 0,
  offsetY = 14,
  style,
  className,
  children,
}: StaggeredEntranceProps) {
  const reduced = useReducedMotion();
  const opacity = useSharedValue(reduced ? 1 : 0);
  const translateY = useSharedValue(reduced ? 0 : offsetY);
  const scale = useSharedValue(reduced ? 1 : 0.98);

  useEffect(() => {
    const timing = {
      duration: 280,
      easing: EASE_OUT_EDITORIAL,
      reduceMotion: ReduceMotion.System,
    };
    opacity.set(withDelay(delay, withTiming(1, timing)));
    if (!reduced) {
      translateY.set(withDelay(delay, withTiming(0, timing)));
      scale.set(withDelay(delay, withTiming(1, timing)));
    }
  }, [delay, opacity, reduced, scale, translateY]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ translateY: translateY.get() }, { scale: scale.get() }],
  }));

  return (
    <Animated.View style={[animStyle, style]} className={className}>
      {children}
    </Animated.View>
  );
}

interface SwipeableBookCardProps {
  canSwipePrev: boolean;
  canSwipeNext: boolean;
  onSwipePrev: () => void;
  onSwipeNext: () => void;
  enabled?: boolean;
  children: React.ReactNode;
}

/**
 * Mobile horizontal swipe deck for switching between active reading books.
 * Uses Gesture.Pan() on the UI thread with velocity-or-distance snap & rubber-band resistance.
 */
export function SwipeableBookCard({
  canSwipePrev,
  canSwipeNext,
  onSwipePrev,
  onSwipeNext,
  enabled = true,
  children,
}: SwipeableBookCardProps) {
  const reduced = useReducedMotion();
  const tx = useSharedValue(0);

  const pan = Gesture.Pan()
    .enabled(enabled && (canSwipePrev || canSwipeNext))
    .activeOffsetX([-14, 14])
    .failOffsetY([-12, 12])
    .onUpdate((e) => {
      let next = e.translationX;
      // Rubber-band damping at deck boundaries
      if ((next > 0 && !canSwipePrev) || (next < 0 && !canSwipeNext)) {
        next *= 0.28;
      } else if (next > 160) {
        next = 160 + (next - 160) * 0.25;
      } else if (next < -160) {
        next = -160 + (next + 160) * 0.25;
      }
      tx.set(next);
    })
    .onEnd((e) => {
      const shouldNext =
        canSwipeNext && (e.translationX < -72 || e.velocityX < -450);
      const shouldPrev =
        canSwipePrev && (e.translationX > 72 || e.velocityX > 450);

      if (shouldNext) {
        tx.set(
          withSequence(
            withTiming(-28, { duration: 90, easing: EASE_OUT_EDITORIAL }),
            withSpring(0, {
              duration: 320,
              dampingRatio: 0.85,
              reduceMotion: ReduceMotion.System,
            })
          )
        );
        scheduleOnRN(onSwipeNext);
      } else if (shouldPrev) {
        tx.set(
          withSequence(
            withTiming(28, { duration: 90, easing: EASE_OUT_EDITORIAL }),
            withSpring(0, {
              duration: 320,
              dampingRatio: 0.85,
              reduceMotion: ReduceMotion.System,
            })
          )
        );
        scheduleOnRN(onSwipePrev);
      } else {
        tx.set(
          withSpring(0, {
            duration: 300,
            dampingRatio: 0.85,
            velocity: e.velocityX,
            reduceMotion: ReduceMotion.System,
          })
        );
      }
    });

  const animStyle = useAnimatedStyle(() => {
    const val = tx.get();
    const rot = reduced ? 0 : (val / 160) * 2.4;
    return {
      transform: [{ translateX: val }, { rotateZ: `${rot}deg` }],
    };
  });

  if (!enabled) {
    return <View>{children}</View>;
  }

  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={animStyle}>{children}</Animated.View>
    </GestureDetector>
  );
}

interface AnimatedProgressBarProps {
  progress: number; // 0..1
  trackColor?: string;
  fillColor?: string;
  height?: number;
}

/**
 * UI-thread animated horizontal progress bar using translateX / scaleX-safe absolute fill.
 */
export function AnimatedProgressBar({
  progress,
  trackColor = '#E7E0D5',
  fillColor = '#005552',
  height = 8,
}: AnimatedProgressBarProps) {
  const clamped = Math.max(0, Math.min(1, progress));
  const widthSv = useSharedValue(0);
  const trackW = useSharedValue(0);

  useEffect(() => {
    if (trackW.get() > 0) {
      widthSv.set(
        withTiming(trackW.get() * clamped, {
          duration: 360,
          easing: EASE_OUT_EDITORIAL,
          reduceMotion: ReduceMotion.System,
        })
      );
    }
  }, [clamped, trackW, widthSv]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    trackW.set(w);
    widthSv.set(
      withTiming(w * clamped, {
        duration: 360,
        easing: EASE_OUT_EDITORIAL,
        reduceMotion: ReduceMotion.System,
      })
    );
  };

  const fillStyle = useAnimatedStyle(() => ({
    width: widthSv.get(),
  }));

  return (
    <View
      onLayout={handleLayout}
      style={{
        height,
        backgroundColor: trackColor,
        borderRadius: 999,
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      <Animated.View
        style={[
          fillStyle,
          {
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            backgroundColor: fillColor,
            borderRadius: 999,
          },
        ]}
      />
    </View>
  );
}

interface StarItemProps {
  index: number;
  filled: boolean;
  halfFilled: boolean;
  size: number;
  onPress: (val: number) => void;
}

function StarItem({ index, filled, halfFilled, size, onPress }: StarItemProps) {
  const reduced = useReducedMotion();
  const pop = useSharedValue(1);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pop.get() }],
  }));

  return (
    <Pressable
      hitSlop={6}
      accessibilityLabel={`Rate ${index} out of 5 stars`}
      onPress={() => {
        if (!reduced) {
          pop.set(
            withSequence(
              withTiming(0.88, { duration: 70, easing: EASE_OUT_EDITORIAL }),
              withSpring(1.16, { duration: 180, dampingRatio: 0.65 }),
              withSpring(1, { duration: 220, dampingRatio: 0.85 })
            )
          );
        }
        onPress(index);
      }}
    >
      <Animated.View style={animStyle}>
        <Star
          size={size}
          color={filled || halfFilled ? '#DEAD55' : '#DFD9D0'}
          fill={filled ? '#DEAD55' : halfFilled ? '#F3DEA9' : 'transparent'}
          strokeWidth={1.8}
        />
      </Animated.View>
    </Pressable>
  );
}

interface AnimatedStarRatingProps {
  value: number | null | undefined;
  onChange: (next: number) => void;
  size?: number;
}

/**
 * Interactive 5-star editorial rating picker with spring pop feedback.
 */
export function AnimatedStarRating({
  value,
  onChange,
  size = 24,
}: AnimatedStarRatingProps) {
  const current = value ?? 0;
  return (
    <View className="flex-row items-center gap-1.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <StarItem
          key={i}
          index={i}
          filled={current >= i}
          halfFilled={current >= i - 0.5 && current < i}
          size={size}
          onPress={onChange}
        />
      ))}
    </View>
  );
}

export interface FloatingAmbientOrbProps {
  color: string;
  size?: number;
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  opacity?: number;
  duration?: number;
}

/**
 * Soft drifting ambient orb for atmospheric depth on native mobile.
 */
export function FloatingAmbientOrb({
  color,
  size = 220,
  top,
  bottom,
  left,
  right,
  opacity = 0.2,
  duration = 4800,
}: FloatingAmbientOrbProps) {
  const reduced = useReducedMotion();
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const sc = useSharedValue(1);

  useEffect(() => {
    if (reduced) return;
    const ease = Easing.inOut(Easing.ease);
    tx.set(
      withRepeat(
        withSequence(
          withTiming(10, { duration, easing: ease }),
          withTiming(-10, { duration, easing: ease })
        ),
        -1,
        true
      )
    );
    ty.set(
      withRepeat(
        withSequence(
          withTiming(-12, { duration: Math.round(duration * 1.18), easing: ease }),
          withTiming(12, { duration: Math.round(duration * 1.18), easing: ease })
        ),
        -1,
        true
      )
    );
    sc.set(
      withRepeat(
        withSequence(
          withTiming(1.07, { duration: Math.round(duration * 0.92), easing: ease }),
          withTiming(0.95, { duration: Math.round(duration * 0.92), easing: ease })
        ),
        -1,
        true
      )
    );
  }, [duration, reduced, sc, tx, ty]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.get() },
      { translateY: ty.get() },
      { scale: sc.get() },
    ],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        animStyle,
        {
          position: 'absolute',
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
          opacity,
          top,
          bottom,
          left,
          right,
        },
      ]}
    />
  );
}

export interface AnimatedCounterProps {
  value: number;
  duration?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
  style?: StyleProp<TextStyle>;
}

/**
 * Smooth eased integer count-up animation for scores, streaks, and reading stats.
 */
export function AnimatedCounter({
  value,
  duration = 480,
  prefix = '',
  suffix = '',
  className,
  style,
}: AnimatedCounterProps) {
  const reduced = useReducedMotion();
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(0);

  useEffect(() => {
    if (reduced) {
      setDisplay(value);
      prevRef.current = value;
      return;
    }
    const from = prevRef.current;
    const to = value;
    prevRef.current = to;
    if (from === to) {
      setDisplay(to);
      return;
    }
    const start = Date.now();
    let raf = 0;
    const step = () => {
      const p = Math.min(1, (Date.now() - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(Math.round(from + (to - from) * eased));
      if (p < 1) {
        raf = requestAnimationFrame(step);
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [duration, reduced, value]);

  return (
    <Text className={className} style={style}>
      {prefix}
      {display}
      {suffix}
    </Text>
  );
}

export interface AnimatedSwitchProps {
  value: boolean;
  onValueChange: () => void;
  accessibilityLabel?: string;
}

/**
 * Spring-gliding toggle switch for Staging & Profile preferences.
 */
export function AnimatedSwitch({
  value,
  onValueChange,
  accessibilityLabel,
}: AnimatedSwitchProps) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(value ? 1 : 0);

  useEffect(() => {
    progress.set(
      reduced
        ? value
          ? 1
          : 0
        : withSpring(value ? 1 : 0, {
            damping: 18,
            stiffness: 260,
            mass: 0.7,
            reduceMotion: ReduceMotion.System,
          })
    );
  }, [progress, reduced, value]);

  const trackStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      progress.get(),
      [0, 1],
      ['#DFD9D0', '#005552']
    ),
  }));

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.get() * 18 }],
  }));

  return (
    <Pressable
      onPress={onValueChange}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value }}
      hitSlop={6}
    >
      <Animated.View
        style={[
          trackStyle,
          {
            width: 42,
            height: 24,
            borderRadius: 999,
            padding: 3,
            justifyContent: 'center',
          },
        ]}
      >
        <Animated.View
          style={[
            thumbStyle,
            {
              width: 18,
              height: 18,
              borderRadius: 9,
              backgroundColor: '#FFFCF6',
              shadowColor: '#172726',
              shadowOpacity: 0.16,
              shadowRadius: 3,
              shadowOffset: { width: 0, height: 1 },
            },
          ]}
        />
      </Animated.View>
    </Pressable>
  );
}

export interface PinPopButtonProps {
  pinned: boolean;
  onPress: () => void;
}

/**
 * Tactile rotating pin-pop button for Staging Area thought cards.
 */
export function PinPopButton({ pinned, onPress }: PinPopButtonProps) {
  const reduced = useReducedMotion();
  const pop = useSharedValue(1);
  const tilt = useSharedValue(pinned ? -16 : 0);

  useEffect(() => {
    if (reduced) {
      tilt.set(pinned ? -16 : 0);
      return;
    }
    tilt.set(
      withSpring(pinned ? -16 : 0, {
        damping: 14,
        stiffness: 240,
        reduceMotion: ReduceMotion.System,
      })
    );
    pop.set(
      withSequence(
        withTiming(0.84, { duration: 70, easing: EASE_OUT_EDITORIAL }),
        withSpring(1.22, { duration: 180, dampingRatio: 0.58 }),
        withSpring(1, { duration: 220, dampingRatio: 0.85 })
      )
    );
  }, [pinned, pop, reduced, tilt]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pop.get() }, { rotateZ: `${tilt.get()}deg` }],
  }));

  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={pinned ? 'Unpin note' : 'Pin note verbatim'}
      hitSlop={8}
    >
      <Animated.View style={animStyle}>
        <Pin
          size={18}
          color={pinned ? '#B84E1E' : '#757069'}
          fill={pinned ? '#B84E1E' : 'transparent'}
          strokeWidth={1.9}
        />
      </Animated.View>
    </Pressable>
  );
}
