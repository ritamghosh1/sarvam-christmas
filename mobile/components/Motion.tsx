import { Star } from 'lucide-react-native';
import React, { useEffect } from 'react';
import {
  LayoutChangeEvent,
  Platform,
  Pressable,
  PressableProps,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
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

  // On web, NativeWind v4 does not apply className styling reliably to Animated.View,
  // which previously hid button backgrounds/borders and broke flex: 1 segmented rows.
  if (Platform.OS === 'web') {
    return (
      <Pressable
        className={`${className ?? ''} web-btn`.trim()}
        style={[containerStyle, style]}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        {...rest}
      >
        {children}
      </Pressable>
    );
  }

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
