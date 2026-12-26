import { useEffect, useContext, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor, PluginListenerHandle } from '@capacitor/core';
import { FirebaseMessaging } from '@capacitor-firebase/messaging';
import { Preferences } from '@capacitor/preferences';
import { v4 as uuidv4 } from 'uuid';
import { UserContext } from '../context/UserContext';
import { upsertDeviceToken } from '../services/notifications';
import { Platform } from '../types/notification';
import { DEVICE_ID_KEY } from '../utils/consts';

const PLATFORM = Capacitor.getPlatform();

async function getDeviceId(): Promise<string> {
  const existing = await Preferences.get({ key: DEVICE_ID_KEY });

  if (existing.value) {
    return existing.value;
  } else {
    const id = uuidv4();
    await Preferences.set({ key: DEVICE_ID_KEY, value: id });
    return id;
  }
}

function usePushNotifications() {
  const { userId = null, isLoadingAuthUser } = useContext(UserContext);
  const navigate = useNavigate();
  const [notificationOpened, setNotificationOpened] = useState(false);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) {
      return;
    }

    let disposed = false;
    let actionListener: PluginListenerHandle | undefined;
    const handleOpen = () => {
      if (!disposed) {
        setNotificationOpened(true);
      }
    };

    async function listenForNotificationOpen() {
      // Register before authentication and permission checks, since an OS tap
      // may be delivered while the app is restoring its session.
      const listener = await FirebaseMessaging.addListener(
        'notificationActionPerformed',
        handleOpen
      );
      if (disposed) {
        await listener.remove();
        return;
      }
      actionListener = listener;

      if (PLATFORM === 'ios') {
        // The iOS launch delegates preserve taps that arrive before Capacitor's
        // notification router is ready. Consume that one-time flag on startup.
        const key = 'pending_notification_open';
        const { value } = await Preferences.get({ key });
        if (!disposed && value === 'true') {
          await Preferences.remove({ key });
          handleOpen();
        }
      }
    }

    listenForNotificationOpen().catch((error) => {
      console.error('[Push] notification listener failed:', error);
    });

    return () => {
      disposed = true;
      actionListener?.remove();
    };
  }, []);

  useEffect(() => {
    if (!notificationOpened || isLoadingAuthUser) {
      return;
    }
    setNotificationOpened(false);
    if (userId) {
      navigate('/notifications');
    }
  }, [notificationOpened, isLoadingAuthUser, userId, navigate]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !userId) {
      return;
    }

    let tokenListener: PluginListenerHandle | undefined;
    let disposed = false;

    async function saveToken(token?: string | null) {
      if (!token || disposed) {
        return;
      }

      try {
        const deviceId = await getDeviceId();
        if (disposed) {
          return;
        }

        // Changed because the RPC identifies the authenticated user through auth.uid().
        await upsertDeviceToken({
          deviceId,
          platform: PLATFORM as Platform,
          token,
        });
      } catch (error) {
        console.error('[Push] upsertDeviceToken failed:', error);
      }
    }

    async function init() {
      try {
        const perm = await FirebaseMessaging.checkPermissions();

        if (perm.receive !== 'granted') {
          const req = await FirebaseMessaging.requestPermissions();

          if (req.receive !== 'granted') {
            return;
          }
        }

        if (PLATFORM === 'android') {
          try {
            await FirebaseMessaging.createChannel({
              id: 'default',
              name: 'Default',
              description: 'General notifications',
              importance: 5,
              sound: 'default',
            });
          } catch (error) {
            console.error('There was an error creating channel: ', error);
          }
        }

        const listener = await FirebaseMessaging.addListener(
          'tokenReceived',
          (event) => saveToken(event.token ?? '')
        );
        if (disposed) {
          await listener.remove();
          return;
        }
        tokenListener = listener;

        const { token } = await FirebaseMessaging.getToken();
        await saveToken(token);
      } catch (error) {
        console.error('[Push] init failed:', error);
      }
    }

    init();

    return () => {
      disposed = true;
      tokenListener?.remove();
    };
  }, [userId]);
}

export { usePushNotifications };
