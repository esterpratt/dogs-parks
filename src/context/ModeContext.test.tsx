import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ModeProvider, useModeContext } from './ModeContext';
import { useThemeMode } from '../hooks/useThemeMode';

let deviceTheme: MediaQueryList;

beforeEach(() => {
  localStorage.clear();
  deviceTheme = window.matchMedia('(prefers-color-scheme: dark)');
  Object.defineProperty(deviceTheme, 'matches', {
    configurable: true,
    writable: true,
    value: true,
  });
  vi.spyOn(window, 'matchMedia').mockReturnValue(deviceTheme);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.classList.remove('dark');
  document.body.style.removeProperty('color-scheme');
});

const changeDeviceTheme = (dark: boolean) => {
  Object.defineProperty(deviceTheme, 'matches', { value: dark });
  act(() => deviceTheme.dispatchEvent(new Event('change')));
};

const renderTheme = () =>
  renderHook(
    () => {
      useThemeMode();
      return useModeContext((state) => state);
    },
    { wrapper: ModeProvider }
  );

it('uses the device setting by default and follows subsequent changes', () => {
  const { result } = renderTheme();

  expect(result.current.preference).toBe('system');
  expect(result.current.mode).toBe('dark');
  expect(document.body.classList.contains('dark')).toBe(true);

  changeDeviceTheme(false);
  expect(result.current.mode).toBe('light');
  expect(document.body.classList.contains('dark')).toBe(false);
});

it('preserves an existing explicit choice and can return to device appearance', () => {
  localStorage.setItem('theme', 'light');
  const { result, unmount } = renderTheme();

  expect(result.current.mode).toBe('light');
  act(() => result.current.setPreference('dark'));
  changeDeviceTheme(false);
  expect(result.current.mode).toBe('dark');
  expect(localStorage.getItem('theme')).toBe('dark');

  unmount();
  const reopened = renderTheme();
  expect(reopened.result.current.preference).toBe('dark');
  act(() => reopened.result.current.setPreference('system'));
  expect(reopened.result.current.mode).toBe('light');
  expect(localStorage.getItem('theme')).toBe('system');

  changeDeviceTheme(true);
  expect(reopened.result.current.mode).toBe('dark');
});
