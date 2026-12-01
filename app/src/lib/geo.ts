import type { LatLng } from 'react-native-maps';

import type { GeoJsonLineString, GeoJsonMultiLineString } from '@/lib/api';

/** GeoJSON coordinates are [lng, lat]; react-native-maps wants {latitude, longitude}. */
export function lineStringToCoords(line: GeoJsonLineString): LatLng[] {
  return line.coordinates.map(([lng, lat]) => ({ latitude: lat, longitude: lng }));
}

/** A MultiLineString is several disconnected segments -- return each separately so
 * they don't get rendered as one Polyline with a straight line jumping between them. */
export function multiLineStringToCoordsList(multiLine: GeoJsonMultiLineString): LatLng[][] {
  return multiLine.coordinates.map((line) => line.map(([lng, lat]) => ({ latitude: lat, longitude: lng })));
}
