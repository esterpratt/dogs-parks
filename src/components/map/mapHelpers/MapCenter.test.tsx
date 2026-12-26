import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MapCenter } from './MapCenter';

const map = vi.hoisted(() => ({
  flyTo: vi.fn(),
  stop: vi.fn(),
  setView: vi.fn(),
  getZoom: vi.fn(() => 16),
}));

vi.mock('react-leaflet', () => ({ useMap: () => map }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('jumps to the initial location and animates an explicit recenter', () => {
  map.stop.mockReturnValue(map);
  const { rerender } = render(
    <MapCenter center={{ lat: 51.5, lng: -0.12 }} animate={false} />
  );
  expect(map.setView).toHaveBeenCalledWith([51.5, -0.12], 16, { animate: false });
  expect(map.flyTo).not.toHaveBeenCalled();

  rerender(<MapCenter center={{ lat: 52, lng: -1 }} animate />);
  expect(map.flyTo).toHaveBeenCalledWith([52, -1]);
});
