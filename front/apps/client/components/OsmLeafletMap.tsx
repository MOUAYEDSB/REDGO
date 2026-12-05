import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  LayoutChangeEvent,
  PanResponder,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import Svg, { Circle as SvgCircle, Polyline as SvgPolyline } from 'react-native-svg';

export type OsmPoint = {
  latitude: number;
  longitude: number;
};

export type OsmMarker = {
  id: string;
  latitude: number;
  longitude: number;
  color?: string;
  title?: string;
  label?: string;
  size?: number;
};

export type OsmCircle = {
  latitude: number;
  longitude: number;
  radiusMeters: number;
  strokeColor?: string;
  fillColor?: string;
};

export type OsmPolyline = {
  coordinates: OsmPoint[];
  color?: string;
  weight?: number;
  dashed?: boolean;
};

export type OsmLeafletMapProps = {
  style?: StyleProp<ViewStyle>;
  initialCenter: OsmPoint;
  initialZoom?: number;
  focusCenter?: OsmPoint | null;
  focusZoom?: number;
  markers?: OsmMarker[];
  circles?: OsmCircle[];
  polylines?: OsmPolyline[];
  onPress?: (point: OsmPoint) => void;
};

const TILE_SIZE = 256;
const MIN_ZOOM = 11;
const MAX_ZOOM = 18;

function lonToWorldX(lon: number, zoom: number): number {
  return ((lon + 180) / 360) * TILE_SIZE * Math.pow(2, zoom);
}

function latToWorldY(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  const n = Math.log(Math.tan(rad) + 1 / Math.cos(rad));
  return ((1 - n / Math.PI) / 2) * TILE_SIZE * Math.pow(2, zoom);
}

function worldXToLon(x: number, zoom: number): number {
  return (x / (TILE_SIZE * Math.pow(2, zoom))) * 360 - 180;
}

