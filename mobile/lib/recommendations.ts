import { Book, CoverPalette } from './types';

export interface GenreOption {
  id: string;
  label: string;
  tagline: string;
}

export interface RecommendedBook {
  id: string;
  title: string;
  author: string;
  genres: string[];
  matchTag: string;
  reason: string;
  brief?: string;
  coverUrl?: string | null;
  coverPalette: CoverPalette;
}

const FALLBACK_PALETTES: CoverPalette[] = [
  { bg: '#183834', accent: '#D4A148', text: '#FFFDF8', band: '#DCE8E4' },
  { bg: '#8C381D', accent: '#D4A148', text: '#FFFDF8', band: '#F6EFE2' },
  { bg: '#2C4A46', accent: '#D4A148', text: '#FFFDF8', band: '#EAE1D1' },
  { bg: '#5B3B52', accent: '#D4A148', text: '#FFFDF8', band: '#F8E8E1' },
  { bg: '#3E2B22', accent: '#D4A148', text: '#FFFDF8', band: '#C24B27' },
  { bg: '#1E3F4B', accent: '#DCE8E4', text: '#FFFDF8', band: '#D4A148' },
];

export function paletteForTitle(title: string): CoverPalette {
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_PALETTES[hash % FALLBACK_PALETTES.length];
}

export const GENRE_OPTIONS: GenreOption[] = [
  { id: 'literary', label: 'Literary Fiction', tagline: 'Character-driven prose' },
  { id: 'indian-classics', label: 'Indian Classics', tagline: 'Timeless regional voices' },
  { id: 'sci-fi', label: 'Sci-Fi', tagline: 'Worlds & big ideas' },
  { id: 'historical', label: 'Historical', tagline: 'Eras brought to life' },
  { id: 'mystery', label: 'Mystery', tagline: 'Slow-burn intrigue' },
  { id: 'philosophy', label: 'Philosophy', tagline: 'Essays & inquiry' },
  { id: 'fantasy', label: 'Fantasy', tagline: 'Myth & wonder' },
  { id: 'memoir', label: 'Memoir', tagline: 'Lived stories' },
  { id: 'poetry', label: 'Poetry', tagline: 'Verse & rhythm' },
  { id: 'magical-realism', label: 'Magical Realism', tagline: 'Dreamlike everyday' },
  { id: 'non-fiction', label: 'Non-Fiction', tagline: 'History, craft & science' },
  { id: 'short-stories', label: 'Short Stories', tagline: 'Sharp, vivid arcs' },
];

/**
 * Placeholder UI catalog for both recommendation surfaces:
 *   Case 1: Post-signup genre onboarding picks
 *   Case 2: Post-completion "Because you finished <Book>" picks
 * Replace with live backend recommendation engine results later.
 */
