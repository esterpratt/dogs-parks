import { useEffect } from 'react';
import { useUserLocation } from '../context/LocationContext';
import { initializeUserLocation } from '../utils/initializeUserLocation';

export const useInitLocation = () => {
  const userLocation = useUserLocation((state) => state.userLocation);
  const setUserLocation = useUserLocation((state) => state.setUserLocation);
  const setIsLocationDenied = useUserLocation(
    (state) => state.setIsLocationDenied
  );
  const setHasResolvedInitialLocation = useUserLocation(
    (state) => state.setHasResolvedInitialLocation
  );

  useEffect(() => {
    if (!userLocation) {
      // Release the initial map loader even if location is unavailable or denied.
      initializeUserLocation({ setUserLocation, setIsLocationDenied }).finally(
        setHasResolvedInitialLocation
      );
    }
  }, [
    userLocation,
    setIsLocationDenied,
    setUserLocation,
    setHasResolvedInitialLocation,
  ]);

  return userLocation;
};
