import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ActiveDriverMissionRow, DriverProfileRow, OpenDriverMissionRow } from '@redgo/shared';
import { colors } from '../constants/theme';
import { useRedgoAuth } from '../context/RedgoAuthContext';
import { useTheme } from '../context/ThemeContext';
import { authEnabled } from '../services/auth';
import { DriverMissionMap } from './DriverMissionMap';
import { subscribeLiveEvents } from '../services/liveSync';
import { playNewMissionAlert } from '../services/soundAlert';
import {
  acceptDriverMission,
  callCustomer,
  DriverEarningsSummary,
  DriverOrderFeeBreakdown,
  DriverOrderItem,
  estimateOpenMissionDriverFeeMillimes,
  fetchDriverEarningsSummary,
  fetchMissionFeeBreakdown,
  fetchMissionLocationDetails,
  fetchMissionOrderItems,
  fetchOpenMissionDetailsBatch,
  finalizeMissionAndRecord,
  getDriverProfile,
  getMyActiveDriverMission,
  listOpenDriverMissions,
  MissionLocationDetails,
  OpenMissionDetail,
  openGoogleMapsTurnByTurn,
  openNavigationApp,
  setDriverOnline,
  subscribeDriverUpdates,
  updateDriverMissionStatus,
} from '../services/driverMissions';
import { DriverReviewsSummary, fetchDriverReviews } from '../services/driverReviews';
import { fetchUnreadNotificationsCount, subscribeToMyNotifications } from '../services/notifications';
import { markMissionReadyForCash } from '../services/cashPayment';
import { formatMillimes } from '../services/cart';
import { requireSupabase } from '../services/supabase';

type DriverAppViewProps = {
  userId: string | null;
  isPreview: boolean;
  isLoading: boolean;
  sessionError: string | null;
  canSwitchSpace: boolean;
  onSwitchSpace: () => void;
};