const RECOMMENDATION_CATALOG: RecommendedBook[] = [
  {
    id: 'rec-piranesi',
    title: 'Piranesi',
    author: 'Susanna Clarke',
    genres: ['fantasy', 'mystery', 'literary', 'magical-realism'],
    matchTag: 'Atmospheric',
    reason: 'Quiet wonder inside an endless labyrinth of tides and statues.',
    coverPalette: { bg: '#0E4D4A', accent: '#D4A148', text: '#FFFDF8', band: '#DCE8E4' },
  },
  {
    id: 'rec-dune',
    title: 'Dune',
    author: 'Frank Herbert',
    genres: ['sci-fi', 'fantasy', 'philosophy'],
    matchTag: 'Epic World',
    reason: 'Ecology, empire, and prophecy carved across desert sands.',
    coverPalette: { bg: '#7E2D14', accent: '#D4A148', text: '#FFFDF8', band: '#D4A148' },
  },
  {
    id: 'rec-gora',
    title: 'Gora',
    author: 'Rabindranath Tagore',
    genres: ['indian-classics', 'literary', 'historical', 'philosophy'],
    matchTag: 'Classic',
    reason: 'A sweeping portrait of identity, belief, and colonial Calcutta.',
    coverPalette: { bg: '#3E2B22', accent: '#D4A148', text: '#FFFDF8', band: '#C24B27' },
  },
  {
    id: 'rec-god-of-small-things',
    title: 'The God of Small Things',
    author: 'Arundhati Roy',
    genres: ['indian-classics', 'literary', 'magical-realism'],
    matchTag: 'Lyrical',
    reason: 'Intimate memory and lush Kerala imagery woven in sharp prose.',
    coverPalette: { bg: '#122B28', accent: '#9C698B', text: '#FFFDF8', band: '#DCE8E4' },
  },
  {
    id: 'rec-remains-of-the-day',
    title: 'The Remains of the Day',
    author: 'Kazuo Ishiguro',
    genres: ['literary', 'historical'],
    matchTag: 'Restrained',
    reason: 'Unspoken regret and quiet devotion across a changing England.',
    coverPalette: { bg: '#2C3A39', accent: '#D4A148', text: '#FFFDF8', band: '#D8CFC0' },
  },
  {
    id: 'rec-invisible-cities',
    title: 'Invisible Cities',
    author: 'Italo Calvino',
    genres: ['magical-realism', 'philosophy', 'poetry', 'short-stories'],
    matchTag: 'Poetic',
    reason: 'Pocket-sized meditations on memory, desire, and imagined places.',
    coverPalette: { bg: '#5B3B52', accent: '#D4A148', text: '#FFFDF8', band: '#F8E8E1' },
  },
  {
    id: 'rec-a-fine-balance',
    title: 'A Fine Balance',
    author: 'Rohinton Mistry',
    genres: ['indian-classics', 'historical', 'literary'],
    matchTag: 'Deeply Human',
    reason: 'Four lives bound together by resilience, humor, and tenderness.',
    coverPalette: { bg: '#C24B27', accent: '#FFFDF8', text: '#FFFDF8', band: '#D4A148' },
  },
  {
    id: 'rec-left-hand-of-darkness',
    title: 'The Left Hand of Darkness',
    author: 'Ursula K. Le Guin',
    genres: ['sci-fi', 'philosophy', 'literary'],
    matchTag: 'Thoughtful Sci-Fi',
    reason: 'An unforgettable journey of trust across a frozen alien world.',
    coverPalette: { bg: '#1E3F4B', accent: '#DCE8E4', text: '#FFFDF8', band: '#9C698B' },
  },
  {
    id: 'rec-shadow-of-the-wind',
    title: 'The Shadow of the Wind',
    author: 'Carlos Ruiz Zafon',
    genres: ['mystery', 'historical', 'literary', 'magical-realism'],
    matchTag: 'Page-Turner',
    reason: 'A hidden Barcelona library pulls one reader into a gothic secret.',
    coverPalette: { bg: '#1A2422', accent: '#D4A148', text: '#FFFDF8', band: '#C24B27' },
  },
  {
    id: 'rec-midnights-children',
    title: "Midnight's Children",
    author: 'Salman Rushdie',
    genres: ['indian-classics', 'magical-realism', 'historical'],
    matchTag: 'Vibrant',
    reason: 'Playful, exuberant storytelling braided with modern Indian history.',
    coverPalette: { bg: '#8B3E1C', accent: '#D4A148', text: '#FFFDF8', band: '#EAE1D1' },
  },
  {
    id: 'rec-meditations',
    title: 'Meditations',
    author: 'Marcus Aurelius',
    genres: ['philosophy', 'non-fiction', 'memoir'],
    matchTag: 'Reflective',
    reason: 'Private journal entries on stillness, duty, and perspective.',
    coverPalette: { bg: '#4E4A43', accent: '#D4A148', text: '#FFFDF8', band: '#D8CFC0' },
  },
  {
    id: 'rec-pachinko',
    title: 'Pachinko',
    author: 'Min Jin Lee',
    genres: ['historical', 'literary'],
    matchTag: 'Multi-Gen',
    reason: 'Four generations enduring exile with grit and fierce love.',
    coverPalette: { bg: '#183834', accent: '#D4A148', text: '#FFFDF8', band: '#F8E8E1' },
  },
  {
    id: 'rec-palace-of-illusions',
    title: 'The Palace of Illusions',
    author: 'Chitra Banerjee Divakaruni',
    genres: ['indian-classics', 'fantasy', 'historical'],
    matchTag: 'Myth Retold',
    reason: 'A vivid, fiery retelling of the Mahabharata from Panchaali’s eyes.',
    coverPalette: { bg: '#6F3453', accent: '#D4A148', text: '#FFFDF8', band: '#EAE1D1' },
  },
  {
    id: 'rec-norwegian-wood',
    title: 'Norwegian Wood',
    author: 'Haruki Murakami',
    genres: ['literary', 'memoir'],
    matchTag: 'Melancholic',
    reason: 'Late-1960s youth, music, loss, and quiet late-night walks.',
    coverPalette: { bg: '#217B44', accent: '#FFFDF8', text: '#FFFDF8', band: '#EAF4EE' },
  },
  {
    id: 'rec-sapiens',
    title: 'Sapiens',
    author: 'Yuval Noah Harari',
    genres: ['non-fiction', 'historical', 'philosophy'],
    matchTag: 'Big Picture',
    reason: 'A brisk synthesis of the myths and ideas that shaped humanity.',
    coverPalette: { bg: '#A06A14', accent: '#FFFDF8', text: '#FFFDF8', band: '#F6EFE2' },
  },
  {
    id: 'rec-fictions',
    title: 'Ficciones',
    author: 'Jorge Luis Borges',
    genres: ['short-stories', 'magical-realism', 'philosophy', 'mystery'],
    matchTag: 'Mind-Bending',
    reason: 'Infinite libraries, forked paths, and razor-sharp short fictions.',
    coverPalette: { bg: '#2B3635', accent: '#C24B27', text: '#FFFDF8', band: '#D4A148' },
  },
];

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function scoreGenres(bookGenres: string[], targetGenres: string[]): number {
  let score = 0;
  for (const g of bookGenres) {
    if (targetGenres.includes(g)) score += 2;
  }
  return score;
}

