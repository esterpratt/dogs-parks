import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { usePushNotifications } from './usePushNotifications';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  addListener: vi.fn(),
  checkPermissions: vi.fn(),
  getToken: vi.fn(),
  getPreference: vi.fn(),
  removePreference: vi.fn(),
  removeListener: vi.fn(),
  upsertDeviceToken: vi.fn(),
  auth: { userId: null as string | null, isLoadingAuthUser: true },
  notificationAction: undefined as (() => void) | undefined,
}));

vi.mock('../context/UserContext', async () => {
  const { createContext } = await import('react');
  return { UserContext: createContext(mocks.auth) };
});
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true },
}));
vi.mock('@capacitor-firebase/messaging', () => ({
  FirebaseMessaging: {
    addListener: mocks.addListener,
    checkPermissions: mocks.checkPermissions,
    getToken: mocks.getToken,
  },
}));
vi.mock('@capacitor/preferences', () => ({
  Preferences: { get: mocks.getPreference, remove: mocks.removePreference },
}));
vi.mock('../services/notifications', () => ({
  upsertDeviceToken: mocks.upsertDeviceToken,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.userId = null;
  mocks.auth.isLoadingAuthUser = true;
  mocks.notificationAction = undefined;
  mocks.addListener.mockImplementation(async (event: string, listener: () => void) => {
    if (event === 'notificationActionPerformed') {
      mocks.notificationAction = listener;
    }
    return { remove: mocks.removeListener };
  });
  mocks.checkPermissions.mockResolvedValue({ receive: 'granted' });
  mocks.getToken.mockResolvedValue({ token: '' });
  mocks.getPreference.mockResolvedValue({ value: null });
  mocks.removePreference.mockResolvedValue(undefined);
});

afterEach(cleanup);

it('waits for session restoration before navigating on a notification tap', async () => {
  const { rerender } = renderHook(() => usePushNotifications());
  await waitFor(() => expect(mocks.notificationAction).toBeDefined());
  act(() => mocks.notificationAction?.());
  expect(mocks.navigate).not.toHaveBeenCalled();

  mocks.auth.userId = 'owner';
  mocks.auth.isLoadingAuthUser = false;
  rerender();
  await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/notifications'));
  expect(mocks.navigate).toHaveBeenCalledTimes(1);
});

it('consumes an iOS launch tap received before the WebView existed', async () => {
  mocks.getPreference.mockResolvedValue({ value: 'true' });
  const { rerender } = renderHook(() => usePushNotifications());
  await waitFor(() => expect(mocks.removePreference).toHaveBeenCalledWith({
    key: 'pending_notification_open',
  }));
  expect(mocks.navigate).not.toHaveBeenCalled();

  mocks.auth.userId = 'owner';
  mocks.auth.isLoadingAuthUser = false;
  rerender();
  await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/notifications'));
  expect(mocks.navigate).toHaveBeenCalledTimes(1);
});
