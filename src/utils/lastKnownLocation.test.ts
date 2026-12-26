import { afterEach, expect, it } from 'vitest';
import { getLastKnownLocation, saveLastKnownLocation } from './lastKnownLocation';

afterEach(() => localStorage.clear());

it('restores a saved location for a subsequent map launch', () => {
  expect(getLastKnownLocation()).toBeUndefined();
  saveLastKnownLocation({ lat: 51.5, long: -0.12 });
  expect(getLastKnownLocation()).toEqual({ lat: 51.5, long: -0.12 });
});

it('ignores corrupted or invalid stored coordinates', () => {
  localStorage.setItem('app:last_known_location', 'invalid');
  expect(getLastKnownLocation()).toBeUndefined();
  localStorage.setItem('app:last_known_location', '{"lat":91,"long":0}');
  expect(getLastKnownLocation()).toBeUndefined();
});