export function getGenreLabel(genreId: string): string {
  return GENRE_OPTIONS.find((g) => g.id === genreId)?.label ?? genreId;
}

/**
 * Case 1: Post-signup recommendations matched to selected genres.
 */
export function getOnboardingRecommendations(
  selectedGenres: string[],
  excludeTitles: string[] = [],
  limit = 6
): RecommendedBook[] {
  const excluded = new Set(excludeTitles.map(normalize));
  const pool = RECOMMENDATION_CATALOG.filter(
    (b) => !excluded.has(normalize(b.title))
  );

  if (selectedGenres.length === 0) {
    return pool.slice(0, limit);
  }

  return pool
    .map((book, idx) => ({
      book,
      score: scoreGenres(book.genres, selectedGenres),
      idx,
    }))
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, limit)
    .map(({ book }) => {
      const matched = book.genres.find((g) => selectedGenres.includes(g));
      return matched
        ? { ...book, matchTag: getGenreLabel(matched) }
        : book;
    });
}

/**
 * Case 2: Post-completion recommendations driven by the finished book
 * and the user's saved genre preferences.
 */
export function getPostCompletionRecommendations(
  completedBook: Book,
  selectedGenres: string[] = [],
  excludeTitles: string[] = [],
  limit = 4
): RecommendedBook[] {
  const excluded = new Set([
    normalize(completedBook.title),
    ...excludeTitles.map(normalize),
  ]);
  const subjectsText = (completedBook.subjects ?? []).join(' ').toLowerCase();
  const titleHint = completedBook.title.toLowerCase();

  // Heuristic subject/genre bridge for realistic preview UI
  const inferredGenres = new Set<string>(selectedGenres);
  if (
    subjectsText.includes('bengal') ||
    subjectsText.includes('india') ||
    titleHint.includes('pather') ||
    titleHint.includes('gora')
  ) {
    inferredGenres.add('indian-classics');
    inferredGenres.add('literary');
  }
  if (subjectsText.includes('sci') || subjectsText.includes('fiction')) {
    inferredGenres.add('literary');
  }
  if (subjectsText.includes('fantasy') || subjectsText.includes('magic')) {
    inferredGenres.add('fantasy');
    inferredGenres.add('magical-realism');
  }
  if (subjectsText.includes('history') || subjectsText.includes('historical')) {
    inferredGenres.add('historical');
  }
  if (subjectsText.includes('mystery') || subjectsText.includes('detective')) {
    inferredGenres.add('mystery');
  }

  const targetGenres = Array.from(inferredGenres);
  const shortCompleted = completedBook.shortTitle ?? completedBook.title;

  return RECOMMENDATION_CATALOG.filter((b) => !excluded.has(normalize(b.title)))
    .map((book, idx) => ({
      book,
      score:
        scoreGenres(book.genres, targetGenres) +
        (book.genres.some((g) => selectedGenres.includes(g)) ? 1 : 0),
      idx,
    }))
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, limit)
    .map(({ book }) => ({
      ...book,
      reason: `Because you finished ${shortCompleted} — ${book.reason}`,
    }));
}

export function recommendedToBookStub(rec: RecommendedBook): Book {
  return {
    id: rec.id,
    title: rec.title,
    author: rec.author,
    status: 'reading',
    currentChapter: 1,
    thoughtCount: 0,
    coverUrl: rec.coverUrl ?? null,
    coverPalette: rec.coverPalette,
    subjects: rec.genres,
  };
}
