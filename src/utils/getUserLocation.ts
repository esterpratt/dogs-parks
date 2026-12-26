import { Geolocation } from '@capacitor/geolocation';
import { isMobile } from './platform';
import { DEFAULT_LOCATION } from './consts';
import { runWhenActive } from './runWhenActive';

let inFlightRequest: Promise<{
  position: GeolocationPosition;
  error?: unknown;
} | null> | null = null;

// Solve the issue of:
// Android returns an error when 2 requests are sent at the same time
export async function getUserLocation() {
  if (inFlightRequest) {
    return inFlightRequest;
  }

  inFlightRequest = getUserLocationInternal();

  try {
    const result = await inFlightRequest;
    return result;
  } finally {
    inFlightRequest = null;
  }
}

async function getUserLocationInternal() {
  let position: { position: GeolocationPosition; error?: unknown } | null =
    null;

  try {
    if (isMobile()) {
      let permStatus = await Geolocation.checkPermissions();

      if (
        permStatus.location === 'prompt' ||
        permStatus.location === 'prompt-with-rationale'
      ) {
        await runWhenActive(Geolocation.requestPermissions);
        permStatus = await Geolocation.checkPermissions();
      }

      if (permStatus.location === 'denied') {
        throw new Error('PERMISSION_DENIED');
      }

      const capPosition = await Geolocation.getCurrentPosition({
        timeout: 6000,
        maximumAge: 60000,
      });

      position = {
        position: {
          coords: {
            latitude: capPosition.coords.latitude,
            longitude: capPosition.coords.longitude,
          },
          timestamp: capPosition.timestamp,
        } as GeolocationPosition,
      };
    } else {
      if ('geolocation' in navigator) {
        position = {
          position: await new Promise((resolve, reject) => {
            // Bound the initial map's wait on web, as on native platforms.
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              timeout: 6000,
              maximumAge: 60000,
            });
          }),
        };
      }
    }
  } catch (error) {
    console.error('Error getting location:', error);

    position = {
      error,
      position: {
        coords: {
          latitude: DEFAULT_LOCATION.lat,
          longitude: DEFAULT_LOCATION.long,
        },
      } as GeolocationPosition,
    };
  }

  return position;
}
