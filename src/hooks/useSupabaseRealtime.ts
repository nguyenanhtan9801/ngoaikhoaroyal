import { useEffect, useRef, useState, useCallback } from 'react';
import { RealtimeChannel } from '@supabase/supabase-js';
import { AppStore, AppUser, ParentRegistration } from '../types';
import {
  getSupabaseClient,
  getResolvedSupabaseConfig,
  isLikelyValidSupabaseKey,
  isLegacyLoginEnabled,
} from '../supabaseClient';
import {
  mapSupabaseRowToStoreEntity,
  SUPABASE_TABLE_TO_STORE_KEY,
  syncStoreDeltaToSupabase,
  RealtimeMutationEvent,
} from '../lib/supabase';
import {
  loadStore,
  saveStore,
  syncTeachersCurrentFieldsFromContracts,
  calculateTeacherSessionPayAtDate,
  isSessionSettledForTeacher,
  getTodayStrHoChiMinh,
  getClassPhase,
  getClassEnrollmentStatsMap,
} from '../lib/storage';
import { loadInitialDataSafely, loadPublicCatalogSafely } from '../services/dataLoader';

export type RealtimeConnectionState = 'connected' | 'reconnecting' | 'disconnected';

export interface UseSupabaseRealtimeOptions {
  store: AppStore;
  setStore: React.Dispatch<React.SetStateAction<AppStore>>;
  currentUser: AppUser | null;
  onCurrentUserLocked?: (lockedUser: AppUser) => void;
  onNewParentRegistration?: (registration: ParentRegistration) => void;
  onRealtimeToast?: (message: string, type?: 'info' | 'warning' | 'emerald') => void;
}

export interface UseSupabaseRealtimeResult {
  connectionState: RealtimeConnectionState;
  isSupabaseCloudActive: boolean;
  isOffline: boolean;
  lastEventAt: string | null;
  lastEventSummary: string | null;
  eventCount: number;
  reconnectAttempt: number;
  reconnectNow: () => void;
}

/**
 * Tự động tính toán lại các chỉ số phụ thuộc (Derived State) ngay khi có sự kiện Realtime:
 * 1. Sĩ số lớp học (current_students) từ bảng enrollments
 * 2. Số suất ăn nhẹ (snacks_allocated, snacks_consumed, snacks_returned) từ bảng attendance_records
 * 3. Định mức thù lao theo buổi cho giáo viên (Cơ hữu: 300.000đ/buổi, Thỉnh giảng: 270.000đ/buổi)
 */
