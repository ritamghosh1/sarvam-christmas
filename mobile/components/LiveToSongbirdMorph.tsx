import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  interpolate,
  interpolateColor,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Line, Path, Polygon, Rect } from 'react-native-svg';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedLine = Animated.createAnimatedComponent(Line);
const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedPolygon = Animated.createAnimatedComponent(Polygon);
const AnimatedRect = Animated.createAnimatedComponent(Rect);

const RING_RADIUS = 36;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS; // ~226.2

interface LiveToSongbirdOverlayProps {
  visible: boolean;
  onComplete: () => void;
}

/**
 * Full-screen Hearth editorial morph overlay for the Live voice button:
 * Forest-teal waveform circle -> lifts to center and deepens to Concept C ink
 * (#182827) as the 5 waveform bars fold away, a gilded circular pin ring draws
 * around an original stylized songbird-and-arrow emblem, and a whisper caption
 * fades in before entering `/live`.
 */
export function LiveToSongbirdOverlay({
  visible,
  onComplete,
}: LiveToSongbirdOverlayProps) {
  const reduced = useReducedMotion();
  const backdrop = useSharedValue(0);
  const heroScale = useSharedValue(0.58);
  const heroY = useSharedValue(180);
  const morph = useSharedValue(0); // 0 = waveform bars, 1 = gilded songbird pin
  const ring = useSharedValue(0);
  const birdDraw = useSharedValue(0);
  const arrowDraw = useSharedValue(0);
  const glint = useSharedValue(0);
  const caption = useSharedValue(0);

  useEffect(() => {
    if (!visible) {
      backdrop.value = 0;
      heroScale.value = 0.58;
      heroY.value = 180;
      morph.value = 0;
      ring.value = 0;
      birdDraw.value = 0;
      arrowDraw.value = 0;
      glint.value = 0;
      caption.value = 0;
      return;
    }

    if (reduced) {
      onComplete();
      return;
    }

    const easeOut = Easing.bezier(0.22, 1, 0.36, 1);

    // 1. Warm paper veil rises & teal Live circle lifts cleanly to center
    backdrop.value = withTiming(1, {
      duration: 220,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
    heroY.value = withSpring(0, { damping: 18, stiffness: 170, mass: 0.9 });
    heroScale.value = withSequence(
      withTiming(0.86, { duration: 85, easing: Easing.out(Easing.quad) }),
      withSpring(1.06, { damping: 12, stiffness: 210 }),
      withTiming(1, { duration: 150, easing: Easing.out(Easing.quad) })
    );

    // 2. Concentric echo rings
    ring.value = withDelay(
      60,
      withTiming(1, { duration: 580, easing: Easing.out(Easing.cubic) })
    );

    // 3. Waveform bars fold away & outer pin ring draws in
    morph.value = withDelay(
      90,
      withTiming(1, { duration: 420, easing: easeOut })
    );

    // 4. Stylized songbird silhouette unfurls inside the pin ring
    birdDraw.value = withDelay(
      180,
      withTiming(1, { duration: 360, easing: easeOut })
    );

    // 5. Slender diagonal arrow draws sharply across the lower chord
    arrowDraw.value = withDelay(
      310,
      withTiming(1, { duration: 290, easing: easeOut })
    );

    // 6. Warm gold sheen & whisper caption
    glint.value = withDelay(
      460,
      withTiming(1, { duration: 320, easing: Easing.out(Easing.cubic) })
    );
    caption.value = withDelay(
      360,
      withTiming(1, { duration: 220, easing: Easing.out(Easing.cubic) })
    );

    const timer = setTimeout(() => {
      onComplete();
    }, 860);

    return () => clearTimeout(timer);
  }, [
    visible,
    reduced,
    backdrop,
    heroScale,
    heroY,
    morph,
    ring,
    birdDraw,
    arrowDraw,
    glint,
    caption,
    onComplete,
  ]);

  // ── Container & Badge Styles ────────────────────────────────────────────────
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdrop.value,
  }));

  const heroWrapStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: heroY.value }, { scale: heroScale.value }],
  }));

  const badgeColorStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      morph.value,
      [0, 0.55, 1],
      ['#005552', '#0D3C3A', '#182827']
    ),
  }));

  const goldHaloStyle = useAnimatedStyle(() => ({
    opacity: interpolate(ring.value, [0, 0.22, 1], [0, 0.42, 0]),
    transform: [{ scale: interpolate(ring.value, [0, 1], [0.85, 2.25]) }],
    borderColor: '#DEAD55',
  }));

  const tealHaloStyle = useAnimatedStyle(() => ({
    opacity: interpolate(ring.value, [0, 0.36, 1], [0, 0.24, 0]),
    transform: [{ scale: interpolate(ring.value, [0, 1], [0.78, 1.72]) }],
    borderColor: '#005552',
  }));

  const birdGroupStyle = useAnimatedStyle(() => ({
    opacity: interpolate(birdDraw.value, [0, 0.25, 1], [0, 0.9, 1]),
    transform: [
      { scale: interpolate(birdDraw.value, [0, 1], [0.72, 1]) },
      { translateY: interpolate(birdDraw.value, [0, 1], [8, 0]) },
    ],
  }));

  const captionStyle = useAnimatedStyle(() => ({
    opacity: caption.value,
    transform: [{ translateY: interpolate(caption.value, [0, 1], [10, 0]) }],
  }));

  // ── 5 Waveform Bars (dissolve inward into center) ───────────────────────────
  const bar0Props = useAnimatedProps(() => {
    const t = interpolate(morph.value, [0, 0.36], [0, 1], 'clamp');
    const h = interpolate(t, [0, 1], [14, 4]);
    return { opacity: 1 - t, x: interpolate(t, [0, 1], [30, 48.2]), y: 50 - h / 2, height: h, width: 3.6, rx: 1.8 };
  });
  const bar1Props = useAnimatedProps(() => {
    const t = interpolate(morph.value, [0, 0.36], [0, 1], 'clamp');
    const h = interpolate(t, [0, 1], [28, 4]);
    return { opacity: 1 - t, x: interpolate(t, [0, 1], [39, 48.2]), y: 50 - h / 2, height: h, width: 3.6, rx: 1.8 };
  });
  const bar2Props = useAnimatedProps(() => {
    const t = interpolate(morph.value, [0, 0.36], [0, 1], 'clamp');
    const h = interpolate(t, [0, 1], [40, 4]);
    return { opacity: 1 - t, x: interpolate(t, [0, 1], [48, 48.2]), y: 50 - h / 2, height: h, width: 3.6, rx: 1.8 };
  });
  const bar3Props = useAnimatedProps(() => {
    const t = interpolate(morph.value, [0, 0.36], [0, 1], 'clamp');
    const h = interpolate(t, [0, 1], [26, 4]);
    return { opacity: 1 - t, x: interpolate(t, [0, 1], [57, 48.2]), y: 50 - h / 2, height: h, width: 3.6, rx: 1.8 };
  });
  const bar4Props = useAnimatedProps(() => {
    const t = interpolate(morph.value, [0, 0.36], [0, 1], 'clamp');
    const h = interpolate(t, [0, 1], [12, 4]);
    return { opacity: 1 - t, x: interpolate(t, [0, 1], [66, 48.2]), y: 50 - h / 2, height: h, width: 3.6, rx: 1.8 };
  });

  // ── Gilded Circular Pin Ring ────────────────────────────────────────────────
  const pinRingProps = useAnimatedProps(() => {
    const t = interpolate(morph.value, [0.16, 0.92], [0, 1], 'clamp');
    return {
      opacity: interpolate(t, [0, 0.1, 1], [0, 1, 1]),
      strokeDashoffset: interpolate(t, [0, 1], [RING_CIRCUMFERENCE, 0]),
    };
  });

  // ── Diagonal Arrow Draw ─────────────────────────────────────────────────────
  const arrowShaftProps = useAnimatedProps(() => ({
    opacity: interpolate(arrowDraw.value, [0, 0.12, 1], [0, 1, 1]),
    strokeDashoffset: interpolate(arrowDraw.value, [0, 1], [86, 0]),
  }));

  const arrowTipProps = useAnimatedProps(() => ({
    opacity: interpolate(arrowDraw.value, [0.68, 1], [0, 1], 'clamp'),
  }));

  // ── Warm Gold Sheen Glint ───────────────────────────────────────────────────
  const glintProps = useAnimatedProps(() => ({
    opacity: interpolate(glint.value, [0, 0.35, 1], [0, 0.85, 0]),
    x1: interpolate(glint.value, [0, 1], [24, 62]),
    x2: interpolate(glint.value, [0, 1], [34, 74]),
  }));

  if (!visible) return null;

  return (
    <Animated.View
      pointerEvents="auto"
      style={[StyleSheet.absoluteFill, styles.container, backdropStyle]}
    >
      <Animated.View style={[styles.heroWrap, heroWrapStyle]}>
        {/* Expanding echo rings */}
        <Animated.View style={[styles.haloRing, goldHaloStyle]} />
        <Animated.View style={[styles.haloRingInner, tealHaloStyle]} />

        {/* Morphing hero circle */}
        <Animated.View style={[styles.heroCircle, badgeColorStyle]}>
          {/* Layer 1: Waveform bars + Pin ring + Arrow */}
          <Svg
            width={108}
            height={108}
            viewBox="0 0 100 100"
            fill="none"
            style={StyleSheet.absoluteFill}
          >
            {/* Starting 5-bar waveform */}
            <AnimatedRect animatedProps={bar0Props} fill="#FFFCF6" />
            <AnimatedRect animatedProps={bar1Props} fill="#FFFCF6" />
            <AnimatedRect animatedProps={bar2Props} fill="#FFFCF6" />
            <AnimatedRect animatedProps={bar3Props} fill="#FFFCF6" />
            <AnimatedRect animatedProps={bar4Props} fill="#FFFCF6" />

            {/* Outer circular gilded pin ring */}
            <AnimatedCircle
              animatedProps={pinRingProps}
              cx={50}
              cy={50}
              r={RING_RADIUS}
              stroke="#DEAD55"
              strokeWidth={4.2}
              strokeLinecap="round"
              strokeDasharray={`${RING_CIRCUMFERENCE}`}
              rotation={-90}
              origin="50, 50"
            />
          </Svg>

          {/* Layer 2: Stylized diving songbird silhouette (original flat vector) */}
          <Animated.View style={[styles.birdOverlay, birdGroupStyle]}>
            <Svg width={108} height={108} viewBox="0 0 100 100" fill="none">
              {/* Back sweeping wing (soaring high up-left beyond ring rim) */}
              <Path
                d="M46 47 C36 39, 30 27, 36 10 C39 14, 42 20, 44 26 C46 31, 49 38, 52 43 Z"
                fill="#C89238"
              />
              <Path
                d="M36 10 C33 19, 31 28, 33 36 C36 39, 41 44, 47 46 L42 28 Z"
                fill="#DEAD55"
              />
              {/* Fore sweeping wing (arching up-right toward upper rim) */}
              <Path
                d="M43 52 C50 40, 62 32, 79 25 C76 31, 71 38, 64 45 C58 51, 51 54, 46 56 Z"
                fill="#DEAD55"
              />
              {/* Crisp wing feather notches */}
              <Path
                d="M68 31 L77 27 M63 36 L72 33 M58 41 L66 39"
                stroke="#182827"
                strokeWidth={1.3}
                strokeLinecap="round"
                opacity={0.75}
              />
              {/* Back wing feather notches */}
              <Path
                d="M34 19 L40 22 M33 25 L41 28 M34 31 L42 34"
                stroke="#182827"
                strokeWidth={1.2}
                strokeLinecap="round"
                opacity={0.65}
              />
              {/* Body, curved neck, crested head & slender downward beak */}
              <Path
                d="M46 45 C39 45, 32 49, 29 56 C28 53, 27 51, 25 49 C24 54, 25 60, 29 65 C33 70, 39 74, 45 78 C42 72, 39 67, 38 63 C44 63, 50 61, 54 58 C57 62, 57 70, 56 79 C61 76, 65 73, 68 79 C70 72, 69 65, 65 59 C61 54, 54 47, 46 45 Z"
                fill="#DEAD55"
              />
              {/* Subtle warm highlight along crown & chest */}
              <Path
                d="M34 51 C30 56, 31 62, 36 66 C40 69, 44 68, 46 62 C41 62, 37 59, 36 53 Z"
                fill="#F0CE86"
                opacity={0.45}
              />
              {/* Small ember eye dot (Concept C nod) */}
              <Circle cx={32.5} cy={60.5} r={1.3} fill="#B84E1E" />
            </Svg>
          </Animated.View>

          {/* Layer 3: Slender diagonal arrow & gold sheen across lower chord */}
          <Svg
            width={108}
            height={108}
            viewBox="0 0 100 100"
            fill="none"
            style={StyleSheet.absoluteFill}
          >
            <AnimatedLine
              animatedProps={arrowShaftProps}
              x1={80}
              y1={56}
              x2={20}
              y2={84}
              stroke="#DEAD55"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeDasharray="86"
            />
            {/* Arrowhead (lower-left) */}
            <AnimatedPolygon
              animatedProps={arrowTipProps}
              points="16,86 24.5,79.5 26.2,83.8"
              fill="#F0CE86"
            />
            {/* Fletching feathers (upper-right) */}
            <AnimatedPath
              animatedProps={arrowTipProps}
              d="M74 59 L79 52 L82 54 L77 61 Z M69 61 L74 54 L77 56 L72 63 Z"
              fill="#DEAD55"
            />
            {/* Sweeping warm gold glint */}
            <AnimatedLine
              animatedProps={glintProps}
              y1={22}
              y2={64}
              stroke="#FFFCF6"
              strokeWidth={2.2}
              strokeLinecap="round"
            />
          </Svg>
        </Animated.View>
      </Animated.View>

      {/* Editorial whisper caption */}
      <Animated.View style={[styles.captionWrap, captionStyle]}>
        <Text className="font-headline-italic text-headline-sm text-ink">
          Sounding the signal…
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: 'rgba(250, 244, 235, 0.96)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 60,
  },
  heroWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCircle: {
    width: 128,
    height: 128,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#172726',
    shadowOpacity: 0.2,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  birdOverlay: {
    position: 'absolute',
    width: 108,
    height: 108,
    alignItems: 'center',
    justifyContent: 'center',
  },
  haloRing: {
    position: 'absolute',
    width: 128,
    height: 128,
    borderRadius: 999,
    borderWidth: 2,
  },
  haloRingInner: {
    position: 'absolute',
    width: 128,
    height: 128,
    borderRadius: 999,
    borderWidth: 1.5,
  },
  captionWrap: {
    position: 'absolute',
    bottom: '34%',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
});
