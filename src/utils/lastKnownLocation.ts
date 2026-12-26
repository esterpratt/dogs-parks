import { Location } from '../types/park';

const STORAGE_KEY = 'app:last_known_location';

// Read synchronously so the map can use the saved center before its first render.
function getLastKnownLocation(): Location | undefined {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const location = JSON.parse(stored);
      if (
        typeof location?.lat === 'number' &&
        typeof location?.long === 'number' &&
        Math.abs(location.lat) <= 90 &&
        Math.abs(location.long) <= 180
      ) {
        return { lat: location.lat, long: location.long };
      }
    }
  } catch {
    // Unavailable or invalid storage should never prevent location initialization.
  }
}

function saveLastKnownLocation(location: Location): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(location));
  } catch {
    // The current location remains usable even when storage is unavailable.
  }
}

export { getLastKnownLocation, saveLastKnownLocation };
