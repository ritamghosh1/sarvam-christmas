import { Platform, useWindowDimensions } from 'react-native';

export interface ResponsiveInfo {
  width: number;
  height: number;
  isWeb: boolean;
  isDesktopWeb: boolean;
  isTablet: boolean;
}

/**
 * Splits Desktop Web (>= 900px) from the Mobile-First build
 * (native iOS/Android and narrow browser viewports).
 */
export function useResponsive(): ResponsiveInfo {
  const { width, height } = useWindowDimensions();
  const isWeb = Platform.OS === 'web';
  const isDesktopWeb = isWeb && width >= 900;
  const isTablet = width >= 680 && width < 900;

  return {
    width,
    height,
    isWeb,
    isDesktopWeb,
    isTablet,
  };
}