function formatClockHHMM(date = new Date()): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function formatTimeAgo(isoDate?: string | null): string {
  if (!isoDate) return 'En direct';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000));
  if (diffSec < 60) return "À l'instant";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Il y a ${mins} min`;
  const hours = Math.floor(mins / 60);
  return `Il y a ${hours} h`;
}

function formatElapsedMMSS(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function DriverAppView({
  userId,
  isPreview,
  isLoading,
  sessionError,
  canSwitchSpace,
  onSwitchSpace,
}: DriverAppViewProps) {
  const insets = useSafeAreaInsets();
  const { palette, isDark } = useTheme();
  const [profile, setProfile] = useState<DriverProfileRow | null>(null);
  const [activeMission, setActiveMission] = useState<ActiveDriverMissionRow | null>(null);
  const [openMissions, setOpenMissions] = useState<OpenDriverMissionRow[]>([]);
  const knownOpenMissionIdsRef = useRef<Set<string>>(new Set());
  const [openMissionDetails, setOpenMissionDetails] = useState<Record<string, OpenMissionDetail>>({});
  const [todayEarnings, setTodayEarnings] = useState<DriverEarningsSummary>({
    todayMillimes: 0,
    todayCount: 0,
    weekMillimes: 0,
    weekCount: 0,
    allTimeMillimes: 0,
    allTimeCount: 0,
    cashCollectedMillimes: 0,
    rating: null,
    reviewsCount: 0,
    vehicleModel: '',
  });
  const [reviewsSummary, setReviewsSummary] = useState<DriverReviewsSummary>({
    averageRating: null,
    totalReviews: 0,
    reviews: [],
  });
  const [isLoadingMissions, setIsLoadingMissions] = useState(false);
  const hasLoadedOnceRef = useRef(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [missionItems, setMissionItems] = useState<DriverOrderItem[]>([]);
  const [isLoadingItems, setIsLoadingItems] = useState(false);
  const [missionLocations, setMissionLocations] = useState<MissionLocationDetails | null>(null);
  const [feeBreakdown, setFeeBreakdown] = useState<DriverOrderFeeBreakdown | null>(null);
  const [liveClock, setLiveClock] = useState(() => formatClockHHMM());
  const [activeElapsedSec, setActiveElapsedSec] = useState(0);
  const [expandedOpenMapId, setExpandedOpenMapId] = useState<string | null>(null);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);

  useFocusEffect(
    useCallback(() => {
      if (!userId || isPreview) {
        setUnreadNotifCount(0);
        return;
      }
      void fetchUnreadNotificationsCount(userId).then(setUnreadNotifCount);
      return subscribeToMyNotifications(
        userId,
        () => void fetchUnreadNotificationsCount(userId).then(setUnreadNotifCount),
        () => void fetchUnreadNotificationsCount(userId).then(setUnreadNotifCount),
      );
    }, [userId, isPreview]),
  );

  // Horloge temps réel + chronomètre de mission active
  useEffect(() => {
    const timer = setInterval(() => {
      setLiveClock(formatClockHHMM());
      if (activeMission) {
        setActiveElapsedSec((prev) => prev + 1);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [activeMission]);

  useEffect(() => {
    setActiveElapsedSec(0);
  }, [activeMission?.mission_id]);

  // Charger les articles, coordonnées et répartition des parts dès qu'une mission est active
  useEffect(() => {
    if (!activeMission) {
      setMissionItems([]);
      setMissionLocations(null);
      setFeeBreakdown(null);
      return;
    }
    if (activeMission.target_id) {
      setIsLoadingItems(true);
      fetchMissionOrderItems(activeMission.target_id)
        .then((items) => {
          setMissionItems(items);
          const uniqueBusinesses = new Set(items.map((i) => i.businessName).filter(Boolean)).size || 1;
          if (activeMission.mission_type === 'delivery') {
            return fetchMissionFeeBreakdown(
              activeMission.target_id,
              activeMission.amount_millimes,
              uniqueBusinesses
            ).then(setFeeBreakdown);
          }
          setFeeBreakdown(null);
        })
        .catch(() => setMissionItems([]))
        .finally(() => setIsLoadingItems(false));

      fetchMissionLocationDetails(activeMission.target_id)
        .then(setMissionLocations)
        .catch(() => setMissionLocations(null));
    } else {
      setMissionItems([]);
      setMissionLocations(null);
      setFeeBreakdown(null);
    }
  }, [activeMission?.target_id, activeMission?.mission_type, activeMission?.amount_millimes]);

  const { user, profile: authProfile, signOut } = useRedgoAuth();
  const name = authProfile?.full_name || (user?.user_metadata?.full_name as string) || 'Chauffeur REDGO';
  const phone = authProfile?.phone || user?.phone || '+216 98 000 000';

  const refresh = useCallback(async () => {
    if (isPreview || !userId) {
      const summary = await fetchDriverEarningsSummary();
      setTodayEarnings(summary);
      setOpenMissions([]);
      return;
    }
    setError(null);
    if (!hasLoadedOnceRef.current) {
      setIsLoadingMissions(true);
    }
    try {
      const [nextProfile, nextActive, earningsSummary, nextReviews] = await Promise.all([
        getDriverProfile(userId).catch(() => null),
        getMyActiveDriverMission().catch(() => null),
        fetchDriverEarningsSummary(userId).catch(() => null),
        fetchDriverReviews(userId).catch(() => null),
      ]);

      if (nextProfile) setProfile(nextProfile);
      setActiveMission(nextActive);
      if (earningsSummary) setTodayEarnings(earningsSummary);
      if (nextReviews) setReviewsSummary(nextReviews);

      const isOnline = nextProfile ? nextProfile.is_online : true;
      if (isOnline && !nextActive) {
        const nextOpen = await listOpenDriverMissions();
        if (hasLoadedOnceRef.current) {
          const hasNewMission = nextOpen.some((m) => !knownOpenMissionIdsRef.current.has(m.mission_id));
          if (hasNewMission) {
            playNewMissionAlert();
          }
        }
        knownOpenMissionIdsRef.current = new Set(nextOpen.map((m) => m.mission_id));
        setOpenMissions(nextOpen);
        if (nextOpen.length > 0) {
          const detailsMap = await fetchOpenMissionDetailsBatch(nextOpen).catch(() => ({}));
          setOpenMissionDetails(detailsMap);
        } else {
          setOpenMissionDetails({});
        }
      } else {
        setOpenMissions([]);
        setOpenMissionDetails({});
      }
    } catch (cause) {
      setError(errorMessage(cause));
      setOpenMissions([]);
    } finally {
      hasLoadedOnceRef.current = true;
      setIsLoadingMissions(false);
      setIsRefreshing(false);
    }
  }, [isPreview, userId]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
      const unsubscribe = subscribeDriverUpdates(() => {
        void refresh();
      });

      let client: ReturnType<typeof requireSupabase> | null = null;
      let channel: any = null;
      let debounceTimer: ReturnType<typeof setTimeout> | null = null;
      let fallbackInterval: ReturnType<typeof setInterval> | null = null;
      const scheduleRealtimeRefresh = () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          void refresh();
        }, 150);
      };

      if (userId && !isPreview) {
        try {
          client = requireSupabase();
          const channelName = `driver-live-${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          channel = client
            .channel(channelName)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'driver_missions' }, scheduleRealtimeRefresh)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_orders' }, scheduleRealtimeRefresh)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_order_stops' }, scheduleRealtimeRefresh)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'scooter_rides' }, scheduleRealtimeRefresh)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'driver_reviews' }, scheduleRealtimeRefresh)
            .on(
              'postgres_changes',
              { event: 'UPDATE', schema: 'public', table: 'driver_profiles', filter: `id=eq.${userId}` },
              scheduleRealtimeRefresh,
            )
            .subscribe((status) => {
              if (status === 'SUBSCRIBED' && fallbackInterval) {
                clearInterval(fallbackInterval);
                fallbackInterval = null;
              }
              if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && !fallbackInterval) {
                fallbackInterval = setInterval(() => {
                  void refresh();
                }, 4000);
              }
            });
        } catch {
          // Ignorer si client non prêt
        }
      }

      const unsubscribeBroadcast = subscribeLiveEvents(
        ['mission_created', 'mission_updated', 'order_updated', 'ride_updated'],
        scheduleRealtimeRefresh,
      );

      const appStateSub = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          void refresh();
        }
      });

      return () => {
        unsubscribe();
        unsubscribeBroadcast();
        appStateSub.remove();
        if (debounceTimer) clearTimeout(debounceTimer);
        if (fallbackInterval) clearInterval(fallbackInterval);
        if (client && channel) {
          void client.removeChannel(channel);
        }
      };
    }, [refresh, userId, isPreview]),
  );

  const onPullRefresh = useCallback(() => {
    setIsRefreshing(true);
    void refresh();
  }, [refresh]);

  const perform = async (action: () => Promise<void>) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleOnline = async () => {
    if (!profile || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const updated = await setDriverOnline(profile.user_id, !profile.is_online);
      setProfile(updated);
      setNotice(updated.is_online ? 'Vous êtes maintenant EN LIGNE. Les missions s’affichent en direct.' : 'Vous êtes HORS LIGNE.');
      setTimeout(() => setNotice(null), 3500);

      if (updated.is_online && !activeMission) {
        const missions = await listOpenDriverMissions();
        setOpenMissions(missions);
      } else {
        setOpenMissions([]);
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setIsSubmitting(false);
    }
  };

  const isOnline = profile?.is_online ?? true;

  const performActiveMissionStep = () => {
    if (!activeMission) return;
    if (activeMission.mission_status === 'assigned') {
      void perform(() => updateDriverMissionStatus(activeMission.mission_id, 'accepted'));
    } else if (activeMission.mission_status === 'accepted') {
      void perform(() => updateDriverMissionStatus(activeMission.mission_id, 'in_progress'));
    } else if (activeMission.mission_status === 'in_progress') {
      if (isReady) {
        void handleDirectCashComplete();
      } else {
        void perform(() => markMissionReadyForCash(activeMission.mission_id));
      }
    }
  };

  // Clôture dynamique directe de la mission
  const handleDirectCashComplete = async () => {
    if (!activeMission || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const completed = await finalizeMissionAndRecord(activeMission);
      setNotice(`Mission ${completed.reference} clôturée ! +${formatMillimes(completed.driverEarningsMillimes)} ajoutés à vos gains.`);
      setTimeout(() => setNotice(null), 4000);
      setActiveMission(null);
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setIsSubmitting(false);
    }
  };

  const isReady = activeMission ? isReadyForCash(activeMission) : false;

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: Math.max(insets.top, 16),
          paddingBottom: Math.max(insets.bottom, 24) + 60,
        },
      ]}
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={onPullRefresh}
          tintColor={colors.primary}
          colors={[colors.primary]}
        />
      }
    >
      {/* Header Chauffeur */}
      <View style={styles.header}>
        <View style={styles.identity}>
          <Image
            source={isDark ? require('../assets/logo-dark.png') : require('../assets/logo-light.png')}
            style={styles.logoImage}
            contentFit="contain"
          />
          <View>
            <View style={styles.brandRow}>
              <Text style={[styles.brandTitle, { color: palette.text }]}>REDGO</Text>
              <View style={styles.driverBadge}>
                <Text style={styles.driverBadgeText}>CHAUFFEUR</Text>
              </View>
            </View>
            <Text style={[styles.driverName, { color: palette.textSecondary }]}>
              Bonjour, {name.split(' ')[0]} · {liveClock}
            </Text>
          </View>
        </View>

        <View style={styles.headerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Notifications"
            onPress={() => router.push('/notifications')}
            style={[styles.actionBtn, { backgroundColor: palette.card, borderColor: palette.border, position: 'relative' }]}
          >
            <Ionicons name="notifications-outline" size={19} color={palette.text} />
            {unreadNotifCount > 0 ? (
              <View
                style={{
                  position: 'absolute',
                  right: 3,
                  top: 3,
                  minWidth: 15,
                  height: 15,
                  borderRadius: 8,
                  backgroundColor: colors.primary,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 3,
                }}
              >
                <Text style={{ color: '#fff', fontSize: 9, fontWeight: '900' }}>
                  {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                </Text>
              </View>
            ) : null}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/driver/profile')}
            style={[styles.avatarBtn, { overflow: 'hidden' }]}
          >
            {authProfile?.avatar_path ? (
              <Image
                source={{ uri: authProfile.avatar_path }}
                style={{ width: '100%', height: '100%' }}
                contentFit="cover"
              />
            ) : (
              <Text style={styles.avatarText}>{name.slice(0, 1).toUpperCase()}</Text>
            )}
          </Pressable>
        </View>
      </View>

      {/* Barre statut EN LIGNE / HORS LIGNE interactive */}
      <View style={[styles.statusBanner, isOnline ? styles.statusBannerOnline : styles.statusBannerOffline]}>
        <View style={styles.statusLeft}>
          <View style={[styles.statusDot, isOnline ? styles.statusDotOnline : styles.statusDotOffline]} />
          <View>
            <Text style={styles.statusTitle}>
              {isOnline ? 'VOUS ÊTES EN LIGNE' : 'VOUS ÊTES HORS LIGNE'}
            </Text>
            <Text style={styles.statusSubtitle}>
              {isOnline
                ? 'Prêt à recevoir des courses et livraisons à M\'Saken'
                : 'Passez en ligne pour recevoir des missions'}
            </Text>
          </View>
        </View>

        <Pressable
          accessibilityRole="switch"
          disabled={isSubmitting}
          onPress={() => void toggleOnline()}
          style={[styles.switchToggleBtn, isOnline ? styles.switchToggleOnline : styles.switchToggleOffline]}
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Text style={styles.switchToggleText}>{isOnline ? 'Pause' : 'Activer'}</Text>
          )}
        </Pressable>
      </View>

      {/* Notifications et alertes */}
      {notice ? (
        <View style={styles.noticeBanner}>
          <Ionicons name="checkmark-circle" size={18} color="#34D399" />
          <Text style={styles.noticeBannerText}>{notice}</Text>
        </View>
      ) : null}

      {sessionError || error ? (
        <View style={styles.errorBanner}>
          <Ionicons name="alert-circle" size={18} color="#F87171" />
          <Text style={styles.errorBannerText}>{sessionError || error}</Text>
        </View>
      ) : null}

      {/* Statistiques dynamiques (jour, semaine, note) */}
      <View style={styles.metricsRow}>
        <View style={[styles.metricCard, { backgroundColor: palette.card, borderColor: palette.border }]}>
          <View style={styles.metricIconWrap}>
            <Ionicons name="wallet-outline" size={18} color="#34D399" />
          </View>
          <Text style={[styles.metricLabel, { color: palette.textSecondary }]}>Gain aujourd’hui</Text>
          <Text style={[styles.metricValue, { color: palette.text }]}>{formatMillimes(todayEarnings.todayMillimes)}</Text>
          <Text style={{ color: palette.textSecondary, fontSize: 10, marginTop: 2 }}>
            {todayEarnings.todayCount} course{todayEarnings.todayCount > 1 ? 's' : ''}
          </Text>
        </View>

        <View style={[styles.metricCard, { backgroundColor: palette.card, borderColor: palette.border }]}>
          <View style={styles.metricIconWrap}>
            <Ionicons name="calendar-outline" size={18} color="#60A5FA" />
          </View>
          <Text style={[styles.metricLabel, { color: palette.textSecondary }]}>Gain semaine</Text>
          <Text style={[styles.metricValue, { color: palette.text }]}>{formatMillimes(todayEarnings.weekMillimes)}</Text>
          <Text style={{ color: palette.textSecondary, fontSize: 10, marginTop: 2 }}>
            {todayEarnings.weekCount} course{todayEarnings.weekCount > 1 ? 's' : ''}
          </Text>
        </View>

        <View style={[styles.metricCard, { backgroundColor: palette.card, borderColor: palette.border }]}>
          <View style={styles.metricIconWrap}>
            <Ionicons name="star" size={18} color="#FBBF24" />
          </View>
          <Text style={[styles.metricLabel, { color: palette.textSecondary }]}>Note client</Text>
          <Text style={[styles.metricValue, { color: palette.text }]}>
            {todayEarnings.rating !== null ? `${todayEarnings.rating.toFixed(1)} ★` : 'Nouveau'}
          </Text>
          <Text style={{ color: palette.textSecondary, fontSize: 10, marginTop: 2 }}>
            {todayEarnings.reviewsCount} avis
          </Text>
        </View>
      </View>

      {/* Mission en cours (avec CARTE INTERACTIVE et tracé direct) */}
      {activeMission ? (
        <View style={styles.activeCard}>
          <View style={styles.activeCardHeader}>
            <View style={styles.activePulse}>
              <View style={styles.pulseInner} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.activeHeaderBadge}>MISSION EN COURS</Text>
              <Text style={styles.activeRef}>{activeMission.reference}</Text>
            </View>
            <View style={styles.timerPill}>
              <Ionicons name="time-outline" size={12} color="#34D399" />
              <Text style={styles.timerPillText}>{formatElapsedMMSS(activeElapsedSec)}</Text>
            </View>
            <View style={styles.typeBadge}>
              <Text style={styles.typeBadgeText}>
                {activeMission.mission_type === 'delivery' ? 'FOOD/COURSES' : 'SCOOTER TAXI'}
              </Text>
            </View>
          </View>

          {/* CARTE INTERACTIVE DE LA MISSION (Guidage 100% In-App sur la carte REDGO) */}
          <DriverMissionMap
            pickupAddress={activeMission.pickup_address}
            destinationAddress={activeMission.destination_address}
            pickupCoords={missionLocations?.pickupCoords}
            destinationCoords={missionLocations?.destinationCoords}
            restaurantName={missionLocations?.restaurantName}
            businessId={missionLocations?.businessId}
            missionType={activeMission.mission_type}
            orderId={activeMission.target_id}
            driverId={userId}
            height={400}
            showExpandButton
            activeStep={
              activeMission.mission_status === 'assigned' || activeMission.mission_status === 'accepted'
                ? 'pickup'
                : 'delivery'
            }
          />

          {/* Stepper de progression */}
          <View style={styles.stepperContainer}>
            <View style={styles.stepItem}>
              <View style={[styles.stepCircle, styles.stepCircleDone]}>
                <Ionicons name="checkmark" size={14} color="#fff" />
              </View>
              <Text style={styles.stepLabelActive}>Accepté</Text>
            </View>
            <View style={styles.stepLineActive} />
            <View style={styles.stepItem}>
              <View style={[styles.stepCircle, activeMission.mission_status === 'in_progress' || isReady ? styles.stepCircleDone : styles.stepCircleCurrent]}>
                <Ionicons name={activeMission.mission_status === 'in_progress' || isReady ? "checkmark" : "arrow-forward"} size={14} color="#fff" />
              </View>
              <Text style={styles.stepLabelActive}>Retrait</Text>
            </View>
            <View style={activeMission.mission_status === 'in_progress' || isReady ? styles.stepLineActive : styles.stepLineInactive} />
            <View style={styles.stepItem}>
              <View style={[styles.stepCircle, isReady ? styles.stepCircleDone : (activeMission.mission_status === 'in_progress' ? styles.stepCircleCurrent : styles.stepCircleInactive)]}>
                <Ionicons name={isReady ? "checkmark" : "flag-outline"} size={14} color={isReady || activeMission.mission_status === 'in_progress' ? '#fff' : '#71717A'} />
              </View>
              <Text style={isReady || activeMission.mission_status === 'in_progress' ? styles.stepLabelActive : styles.stepLabelInactive}>Livraison</Text>
            </View>
          </View>

          {/* Adresses Départ / Arrivée */}
          <View style={styles.addressesWrap}>
            {activeMission.pickup_address ? (
              <View style={styles.addressBlock}>
                <View style={styles.addressIconWrapStart}>
                  <Ionicons name="storefront" size={16} color="#34D399" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.addressRoleLabel}>
                    {missionLocations?.restaurantName
                      ? `POINT DE RETRAIT · ${missionLocations.restaurantName.toUpperCase()}`
                      : 'POINT DE RETRAIT (COMMERCE)'}
                  </Text>
                  <Text style={styles.addressValueText}>{activeMission.pickup_address}</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Naviguer vers point de retrait"
                  onPress={() => void openGoogleMapsTurnByTurn(activeMission.pickup_address, missionLocations?.pickupCoords?.latitude, missionLocations?.pickupCoords?.longitude)}
                  style={styles.addressGpsBtnGreen}
                >
                  <Ionicons name="navigate" size={13} color="#10B981" />
                  <Text style={styles.addressGpsBtnTextGreen}>GPS</Text>
                </Pressable>
              </View>
            ) : null}

            <View style={styles.addressBlock}>
              <View style={styles.addressIconWrapEnd}>
                <Ionicons name="flag" size={16} color={colors.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.addressRoleLabel}>DESTINATION (CLIENT)</Text>
                <Text style={styles.addressValueText}>{activeMission.destination_address}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Naviguer vers client"
                onPress={() => void openGoogleMapsTurnByTurn(activeMission.destination_address, missionLocations?.destinationCoords?.latitude, missionLocations?.destinationCoords?.longitude)}
                style={styles.addressGpsBtnRed}
              >
                <Ionicons name="navigate" size={13} color={colors.primary} />
                <Text style={styles.addressGpsBtnTextRed}>GPS</Text>
              </Pressable>
            </View>
          </View>

          {/* LISTE DÉTAILLÉE DES ARTICLES RÉELS DU CLIENT AVEC PHOTOS */}
          {activeMission.mission_type === 'delivery' ? (
            <View style={styles.orderItemsBox}>
              <View style={styles.orderItemsHeader}>
                <View style={styles.orderItemsHeaderLeft}>
                  <Ionicons name="basket" size={17} color={colors.primary} />
                  <Text style={styles.orderItemsTitle}>
                    Articles de la commande ({missionItems.length > 0 ? missionItems.length : '1'})
                  </Text>
                </View>
                <View style={styles.verifyBadge}>
                  <Ionicons name="checkbox-outline" size={13} color="#10B981" />
                  <Text style={styles.verifyBadgeText}>À vérifier au retrait</Text>
                </View>
              </View>

              {isLoadingItems ? (
                <View style={{ paddingVertical: 14, alignItems: 'center' }}>
                  <ActivityIndicator size="small" color={colors.primary} />
                </View>
              ) : missionItems.length > 0 ? (
                <View style={styles.orderItemsList}>
                  {missionItems.map((item, idx) => (
                    <View key={item.id || idx} style={styles.orderItemRow}>
                      {item.imageUrl ? (
                        <Image
                          source={{ uri: item.imageUrl }}
                          style={styles.itemThumb}
                          contentFit="cover"
                          transition={200}
                        />
                      ) : (
                        <View style={styles.itemThumbPlaceholder}>
                          <Ionicons name="fast-food-outline" size={20} color="#71717A" />
                        </View>
                      )}
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <View style={styles.itemQtyBadge}>
                            <Text style={styles.itemQtyText}>{item.quantity}x</Text>
                          </View>
                          <Text style={styles.itemProductName} numberOfLines={1}>{item.productName}</Text>
                        </View>
                        <Text style={styles.itemBusinessName}>{item.businessName}</Text>
                        {item.selectedOptions && item.selectedOptions.length > 0 ? (
                          <View style={styles.itemOptionsWrap}>
                            {item.selectedOptions.map((opt: any, oIdx: number) => {
                              const label = typeof opt === 'string' ? opt : opt?.name || '';
                              return label ? (
                                <Text key={oIdx} style={styles.itemOptionBadge}>
                                  + {label}
                                </Text>
                              ) : null;
                            })}
                          </View>
                        ) : null}
                        {item.notes ? (
                          <Text style={styles.itemNotesText}>Note client : {item.notes}</Text>
                        ) : null}
                      </View>
                      <Text style={styles.itemPriceText}>
                        {formatMillimes(item.unitPriceMillimes * item.quantity)}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : (
                <View style={styles.orderItemsFallback}>
                  <Ionicons name="receipt-outline" size={18} color="#9CA3AF" />
                  <Text style={styles.orderItemsFallbackText}>
                    1 commande express à récupérer au commerce partenaire
                  </Text>
                </View>
              )}
            </View>
          ) : (
            <View style={styles.scooterMissionInfoBox}>
              <Ionicons name="shield-checkmark" size={17} color="#60A5FA" />
              <Text style={styles.scooterMissionInfoText}>
                Course Scooter Taxi REDGO · 1 passager · Prévoir le casque de sécurité
              </Text>
            </View>
          )}

          {/* Répartition des parts (Chacun sa part) */}
          {activeMission.mission_type === 'delivery' && feeBreakdown ? (
            <View style={styles.splitBreakdownBox}>
              <Text style={styles.splitBreakdownTitle}>
                RÉPARTITION DES PARTS ({feeBreakdown.stopsCount} point{feeBreakdown.stopsCount > 1 ? 's' : ''})
              </Text>
              <View style={styles.splitRow}>
                <Text style={styles.splitLabel}>Part Commerçant / Resto</Text>
                <Text style={styles.splitValue}>{formatMillimes(feeBreakdown.merchantShareMillimes)}</Text>
              </View>
              <View style={styles.splitRow}>
                <Text style={styles.splitLabelHighlight}>
                  Votre part Chauffeur ({feeBreakdown.stopsCount > 1 ? '2.500 + 1.000' : 'direct'})
                </Text>
                <Text style={styles.splitValueHighlight}>{formatMillimes(feeBreakdown.driverShareMillimes)}</Text>
              </View>
              <View style={styles.splitRow}>
                <Text style={styles.splitLabel}>Frais Application REDGO</Text>
                <Text style={styles.splitValue}>{formatMillimes(feeBreakdown.appFeeMillimes)}</Text>
              </View>
            </View>
          ) : null}

          {/* Contact client & Instructions de remise + Montant à encaisser */}
          {missionLocations ? (
            <View style={[styles.orderItemsBox, { marginBottom: 12 }]}>
              <View style={styles.orderItemsHeader}>
                <View style={styles.orderItemsHeaderLeft}>
                  <Ionicons name="person-circle-outline" size={18} color="#38BDF8" />
                  <Text style={styles.orderItemsTitle}>Contact & Remise client</Text>
                </View>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 }}>
                <Ionicons name="person-outline" size={15} color="#38BDF8" />
                <Text style={{ color: '#F4F4F5', fontSize: 13, fontWeight: '800', flex: 1 }} numberOfLines={1}>
                  {missionLocations.customerName || 'Client REDGO'}
                  <Text style={{ color: '#A1A1AA', fontWeight: '600' }}>
                    {' · '}{missionLocations.recipientPhone || 'Tél. non renseigné'}
                  </Text>
                </Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 6 }}>
                <Ionicons name="document-text-outline" size={15} color="#38BDF8" style={{ marginTop: 2 }} />
                <Text style={{ color: '#F4F4F5', fontSize: 13, fontWeight: '700', flex: 1, lineHeight: 18 }}>
                  Instructions :{' '}
                  <Text style={{ color: missionLocations.destinationInstructions?.trim() ? '#E4E4E7' : '#A1A1AA', fontWeight: '600' }}>
                    {missionLocations.destinationInstructions?.trim()
                      ? missionLocations.destinationInstructions.trim()
                      : 'Aucune instruction particulière'}
                  </Text>
                </Text>
              </View>
            </View>
          ) : null}

          <View style={styles.activeFooter}>
            <View>
              <Text style={styles.amountPrompt}>À ENCAISSER EN ESPÈCES</Text>
              <Text style={styles.amountBig}>{formatMillimes(activeMission.amount_millimes)}</Text>
            </View>

            <Pressable
              onPress={() => callCustomer(missionLocations?.recipientPhone || phone)}
              style={styles.callClientBtn}
            >
              <Ionicons name="call" size={16} color="#fff" />
              <Text style={styles.callClientBtnText}>Appeler client</Text>
            </Pressable>
          </View>

          {/* Actions séquentielle et clôture de mission */}
          {isReady ? (
            <View style={{ gap: 10 }}>
              <Pressable
                accessibilityRole="button"
                disabled={isSubmitting}
                onPress={() => void handleDirectCashComplete()}
                style={[styles.mainStepBtn, { backgroundColor: '#10B981' }]}
              >
                {isSubmitting ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <>
                    <Ionicons name="cash" size={20} color="#fff" />
                    <Text style={styles.mainStepBtnText}>Confirmer encaissement espèces</Text>
                  </>
                )}
              </Pressable>

              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/driver/cash-payment')}
                style={styles.scanSecondaryBtn}
              >
                <Ionicons name="qr-code-outline" size={18} color="#fff" />
                <Text style={styles.scanSecondaryBtnText}>Scanner le QR code du client</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              disabled={isSubmitting}
              onPress={performActiveMissionStep}
              style={[styles.mainStepBtn, isSubmitting && styles.disabled]}
            >
              {isSubmitting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="arrow-forward-circle" size={20} color="#fff" />
                  <Text style={styles.mainStepBtnText}>{activeMissionAction(activeMission, isReady)}</Text>
                </>
              )}
            </Pressable>
          )}

          {isReady ? (
            <Text style={styles.cashWarningHint}>
              La confirmation d’encaissement enregistre la mission dans votre historique et crédite automatiquement vos gains.
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* Radar des missions disponibles */}
      {!activeMission ? (
        <View style={styles.feedSection}>
          <View style={styles.feedHeader}>
            <View>
              <Text style={styles.feedTitle}>Missions disponibles</Text>
              <Text style={styles.feedSubtitle}>
                {openMissions.length > 0
                  ? `${openMissions.length} mission(s) prête(s) à être acceptée(s)`
                  : 'En attente de nouvelles commandes…'}
              </Text>
            </View>
            <View style={styles.liveRadarBadge}>
              <View style={styles.radarDot} />
              <Text style={styles.liveRadarText}>LIVE</Text>
            </View>
          </View>

          {isLoadingMissions ? (
            <ActivityIndicator color={colors.primary} style={{ marginVertical: 30 }} />
          ) : !isOnline ? (
            <View style={styles.offlineBox}>
              <Ionicons name="pause-circle-outline" size={34} color={colors.textSecondary} />
              <Text style={styles.offlineBoxTitle}>Vous êtes en pause</Text>
              <Text style={styles.offlineBoxSubtitle}>
                Activez votre statut « En ligne » en haut pour voir les missions en direct dans votre zone.
              </Text>
              <Pressable onPress={() => void toggleOnline()} style={styles.activateQuickBtn}>
                <Text style={styles.activateQuickBtnText}>Passer en ligne maintenant</Text>
              </Pressable>
            </View>
          ) : openMissions.length === 0 ? (
            <View style={styles.emptyBox}>
              <Ionicons name="bicycle-outline" size={38} color={colors.textSecondary} />
              <Text style={styles.emptyBoxTitle}>Aucune course en attente</Text>
              <Text style={styles.emptyBoxSubtitle}>
                Restez connecté ! Les nouvelles commandes de M'Saken et Messaadine apparaîtront ici automatiquement.
              </Text>
            </View>
          ) : (
            openMissions.map((mission) => {
              const isFood = mission.mission_type === 'delivery';
              const detail = openMissionDetails[mission.mission_id];
              const gainMillimes = detail
                ? detail.driverGainMillimes
                : isFood
                  ? estimateOpenMissionDriverFeeMillimes(mission.pickup_address)
                  : 2500;
              return (
                <View key={mission.mission_id} style={styles.feedCard}>
                  <View style={styles.feedCardTop}>
                    <View style={styles.feedCardIconWrap}>
                      <Ionicons
                        name={isFood ? 'restaurant' : 'bicycle'}
                        size={20}
                        color={colors.primary}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.feedRef}>{mission.reference}</Text>
                      <Text style={styles.feedTypeLabel}>
                        {isFood ? (detail?.shopName || 'LIVRAISON FOOD / HUB') : 'COURSE SCOOTER TAXI'} · {formatTimeAgo(mission.created_at)}
                      </Text>
                    </View>
                    <View style={styles.rewardBadge}>
                      <Text style={styles.rewardText}>
                        +{formatMillimes(gainMillimes)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.feedAddresses}>
                    <View style={styles.feedAddressRow}>
                      <Ionicons name="radio-button-on" size={14} color="#34D399" />
                      <Text style={styles.feedAddressText} numberOfLines={1}>
                        {mission.pickup_address}
                      </Text>
                    </View>
                    <View style={styles.feedAddressRow}>
                      <Ionicons name="location" size={14} color={colors.primary} />
                      <Text style={styles.feedAddressText} numberOfLines={1}>
                        {mission.destination_address}
                      </Text>
                    </View>
                  </View>

                  {/* Détails commande & articles sur la carte mission */}
                  {detail ? (
                    <View style={{ backgroundColor: '#121216', borderRadius: 12, padding: 10, marginBottom: 10, gap: 6, borderWidth: 1, borderColor: '#27272A' }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ color: '#A1A1AA', fontSize: 11, fontWeight: '700' }}>
                          {isFood ? `${detail.items.reduce((s, i) => s + i.quantity, 0)} article(s)` : `Distance ~ ${detail.distanceKm || 0} km`}
                        </Text>
                        <Text style={{ color: '#E4E4E7', fontSize: 11, fontWeight: '800' }}>
                          À encaisser : {formatMillimes(detail.totalAmountMillimes)}
                        </Text>
                      </View>
                      {detail.items.length > 0 ? (
                        <View style={{ gap: 6, marginTop: 2 }}>
                          {detail.items.slice(0, 4).map((it) => (
                            <View key={it.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                              {it.imageUrl ? (
                                <Image
                                  source={{ uri: it.imageUrl }}
                                  style={{ width: 28, height: 28, borderRadius: 6, backgroundColor: '#27272A' }}
                                  contentFit="cover"
                                />
                              ) : (
                                <View style={{ width: 28, height: 28, borderRadius: 6, backgroundColor: '#27272A', alignItems: 'center', justifyContent: 'center' }}>
                                  <Ionicons name="fast-food-outline" size={14} color="#A1A1AA" />
                                </View>
                              )}
                              <Text style={{ color: '#F4F4F5', fontSize: 12, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                                {it.quantity}x {it.productName}
                              </Text>
                            </View>
                          ))}
                          {detail.items.length > 4 ? (
                            <Text style={{ color: '#A1A1AA', fontSize: 11 }}>
                              + {detail.items.length - 4} autre(s) article(s)
                            </Text>
                          ) : null}
                        </View>
                      ) : null}
                      {detail.instructions?.trim() ? (
                        <Text style={{ color: '#93C5FD', fontSize: 11, marginTop: 2 }} numberOfLines={2}>
                          Note client : {detail.instructions.trim()}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}

                  {expandedOpenMapId === mission.mission_id ? (
                    <View style={{ marginBottom: 10 }}>
                      <DriverMissionMap
                        pickupAddress={mission.pickup_address}
                        destinationAddress={mission.destination_address}
                        missionType={mission.mission_type}
                        orderId={mission.mission_id}
                        height={260}
                        showExpandButton={false}
                      />
                    </View>
                  ) : null}

                  <View style={styles.feedActions}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() =>
                        setExpandedOpenMapId(
                          expandedOpenMapId === mission.mission_id ? null : mission.mission_id
                        )
                      }
                      style={styles.mapPreviewBtn}
                    >
                      <Ionicons
                        name="map-outline"
                        size={16}
                        color={expandedOpenMapId === mission.mission_id ? colors.primary : '#D4D4D8'}
                      />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={isSubmitting}
                      onPress={() => void perform(() => acceptDriverMission(mission.mission_id))}
                      style={[styles.acceptBtn, { flex: 1 }, isSubmitting && styles.disabled]}
                    >
                      <Ionicons name="checkmark-sharp" size={17} color="#fff" />
                      <Text style={styles.acceptBtnText}>Accepter la course</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })
          )}
        </View>
      ) : null}

      {/* Avis & Score des clients (100% dynamique) */}
      <View style={styles.shortcutsSection}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={[styles.shortcutsTitle, { color: palette.text }]}>Avis des clients</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Ionicons name="star" size={14} color="#FBBF24" />
            <Text style={{ color: palette.text, fontSize: 13, fontWeight: '800' }}>
              {reviewsSummary.averageRating !== null
                ? `${reviewsSummary.averageRating.toFixed(1)} (${reviewsSummary.totalReviews} avis)`
                : 'Aucun avis'}
            </Text>
          </View>
        </View>

        {reviewsSummary.reviews.length === 0 ? (
          <View style={{ backgroundColor: palette.card, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: palette.border }}>
            <Text style={{ color: palette.textSecondary, fontSize: 12 }}>
              Les notes et commentaires laissés par les clients après livraison apparaîtront ici en direct.
            </Text>
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            {reviewsSummary.reviews.slice(0, 5).map((rev) => (
              <View
                key={rev.id}
                style={{
                  backgroundColor: palette.card,
                  borderRadius: 14,
                  padding: 12,
                  borderWidth: 1,
                  borderColor: palette.border,
                  gap: 6,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Ionicons
                        key={s}
                        name={s <= rev.rating ? 'star' : 'star-outline'}
                        size={13}
                        color={s <= rev.rating ? '#FBBF24' : '#64748B'}
                      />
                    ))}
                  </View>
                  <Text style={{ color: palette.textSecondary, fontSize: 11 }}>
                    {rev.customerName} · #{rev.reference}
                  </Text>
                </View>
                {rev.comment ? (
                  <Text style={{ color: palette.text, fontSize: 12, lineHeight: 17 }}>
                    « {rev.comment} »
                  </Text>
                ) : (
                  <Text style={{ color: palette.textSecondary, fontSize: 11, fontStyle: 'italic' }}>
                    Note attribuée sans commentaire
                  </Text>
                )}
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Raccourcis Chauffeur & Gestion */}
      <View style={styles.shortcutsSection}>
        <Text style={styles.shortcutsTitle}>Outils & Paramètres Chauffeur</Text>

        <Pressable
          style={styles.shortcutRow}
          onPress={() => router.push('/driver/cash-payment')}
        >
          <View style={styles.shortcutIconWrap}>
            <Ionicons name="qr-code-outline" size={20} color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.shortcutName}>Scanner un paiement QR</Text>
            <Text style={styles.shortcutDesc}>Valider un encaissement espèces direct</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
        </Pressable>

        <Pressable
          style={styles.shortcutRow}
          onPress={() => router.push('/driver/history')}
        >
          <View style={styles.shortcutIconWrap}>
            <Ionicons name="time-outline" size={20} color="#60A5FA" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.shortcutName}>Historique des courses</Text>
            <Text style={styles.shortcutDesc}>Voir toutes vos missions terminées</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
        </Pressable>

        <Pressable
          style={styles.shortcutRow}
          onPress={() => router.push('/driver/earnings')}
        >
          <View style={styles.shortcutIconWrap}>
            <Ionicons name="cash-outline" size={20} color="#34D399" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.shortcutName}>Mes gains & relevés</Text>
            <Text style={styles.shortcutDesc}>Suivi dynamique des gains et commissions</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
        </Pressable>

        {canSwitchSpace ? (
          <Pressable
            accessibilityRole="button"
            onPress={onSwitchSpace}
            style={styles.switchSpaceBtn}
          >
            <Ionicons name="swap-horizontal-outline" size={19} color={colors.primary} />
            <Text style={styles.switchSpaceText}>Passer à l’espace client</Text>
          </Pressable>
        ) : null}

        {authEnabled ? (
          <Pressable
            accessibilityRole="button"
            disabled={isSubmitting}
            style={styles.logoutBtn}
            onPress={() => void signOut()}
          >
            <Text style={styles.logoutBtnText}>Se déconnecter</Text>
          </Pressable>
        ) : null}
      </View>
    </ScrollView>
  );
}

function isReadyForCash(mission: ActiveDriverMissionRow) {
  return (
    mission.service_status === 'delivered' ||
    mission.service_status === 'ride_completed' ||
    mission.service_status === 'cash_collected'
  );
}

function activeMissionAction(mission: ActiveDriverMissionRow, isReady: boolean) {
  if (mission.mission_status === 'assigned') return 'Confirmer prise en charge';
  if (mission.mission_status === 'accepted') return 'Démarrer le trajet vers le point de retrait';
  return isReady ? 'Confirmer encaissement espèces' : 'Arrivé chez le client · Demander paiement';
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Impossible de mettre à jour le statut chauffeur.';
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0B0B0E' },
  content: { paddingHorizontal: 16, paddingTop: 20, paddingBottom: 40 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logoImage: { width: 48, height: 36, backgroundColor: 'transparent' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandTitle: { color: '#fff', fontSize: 18, fontWeight: '900', letterSpacing: 1.5 },
  driverBadge: {
    backgroundColor: 'rgba(255, 32, 42, 0.2)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  driverBadgeText: { color: colors.primary, fontSize: 9, fontWeight: '900' },
  driverName: { color: colors.textSecondary, fontSize: 12, marginTop: 2 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  actionBtn: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: '#18181E',
    borderWidth: 1,
    borderColor: '#26262F',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarBtn: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#fff', fontSize: 16, fontWeight: '900' },

  // Status Banner
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 16,
  },
  statusBannerOnline: {
    backgroundColor: '#0E2419',
    borderColor: '#10B981',
  },
  statusBannerOffline: {
    backgroundColor: '#1E1618',
    borderColor: '#3F2226',
  },
  statusLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  statusDot: { width: 12, height: 12, borderRadius: 6 },
  statusDotOnline: { backgroundColor: '#10B981' },
  statusDotOffline: { backgroundColor: '#EF4444' },
  statusTitle: { color: '#fff', fontSize: 13, fontWeight: '900', letterSpacing: 0.8 },
  statusSubtitle: { color: '#9CA3AF', fontSize: 11, marginTop: 2 },
  switchToggleBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 12,
  },
  switchToggleOnline: { backgroundColor: '#EF4444' },
  switchToggleOffline: { backgroundColor: '#10B981' },
  switchToggleText: { color: '#fff', fontSize: 12, fontWeight: '900' },

  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#0F291E',
    borderColor: '#1E4A35',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  noticeBannerText: { color: '#6EE7B7', fontSize: 12, fontWeight: '700' },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#2A1417',
    borderColor: '#552127',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  errorBannerText: { color: '#FCA5A5', fontSize: 12, fontWeight: '700' },

  // Metrics
  metricsRow: { flexDirection: 'row', gap: 10, marginBottom: 18 },
  metricCard: {
    flex: 1,
    backgroundColor: '#141419',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#24242E',
    padding: 12,
  },
  metricIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#1C1C24',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  metricLabel: { color: '#71717A', fontSize: 10, fontWeight: '700', textTransform: 'uppercase' },
  metricValue: { color: '#fff', fontSize: 14, fontWeight: '900', marginTop: 4 },

  // Active Mission Card
  activeCard: {
    backgroundColor: '#16161D',
    borderRadius: 20,
    borderWidth: 2,
    borderColor: colors.primary,
    padding: 16,
    marginBottom: 20,
    shadowColor: colors.primary,
    shadowOpacity: 0.25,
    shadowRadius: 15,
  },
  activeCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
  activePulse: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 32, 42, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseInner: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  activeHeaderBadge: { color: colors.primary, fontSize: 10, fontWeight: '900', letterSpacing: 1 },
  activeRef: { color: '#fff', fontSize: 15, fontWeight: '900', marginTop: 2 },
  typeBadge: {
    backgroundColor: '#261416',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#4A1D20',
  },
  typeBadgeText: { color: '#FFB3BA', fontSize: 9, fontWeight: '800' },

  // Stepper
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#101015',
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
  },
  stepItem: { alignItems: 'center', gap: 4 },
  stepCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCircleDone: { backgroundColor: '#10B981' },
  stepCircleCurrent: { backgroundColor: colors.primary },
  stepCircleInactive: { backgroundColor: '#26262F' },
  stepLineActive: { flex: 1, height: 2, backgroundColor: '#10B981', marginHorizontal: 8 },
  stepLineInactive: { flex: 1, height: 2, backgroundColor: '#26262F', marginHorizontal: 8 },
  stepLabelActive: { color: '#fff', fontSize: 10, fontWeight: '800' },
  stepLabelInactive: { color: '#71717A', fontSize: 10 },

  // Addresses
  addressesWrap: { gap: 10, marginBottom: 14 },
  addressBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#111116',
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: '#22222B',
  },
  addressIconWrapStart: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#102B1D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addressIconWrapEnd: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#2B1316',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addressRoleLabel: { color: '#71717A', fontSize: 9, fontWeight: '800' },
  addressValueText: { color: '#fff', fontSize: 12, fontWeight: '700', marginTop: 2 },
  addressGpsBtnGreen: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.4)',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  addressGpsBtnTextGreen: {
    color: '#34D399',
    fontSize: 11,
    fontWeight: '800',
  },
  addressGpsBtnRed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 32, 42, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(255, 32, 42, 0.4)',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  addressGpsBtnTextRed: {
    color: colors.primary,
    fontSize: 11,
    fontWeight: '800',
  },
  gpsSmallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#2563EB',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  gpsSmallBtnText: { color: '#fff', fontSize: 11, fontWeight: '900' },

  // Order Items for Driver
  orderItemsBox: {
    backgroundColor: '#121217',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#262633',
    padding: 12,
    marginBottom: 14,
  },
  itemThumb: {
    width: 48,
    height: 48,
    borderRadius: 10,
    backgroundColor: '#1E1E26',
    borderWidth: 1,
    borderColor: '#2F2F3D',
  },
  itemThumbPlaceholder: {
    width: 48,
    height: 48,
    borderRadius: 10,
    backgroundColor: '#1E1E26',
    borderWidth: 1,
    borderColor: '#2F2F3D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  orderItemsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#20202A',
    paddingBottom: 8,
  },
  orderItemsHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  orderItemsTitle: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '800',
  },
  verifyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  verifyBadgeText: {
    color: '#34D399',
    fontSize: 10,
    fontWeight: '700',
  },
  orderItemsList: {
    gap: 9,
  },
  orderItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#16161E',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#23232E',
  },
  itemQtyBadge: {
    backgroundColor: colors.primary,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    alignSelf: 'flex-start',
  },
  itemQtyText: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '900',
  },
  itemProductName: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '800',
  },
  itemBusinessName: {
    color: '#9CA3AF',
    fontSize: 11,
    marginTop: 1,
  },
  itemOptionsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: 4,
  },
  itemOptionBadge: {
    backgroundColor: '#262635',
    color: '#60A5FA',
    fontSize: 10,
    fontWeight: '700',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  itemNotesText: {
    color: '#FCD34D',
    fontSize: 11,
    fontStyle: 'italic',
    marginTop: 3,
  },
  itemPriceText: {
    color: '#34D399',
    fontSize: 12,
    fontWeight: '800',
  },
  orderItemsFallback: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  orderItemsFallbackText: {
    color: '#9CA3AF',
    fontSize: 12,
    flex: 1,
  },
  scooterMissionInfoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(37, 99, 235, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(37, 99, 235, 0.3)',
    borderRadius: 12,
    padding: 11,
    marginBottom: 14,
  },
  scooterMissionInfoText: {
    color: '#93C5FD',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },

  // Footer & Steps
  activeFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#1B1416',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#3D2024',
    marginBottom: 14,
  },
  amountPrompt: { color: '#FFAAB1', fontSize: 9, fontWeight: '800' },
  amountBig: { color: '#fff', fontSize: 18, fontWeight: '900', marginTop: 2 },
  callClientBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#10B981',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
  },
  callClientBtnText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  mainStepBtn: {
    minHeight: 50,
    backgroundColor: colors.primary,
    borderRadius: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  mainStepBtnText: { color: '#fff', fontSize: 14, fontWeight: '900' },
  scanSecondaryBtn: {
    minHeight: 46,
    backgroundColor: '#1C1C24',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#2D2D3D',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  scanSecondaryBtnText: { color: '#fff', fontSize: 13, fontWeight: '800' },
  cashWarningHint: {
    color: '#D4D4D8',
    fontSize: 11,
    textAlign: 'center',
    marginTop: 10,
    lineHeight: 16,
  },

  // Feed Section
  feedSection: { marginBottom: 24 },
  feedHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  feedTitle: { color: '#fff', fontSize: 16, fontWeight: '900' },
  feedSubtitle: { color: '#71717A', fontSize: 11, marginTop: 2 },
  liveRadarBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1A1112',
    borderWidth: 1,
    borderColor: colors.primary,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  radarDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.primary },
  liveRadarText: { color: colors.primary, fontSize: 10, fontWeight: '900' },

  offlineBox: {
    backgroundColor: '#131318',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#22222B',
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  offlineBoxTitle: { color: '#fff', fontSize: 16, fontWeight: '800' },
  offlineBoxSubtitle: {
    color: '#71717A',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
    maxWidth: 280,
  },
  activateQuickBtn: {
    backgroundColor: '#10B981',
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 10,
    marginTop: 8,
  },
  activateQuickBtnText: { color: '#fff', fontSize: 12, fontWeight: '900' },

  emptyBox: {
    backgroundColor: '#131318',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#22222B',
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  emptyBoxTitle: { color: '#fff', fontSize: 15, fontWeight: '800' },
  emptyBoxSubtitle: {
    color: '#71717A',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
  },

  feedCard: {
    backgroundColor: '#141419',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#24242E',
    padding: 14,
    marginBottom: 12,
  },
  feedCardTop: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  feedCardIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 32, 42, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  feedRef: { color: '#fff', fontSize: 14, fontWeight: '900' },
  feedTypeLabel: { color: '#71717A', fontSize: 10, fontWeight: '700', marginTop: 2 },
  rewardBadge: {
    backgroundColor: '#102B1D',
    borderWidth: 1,
    borderColor: '#155E38',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  rewardText: { color: '#34D399', fontSize: 13, fontWeight: '900' },
  feedAddresses: {
    backgroundColor: '#0F0F13',
    borderRadius: 12,
    padding: 10,
    gap: 8,
    marginBottom: 12,
  },
  feedAddressRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  feedAddressText: { color: '#D4D4D8', fontSize: 12, flex: 1 },
  feedActions: { flexDirection: 'row', gap: 10 },
  feedNavBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1C1C24',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#292936',
  },
  feedNavBtnText: { color: '#D4D4D8', fontSize: 11, fontWeight: '700' },
  acceptBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 10,
  },
  acceptBtnText: { color: '#fff', fontSize: 12, fontWeight: '900' },

  // Shortcuts
  shortcutsSection: {
    backgroundColor: '#121217',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#22222B',
    padding: 16,
    gap: 12,
  },
  shortcutsTitle: { color: '#fff', fontSize: 14, fontWeight: '900', marginBottom: 4 },
  shortcutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#181820',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#292938',
  },
  shortcutIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#101015',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shortcutName: { color: '#fff', fontSize: 13, fontWeight: '800' },
  shortcutDesc: { color: '#71717A', fontSize: 11, marginTop: 2 },
  switchSpaceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#1E1416',
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 13,
    marginTop: 6,
  },
  switchSpaceText: { color: colors.primary, fontSize: 13, fontWeight: '800' },
  logoutBtn: {
    borderWidth: 1,
    borderColor: '#7F1D1D',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 2,
  },
  logoutBtnText: { color: '#EF4444', fontSize: 12, fontWeight: '800' },
  disabled: { opacity: 0.6 },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#102B1D',
    borderWidth: 1,
    borderColor: '#155E38',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  timerPillText: { color: '#34D399', fontSize: 11, fontWeight: '900' },
  mapPreviewBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#181820',
    borderWidth: 1,
    borderColor: '#292938',
    alignItems: 'center',
    justifyContent: 'center',
  },
  splitBreakdownBox: {
    backgroundColor: '#111116',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#262633',
    padding: 12,
    gap: 6,
    marginBottom: 12,
  },
  splitBreakdownTitle: {
    color: '#9CA3AF',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.7,
    marginBottom: 2,
  },
  splitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  splitLabel: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '600',
  },
  splitValue: {
    color: '#F4F4F5',
    fontSize: 12,
    fontWeight: '800',
  },
  splitLabelHighlight: {
    color: '#34D399',
    fontSize: 12,
    fontWeight: '800',
  },
  splitValueHighlight: {
    color: '#34D399',
    fontSize: 13,
    fontWeight: '900',
  },
});