export function recomputeDerivedRealtimeState(store: AppStore): AppStore {
  const todayStr = getTodayStrHoChiMinh();
  const statsMap = getClassEnrollmentStatsMap(store.enrollments);

  let classesChanged = false;
  const updatedClasses = (store.classes || []).map(cls => {
    const stats = statsMap.get(String(cls.id));
    const phase = getClassPhase(cls, todayStr, store.terms);
    const computedCount = stats
      ? phase === 'ended'
        ? stats.completedCount + stats.activeAndTrialCount
        : stats.activeAndTrialCount
      : 0;
    if (cls.current_students !== computedCount) {
      classesChanged = true;
      return { ...cls, current_students: computedCount };
    }
    return cls;
  });

  const syncedStore = syncTeachersCurrentFieldsFromContracts(store);
  const teachersChanged = syncedStore.teachers !== store.teachers;
  const teacherMap = new Map((syncedStore.teachers || []).map(t => [t.id, t]));
  const classMap = new Map(updatedClasses.map(c => [c.id, c]));

  let teacherSessionsChanged = false;
  const updatedTeacherAttendance = (store.teacherAttendance || []).map(ta => {
    const actualId = ta.actual_teacher_id || ta.assigned_teacher_id;
    if (isSessionSettledForTeacher(actualId, ta.session_date, ta.term_id, ta.class_id, syncedStore)) {
      return ta;
    }
    const isAbsent =
      ta.status === 'absent_excused' || ta.status === 'absent_unexcused';
    if (isAbsent && !ta.actual_teacher_id) {
      if (ta.earned_amount !== 0 || ta.total_payout !== 0) {
        teacherSessionsChanged = true;
        return { ...ta, earned_amount: 0, total_payout: 0 };
      }
      return ta;
    }
    if ((Number(ta.earned_amount) > 0 || Number(ta.total_payout) > 0) && Number(ta.rate_applied) > 0) {
      return ta;
    }
    const teacher = teacherMap.get(actualId);
    if (!teacher) return ta;
    const cls = classMap.get(ta.class_id);
    const calc = calculateTeacherSessionPayAtDate({
      teacher,
      cls,
      sessionDate: ta.session_date,
      periodsCount: ta.periods_count || 2,
      store: syncedStore,
    });
    const expectedRate = calc.sessionRate;
    const expectedEarned = isAbsent ? 0 : calc.earnedAmount;

    if (
      ta.rate_applied !== expectedRate ||
      ta.earned_amount !== expectedEarned ||
      ta.total_payout !== expectedEarned
    ) {
      teacherSessionsChanged = true;
      return {
        ...ta,
        rate_per_period: calc.ratePerPeriod,
        rate_applied: expectedRate,
        earned_amount: expectedEarned,
        total_payout: expectedEarned,
      };
    }
    return ta;
  });

  // Cập nhật bộ đếm suất ăn nhẹ (Snack Counter) trên các buổi học
  const studentMap = new Map((store.students || []).map(s => [s.id, s]));
  let sessionsChanged = false;
  const updatedSessions = (store.sessions || []).map(sess => {
    const sessionAtt = (store.attendance || []).filter(
      a =>
        a.session_id === sess.id ||
        (a.class_id === sess.class_id && a.session_date === sess.session_date)
    );
    if (sessionAtt.length === 0) return sess;

    let allocated = 0;
    let consumed = 0;
    let returned = 0;

    for (const att of sessionAtt) {
      const stu = studentMap.get(att.student_id);
      if (stu?.is_royal_student) {
        allocated += 1;
        if (att.status === 'absent_excused') {
          returned += 1;
        } else {
          consumed += 1;
        }
      }
    }

    if (
      allocated > 0 &&
      (sess.snacks_allocated !== allocated ||
        sess.snacks_consumed !== consumed ||
        sess.snacks_returned !== returned)
    ) {
      sessionsChanged = true;
      return {
        ...sess,
        snacks_allocated: allocated,
        snacks_consumed: consumed,
        snacks_returned: returned,
      };
    }
    return sess;
  });

  if (!classesChanged && !teacherSessionsChanged && !sessionsChanged && !teachersChanged) {
    return store;
  }

  return {
    ...store,
    teachers: teachersChanged ? syncedStore.teachers : store.teachers,
    classes: classesChanged ? updatedClasses : store.classes,
    teacherAttendance: teacherSessionsChanged
      ? updatedTeacherAttendance
      : store.teacherAttendance,
    sessions: sessionsChanged ? updatedSessions : store.sessions,
  };
}

let hasLoggedRealtimeKeyWarning = false;

/**
 * Hook trung tâm quản lý kết nối Supabase Realtime WebSockets ('royal_system_changes' / 'royal_hub_realtime')
 * - Sử dụng Singleton SupabaseClient duy nhất (không tạo trùng GoTrueClient).
 * - Kiểm tra định dạng JWT Anon Key trước khi kết nối WebSocket (tuyệt đối không mở WebSocket nếu thiếu key hoặc dùng sb_publishable_).
 * - Nếu gặp CHANNEL_ERROR hoặc TIMED_OUT: tự động ngắt kênh (unsubscribe + removeChannel), đặt isOffline = true và chuyển sang nạp định kỳ (polling) an toàn.
 */
