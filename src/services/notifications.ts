import { fetchDogPage } from './dogs';
import { Capacitor } from '@capacitor/core';
import { supabase } from './supabase-client';
import {
  Notification,
  NotificationType,
  NotificationTargetType,
  Platform,
} from '../types/notification';
import { throwError } from './error';
import { Preferences } from '@capacitor/preferences';
import { DEVICE_ID_KEY } from '../utils/consts';

interface NotificationPreferences {
  user_id: string;
  muted: boolean;
  friend_request: boolean;
  friend_approval: boolean;
  park_invite: boolean;
  park_invite_accept: boolean;
  park_invite_decline: boolean;
  park_invite_cancelled: boolean;
  dog_ownership: boolean;
  created_at?: string;
  updated_at?: string;
}

interface GetSeenNotificationsParams {
  userId: string;
  limit: number;
  cursor?: string;
}

interface MarkAsReadParams {
  notificationId: string;
}

interface GetNotificationPreferencesParams {
  userId: string;
}

interface UpsertDeviceTokenParams {
  deviceId: string;
  platform: Platform;
  token: string;
}

interface MarkNotificationsSeenParams {
  notificationIds: string[];
}

const normalizeSender = (
  raw: unknown,
): { id: string; name: string | null } | undefined => {
  if (Array.isArray(raw)) {
    const first = raw[0] as unknown;
    if (first && typeof first === 'object') {
      const obj = first as { id?: unknown; name?: unknown };
      if (typeof obj.id === 'string' || typeof obj.id === 'number') {
        return {
          id: String(obj.id),
          name: (obj.name as string | null) ?? null,
        };
      }
    }
    return undefined;
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as { id?: unknown; name?: unknown };
    if (typeof obj.id === 'string' || typeof obj.id === 'number') {
      return {
        id: String(obj.id),
        name: (obj.name as string | null) ?? null,
      };
    }
  }
  return undefined;
};

const upsertDeviceToken = async (params: UpsertDeviceTokenParams) => {
  const { deviceId, platform, token } = params;

  if (!Capacitor.isNativePlatform()) {
    return;
  }

  try {
    // Changed to register the token atomically and resolve the user through auth.uid().
    const { error } = await supabase.rpc('api_upsert_device_token', {
      p_device_id: deviceId,
      p_platform: platform,
      p_token: token,
    });

    if (error) {
      throw error;
    }
  } catch (error) {
    throwError(error);
  }
};

const cleanupDeviceTokensBeforeLogout = async () => {
  try {
    const { value: deviceId } = await Preferences.get({ key: DEVICE_ID_KEY });
    const { data, error } = await supabase.rpc('api_cleanup_device_tokens', {
      p_device_id: deviceId ?? null,
    });
    if (error) {
      throw error;
    }
    return (data as number) ?? 0;
  } catch (error) {
    console.error('[Push] api_cleanup_device_tokens error:', error);
    return 0;
  }
};

const markAsRead = async ({ notificationId }: MarkAsReadParams) => {
  try {
    await supabase.rpc('mark_notification_read', {
      notification_id: notificationId,
    });
  } catch (error) {
    console.error('Error marking notification as read:', error);
  }
};

const markAllAsRead = async () => {
  try {
    await supabase.rpc('mark_all_notifications_as_read');
  } catch (error) {
    console.error('Error marking all notifications as read:', error);
  }
};

const getNotificationPreferences = async ({
  userId,
}: GetNotificationPreferencesParams): Promise<NotificationPreferences | null> => {
  try {
    const { data, error } = await supabase
      .from('notifications_preferences')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return data;
  } catch (error) {
    console.error('Error fetching notification preferences:', error);
    return null;
  }
};

const updateNotificationPreferences = async (
  preferences: Partial<NotificationPreferences>,
) => {
  const {
    user_id,
    muted = false,
    friend_request = true,
    friend_approval = true,
    park_invite = true,
    park_invite_accept = true,
    park_invite_decline = true,
    park_invite_cancelled = true,
    dog_ownership = true,
  } = preferences;

  try {
    const { data: existing } = await supabase
      .from('notifications_preferences')
      .select('*')
      .eq('user_id', user_id)
      .maybeSingle();

    if (existing) {
      const { error } = await supabase
        .from('notifications_preferences')
        .update({
          ...preferences,
        })
        .eq('user_id', user_id);

      if (error) {
        throw error;
      }
    } else {
      const { error } = await supabase
        .from('notifications_preferences')
        .insert([
          {
            user_id,
            muted: muted,
            friend_request,
            friend_approval,
            park_invite,
            park_invite_accept,
            park_invite_decline,
            park_invite_cancelled,
            dog_ownership,
          },
        ]);

      if (error) {
        throw error;
      }
    }
  } catch (error) {
    throwError(error);
  }
};

