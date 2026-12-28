import { Star } from 'lucide-react-native';
import React from 'react';
import {
  Pressable,
  PressableProps,
  StyleProp,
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