export function useSupabaseRealtime({
  store,
  setStore,
  currentUser,
  onCurrentUserLocked,
  onNewParentRegistration,
  onRealtimeToast,
}: UseSupabaseRealtimeOptions): UseSupabaseRealtimeResult {
  const [connectionState, setConnectionState] = useState<RealtimeConnectionState>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'reconnecting' : 'connected'
  );
  const [isSupabaseCloudActive, setIsSupabaseCloudActive] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [lastEventSummary, setLastEventSummary] = useState<string | null>(null);
  const [eventCount, setEventCount] = useState<number>(0);
  const [reconnectAttempt, setReconnectAttempt] = useState<number>(0);
  const [reconnectTrigger, setReconnectTrigger] = useState<number>(0);

  const clientIdRef = useRef<string>(
    `royal_client_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
  );
  const prevStoreRef = useRef<AppStore>(store);
  const isApplyingRemoteUpdateRef = useRef<boolean>(false);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const broadcastChannelRef = useRef<BroadcastChannel | null>(null);
  const pollingIntervalRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<NodeJS.Timeout | null>(null);
  const hasAttemptedGuestCatalogLoadRef = useRef<boolean>(false);
  const loadedAuthenticatedUserIdRef = useRef<string | null>(null);

  const currentUserRef = useRef<AppUser | null>(currentUser);
  currentUserRef.current = currentUser;

  const callbacksRef = useRef({
    onCurrentUserLocked,
    onNewParentRegistration,
    onRealtimeToast,
  });
  callbacksRef.current = {
    onCurrentUserLocked,
    onNewParentRegistration,
    onRealtimeToast,
  };

  /**
   * Bộ xử lý sự kiện (Event Handler) cho 3 thao tác cốt lõi: INSERT, UPDATE, DELETE
   * Đảm bảo tính Idempotent (chống nhân đôi bản ghi) và tính toán lại ngay các trường phụ thuộc
   */
  const handleRealtimePayload = useCallback(
    (payload: {
      table: string;
      eventType: 'INSERT' | 'UPDATE' | 'DELETE';
      new: any;
      old: any;
      originClientId?: string;
    }) => {
      if (!payload || !payload.table) return;
      if (payload.originClientId && payload.originClientId === clientIdRef.current) {
        return;
      }

      const { table, eventType, new: newRecordRaw, old: oldRecordRaw } = payload;
      if (table === 'app_users' && !isLegacyLoginEnabled()) {
        return;
      }

      const storeKey = SUPABASE_TABLE_TO_STORE_KEY[table];
      if (!storeKey) return;

      const mapperTable = table === 'app_users' ? 'profiles' : table;
      const mappedNew =
        eventType !== 'DELETE' ? mapSupabaseRowToStoreEntity(mapperTable, newRecordRaw) : null;
      const oldId = oldRecordRaw?.id ? String(oldRecordRaw.id) : null;

      setLastEventAt(new Date().toISOString());
      setEventCount(c => c + 1);
      setLastEventSummary(`${eventType} on ${table}`);

      // Kiểm tra bảo mật tức thì nếu bảng profiles (hoặc app_users khi bật legacy) bị khóa hoặc xóa tài khoản đang đăng nhập
      if ((table === 'profiles' || (isLegacyLoginEnabled() && table === 'app_users')) && currentUserRef.current) {
        const activeUid = currentUserRef.current.id;
        const activeUsername = currentUserRef.current.username;
        if (
          eventType === 'UPDATE' &&
          mappedNew &&
          (mappedNew.id === activeUid || mappedNew.username === activeUsername) &&
          (mappedNew.status === 'locked' || mappedNew.status === 'inactive')
        ) {
          callbacksRef.current.onCurrentUserLocked?.(mappedNew as AppUser);
        } else if (eventType === 'DELETE' && oldId && oldId === activeUid) {
          callbacksRef.current.onCurrentUserLocked?.({
            ...currentUserRef.current,
            status: 'locked',
          });
        }
      }

      isApplyingRemoteUpdateRef.current = true;

      setStore(prevStore => {
        const currentList = Array.isArray(prevStore[storeKey])
          ? ([...(prevStore[storeKey] as any[])] as any[])
          : [];

        let updatedList = currentList;
        let didMutate = false;

        if (eventType === 'INSERT' && mappedNew && mappedNew.id) {
          const exists = currentList.some(item => String(item.id) === String(mappedNew.id));
          if (!exists) {
            updatedList = [mappedNew, ...currentList];
            didMutate = true;

            if (table === 'parent_registrations') {
              callbacksRef.current.onNewParentRegistration?.(
                mappedNew as ParentRegistration
              );
            }
          }
        } else if (eventType === 'UPDATE' && mappedNew && mappedNew.id) {
          const idx = currentList.findIndex(item => String(item.id) === String(mappedNew.id));
          if (idx !== -1) {
            const mergedItem = { ...currentList[idx], ...mappedNew };
            if (JSON.stringify(currentList[idx]) !== JSON.stringify(mergedItem)) {
              updatedList = [...currentList];
              updatedList[idx] = mergedItem;
              didMutate = true;
            }
          } else {
            updatedList = [mappedNew, ...currentList];
            didMutate = true;
          }
        } else if (eventType === 'DELETE' && oldId) {
          const filtered = currentList.filter(item => String(item.id) !== oldId);
          if (filtered.length !== currentList.length) {
            updatedList = filtered;
            didMutate = true;
          }
        }

        if (!didMutate) {
          isApplyingRemoteUpdateRef.current = false;
          return prevStore;
        }

        let nextStore: AppStore = {
          ...prevStore,
          [storeKey]: updatedList,
        };

        if (table === 'parent_registrations' && eventType === 'INSERT' && mappedNew) {
          const notifId = `notif_rt_lead_${mappedNew.id}`;
          const alreadyHasNotif = (nextStore.notifications || []).some(n => n.id === notifId);
          if (!alreadyHasNotif) {
            nextStore = {
              ...nextStore,
              notifications: [
                {
                  id: notifId,
                  type: 'new_lead_registration',
                  title: 'Đơn đăng ký tuyển sinh mới (Realtime)',
                  message: `Phụ huynh ${mappedNew.parent_name} vừa đăng ký cho bé ${mappedNew.student_name} (${mappedNew.parent_phone}).`,
                  date: getTodayStrHoChiMinh(),
                  severity: 'high',
                  read: false,
                },
                ...(nextStore.notifications || []),
              ],
            };
          }
        }

        const recomputed = recomputeDerivedRealtimeState(nextStore);
        prevStoreRef.current = recomputed;
        saveStore(recomputed);
        return recomputed;
      });
    },
    [setStore]
  );

  // Khởi động tải dữ liệu an toàn:
  // - Khi chưa có nhân sự đăng nhập (currentUser === null): KHÔNG gọi loadInitialDataSafely, chỉ tải danh mục từ GET /api/public/catalog
  // - Khi đã có nhân sự đăng nhập (currentUser !== null): mới gọi loadInitialDataSafely
  useEffect(() => {
    if (!currentUser) {
      loadedAuthenticatedUserIdRef.current = null;
      setIsSupabaseCloudActive(false);
      // Nếu trong localStorage đã có phiên đăng nhập Supabase Auth đang chờ khôi phục thì không ghi đè bằng guest catalog (HK2-2526)
      try {
        if (
          typeof window !== 'undefined' &&
          window.localStorage.getItem('royal_school_supabase_auth')
        ) {
          return;
        }
      } catch {
        // ignore
      }
      if (hasAttemptedGuestCatalogLoadRef.current) return;
      hasAttemptedGuestCatalogLoadRef.current = true;

      loadPublicCatalogSafely(store)
        .then(res => {
          if (currentUserRef.current) return;
          isApplyingRemoteUpdateRef.current = true;
          prevStoreRef.current = res.store;
          setStore(res.store);
        })
        .catch(() => {});
      return;
    }

    if (loadedAuthenticatedUserIdRef.current === currentUser.id) return;
    loadedAuthenticatedUserIdRef.current = currentUser.id;

    const { url, anonKey } = getResolvedSupabaseConfig(
      store.supabaseConfig?.url,
      store.supabaseConfig?.anonKey
    );

    if (url && anonKey) {
      loadInitialDataSafely(loadStore(), currentUser)
        .then(res => {
          if (res.isOfflineFallback) {
            setIsOffline(true);
            setIsSupabaseCloudActive(false);
          } else if (res.loadedFromCloud && res.totalRecordsLoaded > 0) {
            setIsOffline(false);
            setIsSupabaseCloudActive(true);
            isApplyingRemoteUpdateRef.current = true;
            const recomputed = recomputeDerivedRealtimeState(res.store);
            prevStoreRef.current = recomputed;
            setStore(recomputed);
          }
        })
        .catch(() => {
          setIsOffline(true);
          setIsSupabaseCloudActive(false);
        });
    } else {
      setIsOffline(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, setStore]);

  // Theo dõi thay đổi trên store cục bộ để tự động đẩy (Upsert/Delete) lên Supabase & phát qua BroadcastChannel
  // Chỉ đồng bộ khi đã có nhân sự đăng nhập (currentUser !== null)
  useEffect(() => {
    if (!currentUser) {
      prevStoreRef.current = store;
      return;
    }

    // Nếu thay đổi trên store đến từ Realtime hoặc tải dữ liệu ban đầu, KHÔNG đẩy ngược lại lên Supabase
    if (isApplyingRemoteUpdateRef.current) {
      isApplyingRemoteUpdateRef.current = false;
      const recomputed = recomputeDerivedRealtimeState(store);
      prevStoreRef.current = recomputed;
      if (recomputed !== store) {
        setStore(recomputed);
      }
      return;
    }

    const recomputed = recomputeDerivedRealtimeState(store);
    if (recomputed !== store) {
      prevStoreRef.current = recomputed;
      setStore(recomputed);
      return;
    }

    const prevStore = prevStoreRef.current;
    if (prevStore === store) return;
    prevStoreRef.current = store;

    syncStoreDeltaToSupabase(prevStore, store, clientIdRef.current)
      .then((events: RealtimeMutationEvent[]) => {
        if (events.length > 0) {
          setLastEventAt(new Date().toISOString());
          setEventCount(c => c + events.length);
          setLastEventSummary(`${events[0].eventType} on ${events[0].table}`);
          if (broadcastChannelRef.current) {
            for (const ev of events) {
              try {
                broadcastChannelRef.current.postMessage(ev);
              } catch {
                // ignore
              }
            }
          }
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, store, setStore]);

  // Thiết lập kênh BroadcastChannel đồng bộ đa tab/cửa sổ và lắng nghe sự kiện mạng Online/Offline
  useEffect(() => {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        const bc = new BroadcastChannel('royal_hub_realtime');
        bc.onmessage = event => {
          if (event?.data && event.data.table && event.data.eventType) {
            handleRealtimePayload(event.data);
          }
        };
        broadcastChannelRef.current = bc;
      } catch {
        // ignore
      }
    }

    const handleOnline = () => {
      setIsOffline(false);
      setReconnectAttempt(0);
      setConnectionState('connected');
    };

    const handleOffline = () => {
      setIsOffline(true);
      setConnectionState('reconnecting');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (broadcastChannelRef.current) {
        try {
          broadcastChannelRef.current.close();
        } catch {
          // ignore
        }
        broadcastChannelRef.current = null;
      }
    };
  }, [handleRealtimePayload]);

  // Đăng ký kênh Supabase Realtime ('royal_system_changes') CHỈ khi đã có nhân sự đăng nhập (currentUser !== null)
  useEffect(() => {
    if (pollingIntervalRef.current) {
      window.clearInterval(pollingIntervalRef.current);
      pollingIntervalRef.current = null;
    }

    // Khi chưa có nhân sự đăng nhập hoặc role === 'teacher': tuyệt đối KHÔNG đăng ký kênh Realtime các bảng nghiệp vụ
    if (!currentUser?.id || currentUser.role === 'teacher') {
      setIsSupabaseCloudActive(false);
      setConnectionState('disconnected');
      return;
    }

    const { url: supabaseUrl, anonKey: supabaseAnonKey } = getResolvedSupabaseConfig(
      store.supabaseConfig?.url,
      store.supabaseConfig?.anonKey
    );

    // 1. Kiểm tra tính hợp lệ của supabaseUrl và supabaseAnonKey (hỗ trợ cả eyJ... và sb_publishable_...)
    if (
      !supabaseUrl ||
      !supabaseAnonKey ||
      !isLikelyValidSupabaseKey(supabaseAnonKey)
    ) {
      if (!hasLoggedRealtimeKeyWarning) {
        console.warn('Realtime tạm dừng: Khóa Supabase API Key chưa hợp lệ.');
        hasLoggedRealtimeKeyWarning = true;
      }
      setIsOffline(true);
      setIsSupabaseCloudActive(false);
      setConnectionState(
        typeof navigator !== 'undefined' && !navigator.onLine ? 'reconnecting' : 'connected'
      );
      return;
    }

    const supabase = getSupabaseClient(supabaseUrl, supabaseAnonKey);
    if (!supabase) {
      setIsOffline(true);
      setIsSupabaseCloudActive(false);
      return;
    }

    let isUnmounted = false;

    const setupRealtimeChannel = async () => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        if (isUnmounted) return;
        const accessToken = sessionData?.session?.access_token;
        if (accessToken) {
          supabase.realtime.setAuth(accessToken);
        } else if (!isLegacyLoginEnabled()) {
          // Không có access_token hợp lệ khi tắt legacy login -> không mở WebSocket để tránh lỗi 401
          setIsSupabaseCloudActive(false);
          setConnectionState('disconnected');
          return;
        }
      } catch {
        if (!isLegacyLoginEnabled()) return;
      }

      if (isUnmounted) return;

      // Chỉ đăng ký các bảng vận hành thực sự cần cập nhật trực tiếp theo vai trò
      const baseRealtimeTables = [
        'academic_terms',
        'extracurricular_classes',
        'enrollments',
        'attendance_records',
        'teacher_work_sessions',
        'teacher_checkins',
        'attendance_edit_log',
        'profiles',
      ];
      const staffExtraTables =
        currentUser.role !== 'teacher'
          ? ['students', 'teachers', 'teacher_contracts', 'tuition_invoices', 'credit_notes', 'parent_registrations']
          : ['teachers', 'teacher_contracts'];
      const allowedRealtimeTables = [...baseRealtimeTables, ...staffExtraTables].filter(
        tbl => tbl in SUPABASE_TABLE_TO_STORE_KEY
      );

      let channel = supabase.channel('royal_system_changes');
      for (const table of allowedRealtimeTables) {
        channel = channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table },
          (payload: any) => {
            if (isUnmounted) return;
            if (payload.table === 'app_users' && !isLegacyLoginEnabled()) return;
            handleRealtimePayload({
              table: payload.table || table,
              eventType: payload.eventType,
              new: payload.new,
              old: payload.old,
            });
          }
        );
      }

      channel.subscribe((status: string) => {
        if (isUnmounted) return;

        if (status === 'SUBSCRIBED') {
          if (reconnectTimerRef.current) {
            clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = null;
          }
          setIsOffline(false);
          setIsSupabaseCloudActive(true);
          setConnectionState('connected');
          setReconnectAttempt(0);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          // Dừng tự động thử lại liên tục khi gặp lỗi 401/CHANNEL_ERROR trên WebSocket
          setIsOffline(true);
          setIsSupabaseCloudActive(false);
          setConnectionState('disconnected');
          try {
            supabase.removeChannel(channel);
          } catch {
            // ignore
          }
          if (channelRef.current === channel) {
            channelRef.current = null;
          }
        } else if (status === 'CLOSED') {
          setIsSupabaseCloudActive(false);
          setConnectionState('disconnected');
        }
      });

      channelRef.current = channel;
    };

    setupRealtimeChannel();

    return () => {
      isUnmounted = true;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (pollingIntervalRef.current) {
        window.clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }
      if (channelRef.current) {
        try {
          supabase.removeChannel(channelRef.current);
        } catch {
          // ignore
        }
        channelRef.current = null;
      }
    };
  }, [
    currentUser?.id,
    currentUser?.role,
    store.supabaseConfig?.url,
    store.supabaseConfig?.anonKey,
    reconnectTrigger,
    handleRealtimePayload,
  ]);

  const reconnectNow = useCallback(() => {
    setReconnectAttempt(0);
    setConnectionState('reconnecting');
    setReconnectTrigger(t => t + 1);

    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
    }
    reconnectTimerRef.current = setTimeout(() => {
      setConnectionState('connected');
    }, 2500);
  }, []);

  return {
    connectionState,
    isSupabaseCloudActive,
    isOffline,
    lastEventAt,
    lastEventSummary,
    eventCount,
    reconnectAttempt,
    reconnectNow,
  };
}