// Batch dog context for the page of notifications; both reads retain the signed-in user's RLS.
const withOwnershipDogNames = async (
  notifications: Notification[],
): Promise<Notification[]> => {
  const ownership = notifications.filter((notification) =>
    notification.type.toLowerCase().startsWith('dog_'),
  );
  if (!ownership.length) {
    return notifications;
  }
  const { data: metadata, error } = await supabase
    .from('notifications')
    .select('id,data,target_type,target_id')
    .in(
      'id',
      ownership.map((notification) => notification.id),
    );
  if (error || !metadata) {
    return notifications;
  }
  const dogIds = new Map<string, string>();
  const savedNames = new Map<string, string>();
  for (const notification of metadata) {
    const data = notification.data;
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      if (typeof data.dog_id === 'string') {
        dogIds.set(notification.id, data.dog_id);
      }
      if (typeof data.dog_name === 'string') {
        savedNames.set(notification.id, data.dog_name);
      }
    }
    if (notification.target_type === 'DOG' && notification.target_id) {
      dogIds.set(notification.id, notification.target_id);
    }
  }
  const ids = [...new Set(dogIds.values())];
  // Dog table reads are intentionally restricted; use the existing authenticated dog-page API.
  const pages = await Promise.all(
    ids.map(async (id) => {
      try {
        return await fetchDogPage(id);
      } catch {
        return null;
      }
    }),
  );
  const names = new Map(
    pages.flatMap((page) =>
      page ? [[page.dog.id, page.dog.name] as const] : [],
    ),
  );
  return notifications.map((notification) => ({
    ...notification,
    dog_id: dogIds.get(notification.id),
    dog_name:
      savedNames.get(notification.id) ??
      names.get(dogIds.get(notification.id) ?? '') ??
      undefined,
  }));
};

const getSeenNotifications = async ({
  userId,
  limit,
  cursor,
}: GetSeenNotificationsParams) => {
  try {
    const { data, error } = await supabase.rpc('get_seen_notifications', {
      p_user_id: userId,
      p_limit: limit,
      p_cursor: cursor ?? null,
    });

    if (error) {
      throw error;
    }

    const rows = (data ?? []) as Array<{
      id: string;
      type: string;
      target_type: string;
      target_id: string;
      sender_id: string;
      receiver_id: string;
      title: string;
      app_message: string | null;
      push_message: string | null;
      read_at: string | null;
      seen_at: string | null;
      created_at: string;
      sender: unknown;
    }>;

    return withOwnershipDogNames(
      rows.map((notification) => ({
        id: notification.id,
        type: notification.type as NotificationType,
        target_type: notification.target_type as NotificationTargetType,
        target_id: notification.target_id,
        sender_id: notification.sender_id,
        receiver_id: notification.receiver_id ?? userId,
        title: notification.title,
        app_message: notification.app_message,
        push_message: notification.push_message,
        read_at: notification.read_at,
        seen_at: notification.seen_at,
        created_at: notification.created_at,
        sender: normalizeSender(notification.sender),
      })),
    );
  } catch (error) {
    console.error('Error fetching seen notifications (RPC):', error);
    return [];
  }
};

const getUnseenNotifications = async (userId: string) => {
  try {
    const { data, error } = await supabase.rpc('get_unseen_notifications', {
      p_user_id: userId,
    });

    if (error) {
      throw error;
    }

    const rows = (data ?? []) as Array<{
      id: string;
      type: string;
      target_type: string;
      target_id: string;
      sender_id: string;
      receiver_id: string;
      title: string;
      app_message: string | null;
      push_message: string | null;
      read_at: string | null;
      seen_at: string | null;
      created_at: string;
      sender: unknown;
    }>;

    return withOwnershipDogNames(
      rows.map((notification) => ({
        id: notification.id,
        type: notification.type as NotificationType,
        target_type: notification.target_type as NotificationTargetType,
        target_id: notification.target_id,
        sender_id: notification.sender_id,
        receiver_id: notification.receiver_id ?? userId,
        title: notification.title,
        app_message: notification.app_message,
        push_message: notification.push_message,
        read_at: notification.read_at,
        seen_at: notification.seen_at,
        created_at: notification.created_at,
        sender: normalizeSender(notification.sender),
      })),
    );
  } catch (error) {
    console.error('Error fetching unseen notifications (RPC):', error);
    // An unsuccessful fetch must not be mistaken for a confirmed empty inbox.
    throw error;
  }
};

const getUnseenNotificationsCount = async (): Promise<number> => {
  try {
    const { data, error } = await supabase.rpc('count_unseen_notifications');

    if (error) {
      throw error;
    }

    return data ?? 0;
  } catch (error) {
    console.error('Error fetching unseen notifications count:', error);
    return 0;
  }
};

const markNotificationsSeen = async (
  params: MarkNotificationsSeenParams,
): Promise<void> => {
  const { notificationIds } = params;

  if (notificationIds.length === 0) {
    return;
  }

  try {
    const { error } = await supabase.rpc('mark_notifications_seen', {
      p_notification_ids: notificationIds,
    });

    if (error) {
      throw error;
    }
  } catch (error) {
    console.error('Error marking notifications as seen:', error);
    throw error;
  }
};

export {
  upsertDeviceToken,
  cleanupDeviceTokensBeforeLogout,
  getSeenNotifications,
  getUnseenNotifications,
  markAsRead,
  markAllAsRead,
  getNotificationPreferences,
  updateNotificationPreferences,
  getUnseenNotificationsCount,
  markNotificationsSeen,
};
