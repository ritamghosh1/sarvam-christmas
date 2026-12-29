export interface BookQuote {
  id?: string;
  quote: string;
  book: string;
  author: string;
}

export const RECITE_API_QUOTES_URL = 'https://recite-flax.vercel.app/api/v1/quotes';
export const RECITE_API_RANDOM_URL = 'https://recite-flax.vercel.app/api/v1/random';
export const RECITE_REPO_URL = 'https://github.com/Sumansourabh14/recite-v2';

type RawQuote = Partial<{
  _id: string;
  quote: string;
  book: string;
  author: string;
}>;

let quoteDeck: BookQuote[] = [];
let deckCursor = 0;
let lastQuoteKey: string | null = null;
let inFlightDeckLoad: Promise<BookQuote[] | null> | null = null;

function normalizeQuote(raw: RawQuote | null | undefined): BookQuote | null {
  const quote = typeof raw?.quote === 'string' ? raw.quote.trim() : '';
  if (!quote) return null;
  return {
    id: typeof raw?._id === 'string' ? raw._id : undefined,
    quote,
    book: typeof raw?.book === 'string' ? raw.book.trim() : '',
    author: typeof raw?.author === 'string' ? raw.author.trim() : '',
  };
}

function quoteKey(q: BookQuote): string {
  return q.id ?? `${q.book}::${q.quote}`;
}

function fisherYatesShuffle<T>(items: T[]): T[] {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function reshuffleDeck(): void {
  quoteDeck = fisherYatesShuffle(quoteDeck);
  if (
    quoteDeck.length > 1 &&
    lastQuoteKey !== null &&
    quoteKey(quoteDeck[0]) === lastQuoteKey
  ) {
    const swapIdx = 1 + Math.floor(Math.random() * (quoteDeck.length - 1));
    const tmp = quoteDeck[0];
    quoteDeck[0] = quoteDeck[swapIdx];
    quoteDeck[swapIdx] = tmp;
  }
  deckCursor = 0;
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<unknown | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();

  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeout);
      return null;
    }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    if (signal) {
      signal.removeEventListener('abort', onParentAbort);
    }
  }
}

async function loadQuoteDeck(): Promise<BookQuote[] | null> {
  if (inFlightDeckLoad) return inFlightDeckLoad;

  inFlightDeckLoad = (async () => {
    const data = await fetchJsonWithTimeout(RECITE_API_QUOTES_URL, 6000);
    if (!data) return null;

    const rawList: unknown[] = Array.isArray(data)
      ? data
      : Array.isArray((data as { quotes?: unknown }).quotes)
      ? (data as { quotes: unknown[] }).quotes
      : [];

    const seen = new Set<string>();
    const normalized: BookQuote[] = [];
    for (const item of rawList) {
      const q = normalizeQuote(item as RawQuote);
      if (!q) continue;
      const key = quoteKey(q);
      if (seen.has(key)) continue;
      seen.add(key);
      normalized.push(q);
    }

    if (normalized.length === 0) return null;
    quoteDeck = fisherYatesShuffle(normalized);
    deckCursor = 0;
    return quoteDeck;
  })().finally(() => {
    inFlightDeckLoad = null;
  });

  return inFlightDeckLoad;
}

/**
 * Fallback single random quote fetch from GET /random.
 */
export async function fetchRandomBookQuote(
  signal?: AbortSignal
): Promise<BookQuote | null> {
  const data = await fetchJsonWithTimeout(RECITE_API_RANDOM_URL, 5000, signal);
  return normalizeQuote(data as RawQuote);
}

/**
 * Returns the next quote from a session-cached Fisher–Yates shuffled deck
 * fetched once from GET /quotes (zero duplicates until exhausted, instant rotation).
 * Falls back to GET /random if /quotes fails.
 */
export async function getNextBookQuote(
  signal?: AbortSignal
): Promise<BookQuote | null> {
  if (signal?.aborted) return null;

  if (quoteDeck.length === 0) {
    await loadQuoteDeck();
    if (signal?.aborted) return null;
  }

  if (quoteDeck.length > 0) {
    if (deckCursor >= quoteDeck.length) {
      reshuffleDeck();
    }
    const next = quoteDeck[deckCursor];
    deckCursor += 1;
    lastQuoteKey = quoteKey(next);
    return next;
  }

  const fallback = await fetchRandomBookQuote(signal);
  if (fallback) {
    lastQuoteKey = quoteKey(fallback);
  }
  return fallback;
}
