import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useRef,
} from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, ZoomControl } from 'react-leaflet';
import { useTranslation } from 'react-i18next';
import classnames from 'classnames';
import { AlignJustify, Locate } from 'lucide-react';
import { Location, ParkJSON as Park } from '../../types/park';
import { MarkerList } from './MarkerList';
import { MapEventHandler } from './mapHelpers/MapEventHandler';
import { MapCenter } from './mapHelpers/MapCenter';
import { Routing } from './mapHelpers/Routing';
import { MapSearchAddress } from './mapHelpers/MapSearchAddress';
import { getUserLocation } from '../../utils/getUserLocation';
import { UserLocationMarker } from './UserLocationMarker';
import { DEFAULT_LOCATION } from '../../utils/consts';
import { useUserLocation } from '../../context/LocationContext';
import { Button } from '../Button';
import { useInitLocation } from '../../hooks/useInitLocation';
import { WeatherButton } from '../weather/WeatherButton';
import { isRTL } from '../../utils/language';
import { useOrientationContext } from '../../context/OrientationContext';
import { getLastKnownLocation } from '../../utils/lastKnownLocation';
import { Loader } from '../Loader';
import styles from './NewMap.module.scss';

const ParkPopupLazy = lazy(() => import('../parks/ParkPopupLazy'));

interface NewMapProps {
  className?: string;
  location?: Location | undefined;
}

const NewMap: React.FC<NewMapProps> = (props) => {
  const { location, className } = props;
  const userLocation = useInitLocation();
  const hasResolvedInitialLocation = useUserLocation(
    (state) => state.hasResolvedInitialLocation
  );
  const { i18n } = useTranslation();
  const isRTLMode = isRTL(i18n.language);
  const orientation = useOrientationContext((state) => state.orientation);
  const isLandscape = orientation === 'landscape';
  const setUserLocation = useUserLocation((state) => state.setUserLocation);
  const [lastKnownLocation] = useState(getLastKnownLocation);
  const [selectedCenter, setSelectedCenter] = useState<Location | undefined>(
    location
  );
  const [animateCenter, setAnimateCenter] = useState(false);
  // Use the cached position only as a map center until a live fix is available.
  const center =
    selectedCenter ?? userLocation ?? lastKnownLocation ?? DEFAULT_LOCATION;
  const [activePark, setActivePark] = useState<Park | null>(null);
  const [directions, setDirections] = useState<{
    distanceKm?: number;
    durationSeconds?: number;
    error?: string;
    geoJSONObj?: GeoJSON.GeometryObject;
  }>();

  const mapCenter = useMemo(() => {
    return { lat: center.lat, lng: center.long };
  }, [center]);

  const setUserLocationByPosition = useCallback(
    (position: { coords: Location }) => {
      setUserLocation({
        lat: position.coords.lat,
        long: position.coords.long,
      });
    },
    [setUserLocation]
  );

  const hasAppliedUserLocationRef = useRef(false);

  useEffect(() => {
    if (!location && userLocation && !hasAppliedUserLocationRef.current) {
      setSelectedCenter(userLocation);
      hasAppliedUserLocationRef.current = true;
    }
  }, [location, userLocation]);

  const setCenterByPosition = useCallback(
    (position: { coords: { lat: number; long: number } }) => {
      // Explicitly chosen destinations keep the existing animation and take priority.
      hasAppliedUserLocationRef.current = true;
      setAnimateCenter(true);
      setSelectedCenter({
        lat: position.coords.lat,
        long: position.coords.long,
      });
    },
    []
  );

  const setUserCenter = async (
    cbc: ((position: { coords: Location }) => void)[]
  ) => {
    const userPosition = await getUserLocation();

    if (userPosition && !userPosition.error) {
      cbc.forEach((cb) =>
        cb({
          coords: {
            lat: userPosition.position.coords.latitude,
            long: userPosition.position.coords.longitude,
          },
        })
      );
    }
  };

  const onCloseParkPopup = () => {
    setDirections(undefined);
    setActivePark(null);
  };

  const onSetActivePark = (park: Park | null) => {
    setDirections(undefined);
    setActivePark(park);
  };

  // On a first launch, wait for the initial fix before mounting the map.
  if (
    !location &&
    !userLocation &&
    !lastKnownLocation &&
    !hasResolvedInitialLocation
  ) {
    return (
      <div className={className}>
        <Loader inside />
      </div>
    );
  }

  return (
    <div className={className}>
      <MapContainer
        className={styles.map}
        center={mapCenter}
        zoomControl={false}
        zoom={16}
        scrollWheelZoom={false}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <MapSearchAddress setCenter={setCenterByPosition} />
        <Link to="/parks">
          <Button
            variant="round"
            className={styles.listViewButton}
            style={{
              position: 'absolute',
              top: 'calc(12px + var(--safe-area-inset-top, 0px))',
              [isRTLMode ? 'left' : 'right']:
                `calc(16px + var(--safe-area-inset-${isRTLMode ? 'left' : 'right'}, 0px))`,
            }}
          >
            <AlignJustify />
          </Button>
        </Link>
        <ZoomControl position={isRTLMode ? 'topleft' : 'topright'} />
        <MarkerList setActivePark={onSetActivePark} activePark={activePark} />
        {userLocation && (
          <UserLocationMarker
            location={{
              lat: userLocation.lat,
              long: userLocation.long,
            }}
          />
        )}
        <MapCenter center={mapCenter} animate={animateCenter} />
        {directions?.geoJSONObj && (
          <Routing geoJSONObj={directions?.geoJSONObj} />
        )}
        <Button
          variant="round"
          onClick={() =>
            setUserCenter([setUserLocationByPosition, setCenterByPosition])
          }
          className={classnames(styles.centerButton, {
            [styles.landscape]: isLandscape,
          })}
          style={{
            position: 'absolute',
            top: isLandscape
              ? `calc(80px + var(--safe-area-inset-top, 0px))`
              : `calc(120px + var(--safe-area-inset-top, 0px))`,
            [isRTLMode ? 'left' : 'right']:
              `calc(16px + var(--safe-area-inset-${isRTLMode ? 'left' : 'right'}, 0px))`,
          }}
        >
          <Locate />
        </Button>
        {userLocation && (
          <WeatherButton lat={userLocation.lat} long={userLocation.long} />
        )}
        <MapEventHandler onMapClick={onCloseParkPopup} />
      </MapContainer>
      <Suspense fallback={null}>
        <ParkPopupLazy
          setDirections={setDirections}
          onClose={onCloseParkPopup}
          activePark={activePark}
          directions={directions}
        />
      </Suspense>
    </div>
  );
};

export { NewMap };
