/**
 * Sanzo Wada — A Dictionary of Color Combinations (Combination #156)
 * Applied strictly via the 60 / 30 / 10 rule:
 *   60% Dominant: Ivory Buff (#FAF4EB) & Porcelain Ivory (#FFFDF9)
 *   30% Secondary: Deep Slate Green (#005552 / #004340) & Warm Parchment (#F2ECE1)
 *   10% Accent: Burnt Sienna / Vermilion (#B84E1E) & Sanzo Ochre (#DEAD55)
 */
export const SANZO_WADA_156 = {
  // 60% Dominant
  background: '#FAF4EB',
  surface: '#FFFDF9',
  // 30% Secondary
  primary: '#005552',
  onPrimary: '#FFFDF9',
  primarySoft: '#D7F0ED',
  onPrimarySoft: '#004340',
  inverse: '#004340',
  onInverse: '#FFFDF9',
  surface2: '#F2ECE1',
  ink: '#172726',
  ink2: '#67635C',
  muted: '#757069',
  line: '#DFD9D0',
  // 10% Accent
  terracotta: '#B84E1E',
  onTerracotta: '#FFFFFF',
  terracottaSoft: '#F9ECE6',
  onTerracottaSoft: '#7A2F0D',
  secondary: '#DEAD55',
  onSecondary: '#172726',
  // Status
  success: '#217B44',
  successSoft: '#EAF4EE',
  onSuccessSoft: '#1B5E37',
  danger: '#BE423F',
} as const;

export const WEB_SHADOWS = {
  card: {
    shadowColor: '#172726',
    shadowOpacity: 0.06,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
  },
  elevated: {
    shadowColor: '#004340',
    shadowOpacity: 0.11,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
  },
} as const;
