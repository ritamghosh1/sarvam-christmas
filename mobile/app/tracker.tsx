import { useRouter } from 'expo-router';
import {
  Award,
  BookOpen,
  Check,
  Flame,
  Globe,
  Mic,
  RefreshCw,
  Share2,
  Sparkles,
  Trophy,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { AppShell } from '../components/AppShell';
import {
  AnimatedCounter,
  AnimatedProgressBar,
  EditorialPress,
  StaggeredEntrance,
} from '../components/Motion';
import { useResponsive } from '../lib/responsive';
import { useTheiaStore } from '../lib/store';

const GOAL_OPTIONS = [10, 15, 30, 45];

const SCORING_RULES = [
  {
    pts: '+5 / day',
    title: 'Daily streak',
    detail: 'Every active IST day. Hit every 5-day streak for a +15 bonus.',
    tone: 'terracotta' as const,
  },
  {
    pts: '+30',
    title: 'Book finished',
    detail: 'Complete a book and unlock tailored next-read picks.',
    tone: 'primary' as const,
  },
  {
    pts: '+10',
    title: 'Review drafted',
    detail: 'Synthesize Short Take or Deep Editorial grounded reviews.',
    tone: 'secondary' as const,
  },
  {
    pts: '+5',
    title: 'Thought / session',
    detail: 'Per voice/text thought or reading session of 5+ minutes.',
    tone: 'primary' as const,
  },
];

const SARVAM_PRODUCTS = [
  { name: 'saaras:v4', role: 'Code-mix STT' },
  { name: 'bulbul:v4-flash', role: 'Audio Recap TTS' },
  { name: 'sarvam-105b', role: 'Intake & Rating' },
  { name: 'sarvam-prism', role: 'Follow-up Gate' },
  { name: 'EmbeddingGemma 2', role: '768-dim Memory' },
  { name: 'Sarvam Translate', role: '11 Indic Langs' },
  { name: 'Transliterate', role: 'Indic ↔ Roman' },
  { name: 'Language ID', role: 'Auto Script Detect' },
];

export default function TrackerLeaderboardScreen() {
  const router = useRouter();
  const { isDesktopWeb } = useResponsive();
  const {
    profile,
    activeBook,
    tracker,
    leaderboard,
    refreshTracker,
    refreshLeaderboard,
    updateReadingGoal,
    logReadingSession,
  } = useTheiaStore();

  const [tab, setTab] = useState<'tracker' | 'leaderboard'>('tracker');
  const [refreshing, setRefreshing] = useState(false);
  const [loggingSession, setLoggingSession] = useState(false);
  const [sessionToast, setSessionToast] = useState<string | null>(null);
  const [savingGoal, setSavingGoal] = useState<number | null>(null);

  const loadAll = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshTracker(), refreshLeaderboard()]);
    } catch {
      // Keep cached data visible if offline
    } finally {
      setRefreshing(false);
    }
  }, [refreshTracker, refreshLeaderboard]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleLogSession = async () => {
    if (loggingSession) return;
    setLoggingSession(true);
    setSessionToast(null);
    try {
      const pts = await logReadingSession(15, activeBook?.id ?? null);
      setSessionToast(`Logged 15 min reading session (+${pts} pts)`);
      void refreshLeaderboard();
    } catch (err) {
      setSessionToast(err instanceof Error ? err.message : 'Could not log session');
    } finally {
      setLoggingSession(false);
    }
  };

  const handleGoalPick = async (mins: number) => {
    setSavingGoal(mins);
    try {
      await updateReadingGoal(mins);
    } finally {
      setSavingGoal(null);
    }
  };

  const currentStreak = tracker?.currentStreak ?? profile?.currentStreak ?? 0;
  const longestStreak = tracker?.longestStreak ?? profile?.longestStreak ?? 0;
  const goalMinutes = tracker?.dailyGoalMinutes ?? profile?.dailyGoalMinutes ?? 15;
  const todayMinutes = tracker?.todayMinutes ?? 0;
  const totalPoints = tracker?.totalPoints ?? profile?.totalPoints ?? 0;
  const goalProgress = goalMinutes > 0 ? Math.min(1, todayMinutes / goalMinutes) : 0;
  const sharesToday = tracker?.sharesToday ?? 0;
  const sharesLimit = tracker?.sharesDailyLimit ?? 5;
  const languagesUsed = tracker?.languagesUsed ?? profile?.languagesUsed ?? [];

  const entries = leaderboard?.entries ?? [];
  const topThree = entries.slice(0, 3);

  return (
    <AppShell activeTab="tracker">
      <ScrollView
        className="flex-1"
        contentContainerClassName={
          isDesktopWeb
            ? 'px-8 py-8 gap-6'
            : 'px-gutter-lg pt-gutter-md pb-gutter-xl gap-gutter-lg'
        }
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadAll()}
            tintColor="#005552"
          />
        }
      >
        {/* Header */}
        <View className="flex-row items-end justify-between gap-3">
          <View className="gap-1 flex-1 min-w-0">
            <Text className="font-mono-bold text-[10px] tracking-[1px] text-muted uppercase">
              Daily Habit &amp; Community
            </Text>
            <Text
              className={`font-headline text-ink ${
                isDesktopWeb ? 'text-display-lg' : 'text-display-lg-mobile'
              }`}
              style={{ flexShrink: 1 }}
            >
              Tracker &amp; Leaderboard
            </Text>
          </View>
          <EditorialPress
            onPress={() => void loadAll()}
            className="w-10 h-10 rounded-full bg-surface border border-line items-center justify-center shrink-0"
            accessibilityLabel="Refresh tracker and leaderboard"
          >
            <RefreshCw size={16} color="#005552" />
          </EditorialPress>
        </View>

        {/* Segmented Tabs */}
        <View className="flex-row bg-surface-2 p-1 rounded-xl border border-line gap-1">
          <Pressable
            onPress={() => setTab('tracker')}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'tracker' }}
            style={{ flex: 1 }}
            className={`web-filter-pill py-2.5 px-3 rounded-lg flex-row items-center justify-center gap-2 border ${
              tab === 'tracker'
                ? 'bg-primary border-primary'
                : 'bg-transparent border-transparent'
            }`}
          >
            <Flame size={15} color={tab === 'tracker' ? '#DEAD55' : '#67635C'} />
            <Text
              numberOfLines={1}
              className={`font-label text-label-md ${
                tab === 'tracker' ? 'text-on-primary' : 'text-ink-2'
              }`}
            >
              My Tracker
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setTab('leaderboard')}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'leaderboard' }}
            style={{ flex: 1 }}
            className={`web-filter-pill py-2.5 px-3 rounded-lg flex-row items-center justify-center gap-2 border ${
              tab === 'leaderboard'
                ? 'bg-primary border-primary'
                : 'bg-transparent border-transparent'
            }`}
          >
            <Trophy size={15} color={tab === 'leaderboard' ? '#DEAD55' : '#67635C'} />
            <Text
              numberOfLines={1}
              className={`font-label text-label-md ${
                tab === 'leaderboard' ? 'text-on-primary' : 'text-ink-2'
              }`}
            >
              Leaderboard
            </Text>
          </Pressable>
        </View>

        {tab === 'tracker' ? (
          <StaggeredEntrance key="tracker-tab" offsetY={10} className="gap-gutter-lg">
            {/* Hero Streak & Daily Goal Card */}
            <StaggeredEntrance delay={0}>
              <View
                className="web-spotlight web-card-hover bg-inverse rounded-xl p-gutter-xl gap-gutter-md"
                style={{
                  shadowColor: '#172726',
                  shadowOpacity: 0.14,
                  shadowRadius: 16,
                  shadowOffset: { width: 0, height: 6 },
                }}
              >
                <View className="flex-row items-center justify-between gap-4 flex-wrap">
                  <View className="gap-1">
                    <Text className="font-mono-bold text-[10px] tracking-[1px] text-primary-soft uppercase">
                      Total Score · Tie-break: earliest activity
                    </Text>
                    <View className="flex-row items-baseline gap-2">
                      <AnimatedCounter
                        value={totalPoints}
                        className="font-headline text-[42px] leading-[46px] text-on-inverse"
                      />
                      <Text className="font-mono-bold text-[13px] text-secondary uppercase">
                        pts
                      </Text>
                    </View>
                  </View>

                  <View className="flex-row flex-wrap gap-2.5">
                    <View className="bg-on-inverse/10 border border-on-inverse/15 rounded-lg px-3.5 py-2.5 items-center min-w-[78px]">
                      <View className="flex-row items-center gap-1">
                        <Flame size={15} color="#DEAD55" />
                        <AnimatedCounter
                          value={currentStreak}
                          className="font-headline text-headline-sm text-on-inverse"
                        />
                      </View>
                      <Text className="font-mono text-[9px] text-primary-soft uppercase">
                        Streak
                      </Text>
                    </View>
                    <View className="bg-on-inverse/10 border border-on-inverse/15 rounded-lg px-3.5 py-2.5 items-center min-w-[78px]">
                      <Text className="font-headline text-headline-sm text-on-inverse">
                        {longestStreak}d
                      </Text>
                      <Text className="font-mono text-[9px] text-primary-soft uppercase">
                        Best
                      </Text>
                    </View>
                    <View className="bg-on-inverse/10 border border-on-inverse/15 rounded-lg px-3.5 py-2.5 items-center min-w-[78px]">
                      <Text className="font-headline text-headline-sm text-on-inverse">
                        {sharesToday}/{sharesLimit}
                      </Text>
                      <Text className="font-mono text-[9px] text-primary-soft uppercase">
                        X Shares
                      </Text>
                    </View>
                  </View>
                </View>

                <View className="gap-2 pt-2 border-t border-on-inverse/15">
                  <View className="flex-row items-center justify-between">
                    <Text className="font-label text-label-md text-on-inverse">
                      Today&apos;s Reading Goal
                    </Text>
                    <Text className="font-mono-bold text-[11px] text-secondary">
                      {todayMinutes} / {goalMinutes} min
                    </Text>
                  </View>
                  <AnimatedProgressBar
                    progress={goalProgress}
                    trackColor="rgba(255,252,246,0.18)"
                    fillColor="#DEAD55"
                    height={9}
                  />
                </View>

                <View className="flex-row items-center justify-between gap-3 flex-wrap pt-1">
                  <View className="flex-row items-center gap-1.5">
                    {GOAL_OPTIONS.map((mins) => {
                      const active = goalMinutes === mins;
                      return (
                        <EditorialPress
                          key={mins}
                          onPress={() => void handleGoalPick(mins)}
                          disabled={savingGoal !== null}
                          className={`px-3 py-1.5 rounded-full border ${
                            active
                              ? 'bg-secondary border-secondary'
                              : 'bg-on-inverse/10 border-on-inverse/20'
                          }`}
                        >
                          <Text
                            className={`font-mono-bold text-[11px] ${
                              active ? 'text-ink' : 'text-on-inverse'
                            }`}
                          >
                            {mins}m
                          </Text>
                        </EditorialPress>
                      );
                    })}
                  </View>

                  <EditorialPress
                    onPress={() => void handleLogSession()}
                    disabled={loggingSession}
                    className="flex-row items-center gap-1.5 px-4 py-2 rounded-full bg-terracotta"
                  >
                    {loggingSession ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        <BookOpen size={14} color="#FFFFFF" strokeWidth={2.2} />
                        <Text className="font-label text-label-sm text-on-terracotta">
                          + Log 15m Session
                        </Text>
                      </>
                    )}
                  </EditorialPress>
                </View>

                {sessionToast && (
                  <View className="flex-row items-center gap-1.5 bg-on-inverse/15 rounded-md px-3 py-2">
                    <Check size={14} color="#DEAD55" strokeWidth={2.5} />
                    <Text className="font-body text-body-sm text-on-inverse">
                      {sessionToast}
                    </Text>
                  </View>
                )}
              </View>
            </StaggeredEntrance>

            {/* Points Breakdown Strip */}
            <StaggeredEntrance delay={60}>
              <View className="flex-row flex-wrap gap-2.5">
                {[
                  { label: 'Streak', val: tracker?.streakPoints ?? 0, icon: Flame, color: '#B84E1E' },
                  { label: 'Reading', val: tracker?.readingPoints ?? 0, icon: BookOpen, color: '#005552' },
                  { label: 'Shares', val: tracker?.sharePoints ?? 0, icon: Share2, color: '#9C698B' },
                  { label: 'Languages', val: tracker?.languagePoints ?? 0, icon: Globe, color: '#AB6C00' },
                ].map((stat) => {
                  const Icon = stat.icon;
                  return (
                    <View
                      key={stat.label}
                      className="bg-surface border border-line rounded-xl p-3.5 gap-1"
                      style={{
                        flexGrow: 1,
                        minWidth: isDesktopWeb ? '22%' : '45%',
                      }}
                    >
                      <View className="flex-row items-center gap-1.5">
                        <Icon size={14} color={stat.color} />
                        <Text className="font-mono text-[10px] text-muted uppercase">
                          {stat.label}
                        </Text>
                      </View>
                      <Text className="font-headline text-headline-md text-ink">
                        <AnimatedCounter
                          value={stat.val}
                          className="font-headline text-headline-md text-ink"
                        />{' '}
                        <Text className="font-mono text-[11px] text-muted">pts</Text>
                      </Text>
                    </View>
                  );
                })}
              </View>
            </StaggeredEntrance>

            {/* How Points Work (Sarvam Hackathon Scoring Grid) */}
            <StaggeredEntrance delay={110}>
              <View className="gap-gutter-sm">
                <Text className="font-mono-bold text-[11px] tracking-[0.8px] text-muted uppercase">
                  How Points Work (Resets 12 AM IST)
                </Text>
                <View className="flex-row flex-wrap gap-2.5">
                  {SCORING_RULES.map((rule) => (
                    <View
                      key={rule.title}
                      className="bg-surface border border-line rounded-xl p-3.5 gap-1"
                      style={{
                        flexGrow: 1,
                        width: isDesktopWeb ? '31.5%' : '47%',
                        minWidth: 148,
                      }}
                    >
                      <Text
                        className={`font-mono-bold text-[13px] ${
                          rule.tone === 'terracotta'
                            ? 'text-terracotta'
                            : rule.tone === 'secondary'
                            ? 'text-warning'
                            : 'text-primary'
                        }`}
                      >
                        {rule.pts}
                      </Text>
                      <Text className="font-label text-label-md text-ink">
                        {rule.title}
                      </Text>
                      <Text className="font-body text-[11px] leading-[16px] text-ink-2">
                        {rule.detail}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            </StaggeredEntrance>

            {/* Powered by 8 Sarvam AI Products */}
            <StaggeredEntrance delay={160}>
              <View className="bg-surface border border-line rounded-xl p-gutter-md gap-gutter-sm">
                <View className="flex-row items-center justify-between gap-2">
                  <View className="flex-row items-center gap-1.5 flex-1 min-w-0">
                    <Sparkles size={15} color="#B84E1E" />
                    <Text
                      className="font-mono-bold text-[11px] tracking-[0.8px] text-ink uppercase"
                      style={{ flexShrink: 1 }}
                      numberOfLines={1}
                    >
                      Powered by 8 Sarvam AI Products
                    </Text>
                  </View>
                  <View className="px-2 py-0.5 rounded-full bg-primary-soft shrink-0">
                    <Text className="font-mono-bold text-[9px] text-on-primary-soft uppercase">
                      {languagesUsed.length} lang used
                    </Text>
                  </View>
                </View>

                <View className="flex-row flex-wrap gap-1.5">
                  {SARVAM_PRODUCTS.map((p) => (
                    <View
                      key={p.name}
                      style={{ maxWidth: '100%' }}
                      className="px-2.5 py-1.5 rounded-md bg-background border border-line flex-row items-center gap-1.5"
                    >
                      <Text
                        className="font-mono-bold text-[10px] text-primary"
                        style={{ flexShrink: 1 }}
                      >
                        {p.name}
                      </Text>
                      <Text
                        className="font-body text-[10px] text-muted"
                        style={{ flexShrink: 1 }}
                      >
                        · {p.role}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            </StaggeredEntrance>
          </StaggeredEntrance>
        ) : (
          <StaggeredEntrance key="leaderboard-tab" offsetY={10} className="gap-gutter-lg">
            {/* Top 3 Editorial Podium */}
            {topThree.length > 0 && (
              <StaggeredEntrance delay={0}>
                <View className="flex-row items-end gap-2.5">
                  {topThree.map((entry) => {
                    const isFirst = entry.rank === 1;
                    return (
                      <View
                        key={entry.userId}
                        className={`flex-1 min-w-0 rounded-xl p-3 items-center gap-1.5 border ${
                          isFirst
                            ? 'bg-inverse border-inverse py-5'
                            : entry.isCurrentUser
                            ? 'bg-primary-soft border-primary/30'
                            : 'bg-surface border-line'
                        }`}
                      >
                        <Award
                          size={isFirst ? 22 : 18}
                          color={
                            entry.rank === 1
                              ? '#DEAD55'
                              : entry.rank === 2
                              ? '#67635C'
                              : '#B84E1E'
                          }
                        />
                        <Text
                          numberOfLines={1}
                          className={`font-mono-bold text-[10px] uppercase ${
                            isFirst ? 'text-secondary' : 'text-muted'
                          }`}
                        >
                          #{entry.rank}
                        </Text>
                        <Text
                          className={`font-headline text-title-md text-center ${
                            isFirst ? 'text-on-inverse' : 'text-ink'
                          }`}
                          numberOfLines={1}
                        >
                          {entry.displayName}
                        </Text>
                        <Text
                          numberOfLines={1}
                          className={`font-mono-bold text-[13px] ${
                            isFirst ? 'text-primary-soft' : 'text-primary'
                          }`}
                        >
                          {entry.totalPoints} pts
                        </Text>
                        <Text
                          numberOfLines={1}
                          className={`font-mono text-[9px] ${
                            isFirst ? 'text-primary-soft/80' : 'text-muted'
                          }`}
                        >
                          {entry.currentStreak}d streak
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </StaggeredEntrance>
            )}

            {/* Full Rankings List */}
            <StaggeredEntrance delay={70}>
              <View className="bg-surface border border-line rounded-xl overflow-hidden">
                <View className="px-4 py-3 bg-surface-2 border-b border-line flex-row items-center justify-between">
                  <Text className="font-mono-bold text-[10px] tracking-[0.8px] text-muted uppercase">
                    Reader Rankings ({entries.length})
                  </Text>
                  {leaderboard?.currentUserRank && (
                    <Text className="font-mono-bold text-[10px] text-primary uppercase">
                      Your Rank: #{leaderboard.currentUserRank}
                    </Text>
                  )}
                </View>

                {entries.length === 0 ? (
                  <View className="p-8 items-center gap-2">
                    <Mic size={20} color="#67635C" />
                    <Text className="font-body text-body-sm text-ink-2 text-center">
                      No ranked readers yet. Log a thought or reading session to claim #1!
                    </Text>
                  </View>
                ) : (
                  entries.map((entry, idx) => (
                    <View
                      key={entry.userId}
                      className={`px-4 py-3.5 flex-row items-center gap-3 ${
                        idx < entries.length - 1 ? 'border-b border-line' : ''
                      } ${entry.isCurrentUser ? 'bg-primary-soft/50' : ''}`}
                    >
                      <Text className="font-mono-bold text-[12px] text-muted w-7 shrink-0">
                        #{entry.rank}
                      </Text>
                      <View className="flex-1 min-w-0 gap-0.5">
                        <View className="flex-row items-center gap-1.5">
                          <Text
                            className="font-label text-label-md text-ink"
                            style={{ flexShrink: 1 }}
                            numberOfLines={1}
                          >
                            {entry.displayName}
                          </Text>
                          {entry.isCurrentUser && (
                            <View className="px-1.5 py-0.5 rounded-full bg-primary shrink-0">
                              <Text className="font-mono-bold text-[8px] text-on-primary uppercase">
                                You
                              </Text>
                            </View>
                          )}
                        </View>
                        <Text
                          className="font-mono text-[10px] text-muted"
                          numberOfLines={1}
                        >
                          {entry.booksRead} read · {entry.thoughtsCount} notes ·{' '}
                          {entry.languagesCount} lang · {entry.currentStreak}d streak
                        </Text>
                      </View>
                      <Text className="font-headline text-title-md text-primary shrink-0">
                        {entry.totalPoints}
                      </Text>
                    </View>
                  ))
                )}
              </View>
            </StaggeredEntrance>

            <Pressable
              onPress={() => router.replace('/')}
              className="self-center py-2 px-4 rounded-full bg-surface border border-line"
            >
              <Text className="font-label text-label-sm text-primary">
                ← Back to Reading Desk
              </Text>
            </Pressable>
          </StaggeredEntrance>
        )}
      </ScrollView>
    </AppShell>
  );
}
