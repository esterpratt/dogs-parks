import { useMap } from 'react-leaflet';
import { useEffect } from 'react';
import { LatLngLiteral } from 'leaflet';

interface MapCenterProps {
  center: LatLngLiteral;
  animate?: boolean;
}

const MapCenter = (props: MapCenterProps) => {
  const { center, animate = true } = props;
  const map = useMap();

  useEffect(() => {
    // Initial GPS fixes jump directly to the destination, preserving the zoom.
    if (animate) {
      map.flyTo([center.lat, center.lng]);
    } else {
      map
        .stop()
        .setView([center.lat, center.lng], map.getZoom(), { animate: false });
    }
  }, [center, map, animate]);

  return null;
};

export { MapCenter };
