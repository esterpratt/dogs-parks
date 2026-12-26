import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Notifications from './Notifications';

const mocks = vi.hoisted(() => ({
  markNotificationsAsSeen: vi.fn(),
  unseenQuery: { unseenNotifications: [], isLoading: false, isFetching: false, isSuccess: true },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
}));
vi.mock('../hooks/api/useMarkNotificationsAsSeen', () => ({
  useMarkNotificationsAsSeen: () => ({ markNotificationsAsSeen: mocks.markNotificationsAsSeen }),
}));
vi.mock('../hooks/api/useUnseenNotifications', () => ({
  useUnseenNotifications: () => mocks.unseenQuery,
}));
vi.mock('../hooks/api/useSeenNotifications', () => ({
  useSeenNotifications: () => ({ historicalData: { pages: [] }, historicalStatus: 'success' }),
}));
vi.mock('../components/notifications/NotificationsHeader', () => ({ NotificationsHeader: () => null }));
vi.mock('../components/notifications/NotificationsList', () => ({ NotificationsList: () => null }));

beforeEach(() => {
  mocks.markNotificationsAsSeen.mockReset();
  mocks.markNotificationsAsSeen.mockResolvedValue(undefined);
  mocks.unseenQuery.isSuccess = true;
  mocks.unseenQuery.isFetching = false;
});

afterEach(cleanup);

it('clears the native badge when a fresh inbox is empty', async () => {
  render(<Notifications />);
  await waitFor(() => expect(mocks.markNotificationsAsSeen).toHaveBeenCalledWith({ notificationIds: [] }));
});

it('does not clear the badge before a successful current inbox response', () => {
  mocks.unseenQuery.isFetching = true;
  const { rerender } = render(<Notifications />);
  expect(mocks.markNotificationsAsSeen).not.toHaveBeenCalled();
  mocks.unseenQuery.isFetching = false;
  mocks.unseenQuery.isSuccess = false;
  rerender(<Notifications />);
  expect(mocks.markNotificationsAsSeen).not.toHaveBeenCalled();
});