function worldYToLat(y: number, zoom: number): number {
  const n = Math.PI - (2 * Math.PI * y) / (TILE_SIZE * Math.pow(2, zoom));
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

function metersToPixels(meters: number, lat: number, zoom: number): number {
  const metersPerPixel =
    (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  return meters / metersPerPixel;
}

export function OsmLeafletMap({
  style,
  initialCenter,
  initialZoom = 14,
  focusCenter,
  focusZoom = 15,
  markers = [],
  circles = [],
  polylines = [],
  onPress,
}: OsmLeafletMapProps) {
  const [center, setCenter] = useState<OsmPoint>(initialCenter);
  const [zoom, setZoom] = useState<number>(initialZoom);
  const [layout, setLayout] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const containerRef = useRef<any>(null);
  const containerPagePosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const centerRef = useRef(center);
  const zoomRef = useRef(zoom);
  const layoutRef = useRef(layout);
  const onPressRef = useRef(onPress);
  const dragStartWorldRef = useRef<{ x: number; y: number } | null>(null);
  const didPanRef = useRef(false);

  centerRef.current = center;
  zoomRef.current = zoom;
  layoutRef.current = layout;
  onPressRef.current = onPress;

  const measureContainer = () => {
    containerRef.current?.measureInWindow?.((x: number, y: number) => {
      if (Number.isFinite(x) && Number.isFinite(y)) {
        containerPagePosRef.current = { x, y };
      }
    });
  };

  useEffect(() => {
    if (focusCenter) {
      setCenter(focusCenter);
      if (focusZoom) setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, focusZoom)));
    }
  }, [focusCenter, focusZoom]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          didPanRef.current = false;
          measureContainer();
          dragStartWorldRef.current = {
            x: lonToWorldX(centerRef.current.longitude, zoomRef.current),
            y: latToWorldY(centerRef.current.latitude, zoomRef.current),
          };
        },
        onPanResponderMove: (_evt, gestureState) => {
          if (Math.abs(gestureState.dx) > 4 || Math.abs(gestureState.dy) > 4) {
            didPanRef.current = true;
          }
          if (!dragStartWorldRef.current) return;
          const nextX = dragStartWorldRef.current.x - gestureState.dx;
          const nextY = dragStartWorldRef.current.y - gestureState.dy;
          setCenter({
            latitude: worldYToLat(nextY, zoomRef.current),
            longitude: worldXToLon(nextX, zoomRef.current),
          });
        },
        onPanResponderRelease: (evt) => {
          if (!didPanRef.current && onPressRef.current && layoutRef.current.width > 0) {
            const { pageX, pageY, locationX, locationY } = evt.nativeEvent;
            const tapX =
              Number.isFinite(pageX) && containerPagePosRef.current.x >= 0
                ? pageX - containerPagePosRef.current.x
                : locationX;
            const tapY =
              Number.isFinite(pageY) && containerPagePosRef.current.y >= 0
                ? pageY - containerPagePosRef.current.y
                : locationY;
            const z = zoomRef.current;
            const cx = lonToWorldX(centerRef.current.longitude, z);
            const cy = latToWorldY(centerRef.current.latitude, z);
            const worldX = cx - layoutRef.current.width / 2 + tapX;
            const worldY = cy - layoutRef.current.height / 2 + tapY;
            onPressRef.current({
              latitude: worldYToLat(worldY, z),
              longitude: worldXToLon(worldX, z),
            });
          }
          dragStartWorldRef.current = null;
        },
      }),
    [],
  );

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setLayout({ width, height });
    }
    measureContainer();
  };

  const centerWorldX = lonToWorldX(center.longitude, zoom);
  const centerWorldY = latToWorldY(center.latitude, zoom);
  const topLeftX = centerWorldX - layout.width / 2;
  const topLeftY = centerWorldY - layout.height / 2;

  const tiles = useMemo(() => {
    if (layout.width === 0 || layout.height === 0) return [];
    const maxTile = Math.pow(2, zoom);
    const startCol = Math.floor(topLeftX / TILE_SIZE);
    const endCol = Math.floor((topLeftX + layout.width) / TILE_SIZE);
    const startRow = Math.floor(topLeftY / TILE_SIZE);
    const endRow = Math.floor((topLeftY + layout.height) / TILE_SIZE);

    const list: Array<{ key: string; url: string; left: number; top: number }> = [];
    for (let col = startCol; col <= endCol; col++) {
      for (let row = startRow; row <= endRow; row++) {
        if (row < 0 || row >= maxTile) continue;
        const wrappedCol = ((col % maxTile) + maxTile) % maxTile;
        list.push({
          key: `${zoom}-${wrappedCol}-${row}`,
          url: `https://tile.openstreetmap.org/${zoom}/${wrappedCol}/${row}.png`,
          left: col * TILE_SIZE - topLeftX,
          top: row * TILE_SIZE - topLeftY,
        });
      }
    }
    return list;
  }, [layout.height, layout.width, topLeftX, topLeftY, zoom]);

  const toScreen = (pt: OsmPoint) => ({
    x: lonToWorldX(pt.longitude, zoom) - topLeftX,
    y: latToWorldY(pt.latitude, zoom) - topLeftY,
  });

  return (
    <View ref={containerRef} style={[styles.container, style]} onLayout={handleLayout}>
      <View style={StyleSheet.absoluteFill} {...panResponder.panHandlers}>
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          {tiles.map((t) => (
            <Image
              key={t.key}
              source={{
                uri: t.url,
                headers: { 'User-Agent': 'REDGO-App/1.0' },
              }}
              style={{
                position: 'absolute',
                left: t.left,
                top: t.top,
                width: TILE_SIZE,
                height: TILE_SIZE,
              }}
            />
          ))}
        </View>

        {layout.width > 0 && layout.height > 0 ? (
          <Svg
            width={layout.width}
            height={layout.height}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          >
            {circles.map((c, idx) => {
              const pos = toScreen(c);
              const r = metersToPixels(c.radiusMeters, c.latitude, zoom);
              return (
                <SvgCircle
                  key={`c-${idx}`}
                  cx={pos.x}
                  cy={pos.y}
                  r={r}
                  stroke={c.strokeColor || 'rgba(255,32,42,0.45)'}
                  strokeWidth={1.5}
                  fill={c.fillColor || 'rgba(255,32,42,0.08)'}
                />
              );
            })}
            {polylines.map((p, idx) => {
              if (p.coordinates.length < 2) return null;
              const pts = p.coordinates
                .map((pt) => {
                  const s = toScreen(pt);
                  return `${s.x},${s.y}`;
                })
                .join(' ');
              return (
                <SvgPolyline
                  key={`p-${idx}`}
                  points={pts}
                  fill="none"
                  stroke={p.color || '#FF202A'}
                  strokeWidth={p.weight || 4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={p.dashed ? '8,6' : undefined}
                />
              );
            })}
          </Svg>
        ) : null}

        {layout.width > 0 &&
          markers.map((m) => {
            const pos = toScreen(m);
            const size = m.size || 26;
            return (
              <View
                key={m.id}
                pointerEvents="none"
                style={[
                  styles.markerPin,
                  {
                    left: pos.x - size / 2,
                    top: pos.y - size / 2,
                    width: size,
                    height: size,
                    borderRadius: size / 2,
                    backgroundColor: m.color || '#FF202A',
                  },
                ]}
              >
                {m.label ? <Text style={styles.markerLabel}>{m.label}</Text> : null}
              </View>
            );
          })}
      </View>

      {/* Zoom Controls */}
      <View style={styles.zoomControls}>
        <Pressable
          onPress={() => setZoom((z) => Math.min(MAX_ZOOM, z + 1))}
          style={styles.zoomBtn}
        >
          <Ionicons name="add" size={18} color="#FFFFFF" />
        </Pressable>
        <View style={styles.zoomDivider} />
        <Pressable
          onPress={() => setZoom((z) => Math.max(MIN_ZOOM, z - 1))}
          style={styles.zoomBtn}
        >
          <Ionicons name="remove" size={18} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    overflow: 'hidden',
    backgroundColor: '#1B1C22',
  },
  markerPin: {
    position: 'absolute',
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 4,
    elevation: 4,
  },
  markerLabel: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
  },
  zoomControls: {
    position: 'absolute',
    right: 12,
    top: '38%',
    backgroundColor: 'rgba(17, 17, 22, 0.88)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    overflow: 'hidden',
  },
  zoomBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomDivider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
});
