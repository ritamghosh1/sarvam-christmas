/**
 * Pure web motion class helpers (zero React Native dependency so `web/`
 * stays cleanly decoupled from `mobile/node_modules`).
 */
export function getWebMotionClass(options?: {
  hoverLift?: boolean;
  fadeIn?: boolean;
  breathe?: boolean;
  button?: boolean;
  shimmer?: boolean;
  float?: boolean;
  navPill?: boolean;
  filterPill?: boolean;
}): string {
  const classes: string[] = [];
  if (options?.hoverLift) classes.push('web-card-hover');
  if (options?.fadeIn) classes.push('web-fade-in');
  if (options?.breathe) classes.push('web-breathe');
  if (options?.button) classes.push('web-btn');
  if (options?.shimmer) classes.push('web-cta-shimmer');
  if (options?.float) classes.push('web-card-float');
  if (options?.navPill) classes.push('web-nav-pill');
  if (options?.filterPill) classes.push('web-filter-pill');
  return classes.join(' ');
}
