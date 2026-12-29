import { useRouter } from 'expo-router';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  View,
} from 'react-native';

const LOGO_GIF_DURATION_MS = 3000;
const NAV_SETTLE_MS = 120;
const LOGO_GIF_ASSET = require('../assets/logo-animation.gif');

interface LogoAnimationContextValue {
  triggerLogoSplash: (navigateHome?: boolean) => void;
}

const LogoAnimationContext = createContext<LogoAnimationContextValue>({
  triggerLogoSplash: () => {},
});

export function useLogoAnimation() {
  return useContext(LogoAnimationContext);
}

export function LogoAnimationProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [visible, setVisible] = useState(false);
  const [runId, setRunId] = useState(0);

  const navigateHomeRef = useRef(false);
  const mainTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (mainTimerRef.current) {
      clearTimeout(mainTimerRef.current);
      mainTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const finishSplash = useCallback(() => {
    clearTimers();
    const shouldGoHome = navigateHomeRef.current;
    navigateHomeRef.current = false;

    if (shouldGoHome) {
      router.replace('/');
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        setVisible(false);
      }, NAV_SETTLE_MS);
    } else {
      setVisible(false);
    }
  }, [clearTimers, router]);

  const triggerLogoSplash = useCallback(
    (navigateHome = true) => {
      clearTimers();
      navigateHomeRef.current = navigateHome;
      setRunId((n) => n + 1);
      setVisible(true);
      mainTimerRef.current = setTimeout(() => {
        mainTimerRef.current = null;
        finishSplash();
      }, LOGO_GIF_DURATION_MS);
    },
    [clearTimers, finishSplash]
  );

  useEffect(() => clearTimers, [clearTimers]);

  const gifSource = useMemo(() => {
    if (Platform.OS === 'web') {
      const resolved =
        typeof LOGO_GIF_ASSET === 'string'
          ? LOGO_GIF_ASSET
          : (LOGO_GIF_ASSET as { uri?: string; default?: string } | null)?.uri ??
            (LOGO_GIF_ASSET as { uri?: string; default?: string } | null)?.default;
      if (typeof resolved === 'string') {
        const sep = resolved.includes('?') ? '&' : '?';
        return { uri: `${resolved}${sep}run=${runId}` };
      }
    }
    return LOGO_GIF_ASSET;
  }, [runId]);

  const value = useMemo(
    () => ({ triggerLogoSplash }),
    [triggerLogoSplash]
  );

  return (
    <LogoAnimationContext.Provider value={value}>
      {children}

      <Modal
        visible={visible}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={finishSplash}
      >
        <Pressable
          onPress={finishSplash}
          accessibilityLabel="Close logo animation"
          className="flex-1 items-center justify-center px-6"
          style={
            Platform.OS === 'web'
              ? ({
                  backgroundColor: 'rgba(23, 39, 38, 0.52)',
                  backdropFilter: 'blur(16px)',
                  WebkitBackdropFilter: 'blur(16px)',
                } as object)
              : { backgroundColor: 'rgba(23, 39, 38, 0.78)' }
          }
        >
          <View
            className="w-full max-w-[640px] rounded-xl overflow-hidden"
            style={{
              aspectRatio: 16 / 9,
              backgroundColor: '#182827',
              shadowColor: '#070C0C',
              shadowOffset: { width: 0, height: 18 },
              shadowOpacity: 0.36,
              shadowRadius: 32,
              elevation: 18,
            }}
          >
            <Image
              key={runId}
              source={gifSource}
              style={{ width: '100%', height: '100%' }}
              resizeMode="contain"
              accessibilityLabel="Theia logo animation"
            />
          </View>
        </Pressable>
      </Modal>
    </LogoAnimationContext.Provider>
  );
}
