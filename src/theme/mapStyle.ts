// The memory map's own look: the city after dark, with streets in the brand pink.
// Google Maps only. iPhones use Apple Maps, which only follows userInterfaceStyle.
import type { MapStyleElement } from 'react-native-maps';
import type { ThemeMode } from './colors';

const build = (c: Record<'land' | 'block' | 'park' | 'water' | 'street' | 'avenue' | 'highway' | 'edge' | 'label' | 'halo', string>): MapStyleElement[] => [
  { elementType: 'geometry', stylers: [{ color: c.land }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: c.label }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: c.halo }] },
  { featureType: 'landscape.man_made', elementType: 'geometry.fill', stylers: [{ color: c.block }] },
  // Our own pins say where the bars are.
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ visibility: 'on' }, { color: c.park }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative.land_parcel', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry.fill', stylers: [{ color: c.street }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ visibility: 'off' }] },
  { featureType: 'road.arterial', elementType: 'geometry.fill', stylers: [{ color: c.avenue }] },
  { featureType: 'road.highway', elementType: 'geometry.fill', stylers: [{ color: c.highway }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ visibility: 'on' }, { color: c.edge }] },
  { featureType: 'road.local', elementType: 'labels', stylers: [{ visibility: 'simplified' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: c.water }] },
];

export const MAP_STYLE: Record<ThemeMode, MapStyleElement[]> = {
  dark: build({
    land: '#0B070A', block: '#120B10', park: '#0C1712', water: '#0A1B26',
    street: '#291721', avenue: '#4A1B30', highway: '#8E1C3D', edge: '#EF1746', label: '#A3929B', halo: '#0B070A',
  }),
  light: build({
    land: '#F7F2F4', block: '#F1E9ED', park: '#DDEBDD', water: '#C9DFEC',
    street: '#FFFFFF', avenue: '#FBD5DE', highway: '#F79AB0', edge: '#EF1746', label: '#5C4A52', halo: '#FFFFFF',
  }),
};
