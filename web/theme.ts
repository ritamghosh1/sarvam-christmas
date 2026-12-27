/**
 * Sanzo Wada — A Dictionary of Color Combinations (Combination #156)
 * Applied strictly via the 60 / 30 / 10 rule:
 *   60% Dominant: Ivory Buff (#F6EFE2) & Porcelain Ivory (#FFFDF8)
 *   30% Secondary: Deep Slate Green (#183834 / #122B28) & Warm Parchment (#EAE1D1)
 *   10% Accent: Burnt Sienna / Vermilion (#C24B27) & Sanzo Ochre (#D4A148)
 */
export const SANZO_WADA_156 = {
  // 60% Dominant
  background: '#F6EFE2',
  surface: '#FFFDF8',
  // 30% Secondary
  primary: '#183834',
  onPrimary: '#FFFDF8',
  primarySoft: '#DCE8E4',
  onPrimarySoft: '#122B28',
  inverse: '#122B28',
  onInverse: '#FFFDF8',
  surface2: '#EAE1D1',
  ink: '#1A2422',
  ink2: '#5B5952',
  muted: '#6E6B63',
  line: '#D8CFC0',
  // 10% Accent
  terracotta: '#C24B27',
  onTerracotta: '#FFFFFF',
  terracottaSoft: '#F8E8E1',
  onTerracottaSoft: '#7E2D14',
  secondary: '#D4A148',
  onSecondary: '#1A2422',
  // Status
  success: '#217B44',
  successSoft: '#E6F2EB',
  onSuccessSoft: '#16522E',
  danger: '#B83D35',
} as const;

export const WEB_SHADOWS = {
  card: {
    shadowColor: '#1A2422',
    shadowOpacity: 0.06,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
  },
  elevated: {
    shadowColor: '#122B28',
    shadowOpacity: 0.11,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
  },
} as const;
