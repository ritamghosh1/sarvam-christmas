import { useRouter } from 'expo-router';
import { Check, ChevronDown, Globe, LogOut, MapPin, Mic, User, Volume2 } from 'lucide-react-native';
import React, { ComponentRef, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackButton, HomeButton } from '../components/BackButton';
import { LanguagePickerModal } from '../components/LanguagePicker';
import {
  AnimatedCounter,
  AnimatedSwitch,
  EditorialPress,
  StaggeredEntrance,
} from '../components/Motion';
import { useTheiaStore } from '../lib/store';
import {
  BULBUL_VOICES,
  defaultVoiceForLanguage,
  getLanguageOption,
} from '../lib/types';

export default function ProfileScreen() {
  const router = useRouter();
  const { profile, userEmail, books, notes, updateProfile, signOut } = useTheiaStore();

  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatarUrl ?? '');
  const [location, setLocation] = useState(profile?.location ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [preferredLanguage, setPreferredLanguage] = useState(
    profile?.preferredLanguage ?? 'en-IN'
  );
  const [preferredVoice, setPreferredVoice] = useState(
    profile?.preferredVoice ?? 'ishita_enhi_companion'
  );
  const [autoSpeak, setAutoSpeak] = useState(profile?.autoSpeakReplies ?? true);

  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [langModalVisible, setLangModalVisible] = useState(false);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const identityCardYRef = useRef(0);
  const fieldOffsetsRef = useRef<Record<string, number>>({});
  const focusedFieldRef = useRef<string | null>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const performScrollToField = useCallback((fieldKey: string) => {
    const fieldY = fieldOffsetsRef.current[fieldKey] ?? 0;
    const targetY = Math.max(0, identityCardYRef.current + fieldY - 24);
    scrollRef.current?.scrollTo({ y: targetY, animated: true });
  }, []);

  const scrollToIdentityField = (fieldKey: string) => {
    focusedFieldRef.current = fieldKey;
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      if (focusedFieldRef.current === fieldKey) {
        performScrollToField(fieldKey);
      }
    }, 300);
  };

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => {
      const key = focusedFieldRef.current;
      if (!key) return;
      requestAnimationFrame(() => {
        if (focusedFieldRef.current === key) {
          performScrollToField(key);
        }
      });
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      focusedFieldRef.current = null;
    });
    return () => {
      showSub.remove();
      hideSub.remove();
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    };
  }, [performScrollToField]);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.displayName);
    setAvatarUrl(profile.avatarUrl ?? '');
    setLocation(profile.location);
    setBio(profile.bio);
    setPreferredLanguage(profile.preferredLanguage);
    setPreferredVoice(profile.preferredVoice);
    setAutoSpeak(profile.autoSpeakReplies);
  }, [profile]);

  const booksRead = profile?.booksRead ?? books.filter((b) => b.status === 'finished').length;
  const booksReading =
    profile?.booksReading ?? books.filter((b) => b.status === 'reading').length;
  const notesCount = profile?.notesCount ?? notes.length;

  const initials = (displayName.trim() || userEmail || '?')
    .split(/[\s.@]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSavedToast(false);
    try {
      await updateProfile({
        display_name: displayName.trim() || null,
        avatar_url: avatarUrl.trim() || null,
        location: location.trim() || null,
        bio: bio.trim() || null,
        preferred_language: preferredLanguage,
        preferred_voice: preferredVoice,
        auto_speak_replies: autoSpeak,
      });
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={
          Platform.OS === 'ios'
            ? 'padding'
            : Platform.OS === 'android'
            ? 'height'
            : undefined
        }
      >
        <ScrollView
          ref={scrollRef}
          className="flex-1"
          contentContainerClassName="px-gutter-lg py-gutter-md gap-gutter-lg pb-gutter-xl"
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
        >
          {/* Header */}
          <View className="flex-row items-center justify-between gap-gutter-sm">
            <View className="flex-row items-center gap-gutter-md flex-1 min-w-0">
              <BackButton size={38} label="Back" />
              <Text
                className="font-headline text-headline-sm text-ink"
                style={{ flexShrink: 1 }}
                numberOfLines={1}
              >
                Profile &amp; Voice
              </Text>
            </View>

            <View className="flex-row items-center gap-gutter-sm shrink-0">
              {savedToast && (
                <View className="flex-row items-center gap-1 px-gutter-md py-1 rounded-full bg-success-soft">
                  <Check size={13} color="#1B5E37" strokeWidth={2.3} />
                  <Text className="font-label text-[11px] text-on-success-soft">
                    Saved
                  </Text>
                </View>
              )}
              <HomeButton size={36} />
            </View>
          </View>

        {/* Avatar + Live Reading Stats */}
        <StaggeredEntrance delay={0} offsetY={12}>
        <View className="web-spotlight web-card-hover bg-surface border border-line rounded-lg p-gutter-lg items-center gap-gutter-md">
          <View className="w-20 h-20 rounded-full bg-primary-soft border border-line items-center justify-center overflow-hidden">
            {avatarUrl.trim() ? (
              <Image
                source={{ uri: avatarUrl.trim() }}
                style={{ width: 80, height: 80 }}
                resizeMode="cover"
              />
            ) : initials ? (
              <Text className="font-headline text-headline-lg text-primary">
                {initials}
              </Text>
            ) : (
              <User size={28} color="#005552" />
            )}
          </View>

          <View className="items-center gap-gutter-xs">
            <Text className="font-headline text-headline-sm text-ink">
              {displayName.trim() || 'Reader'}
            </Text>
            <Text className="font-mono text-[11px] text-muted">
              {userEmail ?? profile?.email ?? ''}
            </Text>
            {location.trim() ? (
              <View className="flex-row items-center gap-1">
                <MapPin size={12} color="#67635C" />
                <Text className="font-body text-body-sm text-ink-2">
                  {location.trim()}
                </Text>
              </View>
            ) : null}
          </View>

          <View className="flex-row w-full border-t border-line pt-gutter-md justify-around">
            <View className="items-center">
              <AnimatedCounter
                value={booksRead}
                className="font-headline text-headline-md text-ink"
              />
              <Text className="font-mono-bold text-[10px] text-muted">
                READ
              </Text>
            </View>
            <View className="items-center">
              <AnimatedCounter
                value={booksReading}
                className="font-headline text-headline-md text-ink"
              />
              <Text className="font-mono-bold text-[10px] text-muted">
                READING
              </Text>
            </View>
            <View className="items-center">
              <AnimatedCounter
                value={notesCount}
                className="font-headline text-headline-md text-ink"
              />
              <Text className="font-mono-bold text-[10px] text-muted">
                THOUGHTS
              </Text>
            </View>
          </View>
        </View>
        </StaggeredEntrance>

        {/* Identity Fields */}
        <StaggeredEntrance delay={60} offsetY={12}>
        <View
          className="bg-surface border border-line rounded-lg p-gutter-lg gap-gutter-md"
          onLayout={(e) => {
            identityCardYRef.current = e.nativeEvent.layout.y;
          }}
        >
          <Text className="font-title text-title-md text-ink">About You</Text>

          <View
            className="gap-1"
            onLayout={(e) => {
              fieldOffsetsRef.current.displayName = e.nativeEvent.layout.y;
            }}
          >
            <Text className="font-mono-bold text-[11px] text-muted">NAME</Text>
            <TextInput
              value={displayName}
              onChangeText={setDisplayName}
              onFocus={() => scrollToIdentityField('displayName')}
              onBlur={() => {
                if (focusedFieldRef.current === 'displayName') {
                  focusedFieldRef.current = null;
                }
              }}
              placeholder="Your name"
              placeholderTextColor="#757069"
              className="font-body text-body-md text-ink bg-background border border-line rounded-DEFAULT px-gutter-md py-gutter-sm"
            />
          </View>

          <View
            className="gap-1"
            onLayout={(e) => {
              fieldOffsetsRef.current.avatarUrl = e.nativeEvent.layout.y;
            }}
          >
            <Text className="font-mono-bold text-[11px] text-muted">
              PHOTO URL (OPTIONAL)
            </Text>
            <TextInput
              value={avatarUrl}
              onChangeText={setAvatarUrl}
              onFocus={() => scrollToIdentityField('avatarUrl')}
              onBlur={() => {
                if (focusedFieldRef.current === 'avatarUrl') {
                  focusedFieldRef.current = null;
                }
              }}
              placeholder="https://..."
              placeholderTextColor="#757069"
              autoCapitalize="none"
              className="font-body text-body-sm text-ink bg-background border border-line rounded-DEFAULT px-gutter-md py-gutter-sm"
            />
          </View>

          <View
            className="gap-1"
            onLayout={(e) => {
              fieldOffsetsRef.current.location = e.nativeEvent.layout.y;
            }}
          >
            <Text className="font-mono-bold text-[11px] text-muted">
              LOCATION
            </Text>
            <TextInput
              value={location}
              onChangeText={setLocation}
              onFocus={() => scrollToIdentityField('location')}
              onBlur={() => {
                if (focusedFieldRef.current === 'location') {
                  focusedFieldRef.current = null;
                }
              }}
              placeholder="City, Country"
              placeholderTextColor="#757069"
              className="font-body text-body-md text-ink bg-background border border-line rounded-DEFAULT px-gutter-md py-gutter-sm"
            />
          </View>

          <View
            className="gap-1"
            onLayout={(e) => {
              fieldOffsetsRef.current.bio = e.nativeEvent.layout.y;
            }}
          >
            <Text className="font-mono-bold text-[11px] text-muted">BIO</Text>
            <TextInput
              value={bio}
              onChangeText={setBio}
              onFocus={() => scrollToIdentityField('bio')}
              onBlur={() => {
                if (focusedFieldRef.current === 'bio') {
                  focusedFieldRef.current = null;
                }
              }}
              placeholder="What genres or authors keep you up reading?"
              placeholderTextColor="#757069"
              multiline
              className="font-body text-body-md text-ink bg-background border border-line rounded-DEFAULT px-gutter-md py-gutter-sm"
            />
          </View>
        </View>
        </StaggeredEntrance>

        {/* Language & Voice Preferences */}
        <StaggeredEntrance delay={120} offsetY={12}>
        <View className="bg-surface border border-line rounded-lg p-gutter-lg gap-gutter-md">
          <View className="flex-row items-center gap-gutter-xs">
            <Mic size={16} color="#B84E1E" strokeWidth={2} />
            <Text className="font-title text-title-md text-ink">
              Language &amp; Voice
            </Text>
          </View>

          <View className="gap-gutter-sm">
            <Text className="font-mono-bold text-[11px] text-muted">
              SPEECH &amp; RESPONSE LANGUAGE (SAARAS:V4)
            </Text>
            <Pressable
              onPress={() => setLangModalVisible(true)}
              className="flex-row items-center justify-between gap-gutter-sm bg-background border border-line rounded-md px-gutter-md py-3 active:bg-surface-2"
            >
              <View className="flex-row items-center gap-gutter-sm flex-1 min-w-0">
                <Globe size={16} color="#005552" />
                <View className="flex-1 min-w-0">
                  <Text
                    className="font-label text-label-md text-ink"
                    numberOfLines={1}
                  >
                    {getLanguageOption(preferredLanguage).label}
                  </Text>
                  <Text
                    className="font-mono text-[10px] text-muted"
                    numberOfLines={1}
                  >
                    {getLanguageOption(preferredLanguage).native} · {preferredLanguage}
                  </Text>
                </View>
              </View>
              <ChevronDown size={16} color="#67635C" className="shrink-0" />
            </Pressable>
          </View>

          <View className="gap-gutter-sm">
            <Text className="font-mono-bold text-[11px] text-muted">
              ASSISTANT &amp; RECAP VOICE (BULBUL:V4-FLASH)
            </Text>
            <View className="flex-row flex-wrap gap-gutter-sm">
              {BULBUL_VOICES.map((voice) => {
                const active = preferredVoice === voice.id;
                return (
                  <Pressable
                    key={voice.id}
                    onPress={() => setPreferredVoice(voice.id)}
                    style={{ maxWidth: '100%' }}
                    className={`px-gutter-md py-2 rounded-md border ${
                      active
                        ? 'bg-terracotta-soft border-terracotta'
                        : 'bg-background border-line'
                    }`}
                  >
                    <Text
                      style={{ flexShrink: 1 }}
                      className={`font-label text-label-sm ${
                        active ? 'text-on-terracotta-soft' : 'text-ink'
                      }`}
                    >
                      {voice.label}
                    </Text>
                    <Text
                      style={{ flexShrink: 1 }}
                      className="font-mono text-[10px] text-muted"
                    >
                      {voice.vibe}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View className="flex-row items-center justify-between gap-gutter-sm pt-gutter-sm border-t border-line">
            <View className="flex-row items-center gap-gutter-sm flex-1 min-w-0">
              <Volume2 size={18} color="#005552" strokeWidth={1.9} />
              <View className="flex-1 min-w-0">
                <Text className="font-label text-label-md text-ink">
                  Speak replies automatically
                </Text>
                <Text className="font-body text-body-sm text-ink-2">
                  Play short Bulbul audio replies during voice turns
                </Text>
              </View>
            </View>
            <AnimatedSwitch
              value={autoSpeak}
              onValueChange={() => setAutoSpeak((v) => !v)}
              accessibilityLabel="Speak replies automatically"
            />
          </View>
        </View>
        </StaggeredEntrance>

        {error && (
          <View className="bg-terracotta-soft border border-terracotta/30 rounded-md p-gutter-md">
            <Text className="font-body text-body-sm text-on-terracotta-soft">
              {error}
            </Text>
          </View>
        )}

        <EditorialPress
          onPress={handleSave}
          disabled={saving}
          className={`py-gutter-md rounded-md items-center ${
            saving ? 'bg-line' : 'bg-primary web-magnetic web-cta-shimmer'
          }`}
        >
          {saving ? (
            <ActivityIndicator color="#FFFDF9" />
          ) : (
            <Text className="font-label text-label-lg text-on-primary">
              Save Profile &amp; Voice
            </Text>
          )}
        </EditorialPress>

        <Pressable
          onPress={async () => {
            await signOut();
            router.replace('/');
          }}
          className="flex-row items-center justify-center gap-gutter-xs py-gutter-md rounded-md bg-surface border border-line"
        >
          <LogOut size={15} color="#67635C" strokeWidth={2} />
          <Text className="font-label text-label-md text-ink-2">Sign out</Text>
        </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>

      <LanguagePickerModal
        visible={langModalVisible}
        selectedCode={preferredLanguage}
        onSelect={(opt) => {
          setPreferredLanguage(opt.code);
          setPreferredVoice(defaultVoiceForLanguage(opt.code));
        }}
        onClose={() => setLangModalVisible(false)}
      />
    </SafeAreaView>
  );
}
