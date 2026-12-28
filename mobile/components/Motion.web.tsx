import { Pin, Star } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import {
  Pressable,
  PressableProps,
  StyleProp,
  Text,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { Easing } from 'react-native-reanimated';

export const EASE_OUT_EDITORIAL = Easing.bezier(0.23, 1, 0.32, 1);

interface EditorialPressProps extends PressableProps {
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  className?: string;
  scaleTo?: number;
  children: React.ReactNode;
}

/**
 * Web-optimized press wrapper (automatically resolved by Metro for Web builds).
 * Uses GPU-composited CSS `.web-btn` transitions instead of wrapping NativeWind classes
 * inside Reanimated `Animated.View` (which previously caused broken borders/backgrounds).
 */
export function EditorialPress({
  style,
  containerStyle,
  className,
  onPressIn,
  onPressOut,
  children,
  ...rest
}: EditorialPressProps) {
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

interface StaggeredEntranceProps {
  delay?: number;
  offsetY?: number;
  style?: StyleProp<ViewStyle>;
  className?: string;
  children: React.ReactNode;
}

export function StaggeredEntrance({
  delay = 0,
  style,
  className,
  children,
}: StaggeredEntranceProps) {
  return (
    <View
      className={`${className ?? ''} web-fade-in`.trim()}
      style={[
        style,
        delay > 0 ? ({ animationDelay: `${delay}ms` } as object) : undefined,
      ]}
    >
      {children}
    </View>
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
 * On web, book switching uses the dropdown pill & pagination dots rather than touch-pan gestures.
 */
export function SwipeableBookCard({ children }: SwipeableBookCardProps) {
  return <View>{children}</View>;
}

interface AnimatedProgressBarProps {
  progress: number;
  trackColor?: string;
  fillColor?: string;
  height?: number;
}

export function AnimatedProgressBar({
  progress,
  trackColor = '#E7E0D5',
  fillColor = '#005552',
  height = 8,
}: AnimatedProgressBarProps) {
  const clamped = Math.max(0, Math.min(1, progress));
  return (
    <View
      style={{
        height,
        backgroundColor: trackColor,
        borderRadius: 999,
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      <View
        style={
          {
            position: 'absolute',
            left: 0,
            top: 0,
            bottom: 0,
            width: `${(clamped * 100).toFixed(1)}%`,
            backgroundColor: fillColor,
            borderRadius: 999,
            transition: 'width 360ms cubic-bezier(0.22, 1, 0.36, 1)',
          } as object
        }
      />
    </View>
  );
}

interface AnimatedStarRatingProps {
  value: number | null | undefined;
  onChange: (next: number) => void;
  size?: number;
}

export function AnimatedStarRating({
  value,
  onChange,
  size = 24,
}: AnimatedStarRatingProps) {
  const current = value ?? 0;
  return (
    <View className="flex-row items-center gap-1.5">
      {[1, 2, 3, 4, 5].map((i) => {
        const filled = current >= i;
        const halfFilled = current >= i - 0.5 && current < i;
        return (
          <Pressable
            key={i}
            hitSlop={6}
            className="web-btn"
            accessibilityLabel={`Rate ${i} out of 5 stars`}
            onPress={() => onChange(i)}
          >
            <Star
              size={size}
              color={filled || halfFilled ? '#DEAD55' : '#DFD9D0'}
              fill={filled ? '#DEAD55' : halfFilled ? '#F3DEA9' : 'transparent'}
              strokeWidth={1.8}
            />
          </Pressable>
        );
      })}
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

export function FloatingAmbientOrb({
  color,
  size = 260,
  top,
  bottom,
  left,
  right,
  opacity = 0.22,
  duration = 15000,
}: FloatingAmbientOrbProps) {
  return (
    <View
      pointerEvents="none"
      className="web-orb-a"
      style={
        {
          position: 'absolute',
          width: size,
          height: size,
          borderRadius: 999,
          backgroundColor: color,
          opacity,
          top,
          bottom,
          left,
          right,
          filter: 'blur(72px)',
          animationDuration: `${duration}ms`,
        } as object
      }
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

export function AnimatedCounter({
  value,
  duration = 480,
  prefix = '',
  suffix = '',
  className,
  style,
}: AnimatedCounterProps) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(0);

  useEffect(() => {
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
  }, [duration, value]);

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

export function AnimatedSwitch({
  value,
  onValueChange,
  accessibilityLabel,
}: AnimatedSwitchProps) {
  return (
    <Pressable
      onPress={onValueChange}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value }}
      className="web-btn"
      hitSlop={6}
    >
      <View
        style={
          {
            width: 42,
            height: 24,
            borderRadius: 999,
            padding: 3,
            backgroundColor: value ? '#005552' : '#DFD9D0',
            justifyContent: 'center',
            transition: 'background-color 180ms ease',
          } as object
        }
      >
        <View
          style={
            {
              width: 18,
              height: 18,
              borderRadius: 9,
              backgroundColor: '#FFFCF6',
              transform: [{ translateX: value ? 18 : 0 }],
              boxShadow: '0 1px 4px rgba(23, 39, 38, 0.20)',
              transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
            } as object
          }
        />
      </View>
    </Pressable>
  );
}

export interface PinPopButtonProps {
  pinned: boolean;
  onPress: () => void;
}

export function PinPopButton({ pinned, onPress }: PinPopButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={pinned ? 'Unpin note' : 'Pin note verbatim'}
      hitSlop={8}
      className="web-btn"
      style={
        {
          transform: [{ rotate: pinned ? '-16deg' : '0deg' }, { scale: pinned ? 1.1 : 1 }],
          transition: 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
        } as object
      }
    >
      <Pin
        size={18}
        color={pinned ? '#B84E1E' : '#757069'}
        fill={pinned ? '#B84E1E' : 'transparent'}
        strokeWidth={1.9}
      />
    </Pressable>
  );
}
