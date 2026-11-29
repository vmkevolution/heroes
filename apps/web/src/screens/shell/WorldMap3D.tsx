import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useThree, type ThreeEvent } from "@react-three/fiber";
import { Billboard, Html, OrbitControls, useTexture } from "@react-three/drei";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { getHero as heroCard } from "@heroes/data";
import { hexKey, marksAt, fieldAt, sameHex, tileHexes, type AdventureState, type Hex, type PlacedTile } from "@heroes/engine";

/** Same geometry as the tile pictures: 420 px wide = 3 Fields across; 100 px = 1 world unit. */
const HEX_W = 140;
const HEX_R = HEX_W / Math.sqrt(3);
const TILE_W = 420;
const TILE_H = 5 * HEX_R;
const S = 1 / 100;
const BASE = import.meta.env.BASE_URL;
const BACKS: Record<string, string> = { starting: "1", far: "2-3", near: "4-5", center: "6-7" };
export const tileImage = (tileId: string) => `${BASE}tiles/${tileId.replace("#", "x")}.webp`;
const backImage = (group: string) => `${BASE}tiles/back-${BACKS[group] ?? "2-3"}.webp`;

export const hexToWorld = (h: Hex): [number, number] => [HEX_W * (h.q + h.r / 2) * S, 1.5 * HEX_R * h.r * S];

export type FieldHighlight = "move" | "discover" | "slot";

export interface MapPick {
  hex: Hex;
  /** Screen position of the click, for the context menu. */
  x: number;
  y: number;
}

export interface PendingTile {
  center: Hex;
  tileId: string;
  rotation: number;
}

function useSrgb(tex: { colorSpace: string; anisotropy: number }) {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
}

function TileMesh({ tile, preview }: { tile: PlacedTile; preview: PendingTile | null }) {
  const faceUp = tile.faceUp || !!preview;
  const tex = useTexture(faceUp ? tileImage(preview?.tileId ?? tile.tileId) : backImage(tile.group));
  useSrgb(tex);
  const [x, z] = hexToWorld(tile.center);
  const rot = preview ? preview.rotation : tile.rotation;
  return (
    <group position={[x, preview ? 0.08 : 0, z]} rotation={[0, (-rot * Math.PI) / 3, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[TILE_W * S, TILE_H * S]} />
        <meshStandardMaterial map={tex} alphaTest={0.5} color={faceUp ? "#ffffff" : "#9a9ab8"} roughness={0.95} />
      </mesh>
    </group>
  );
}

function PlacingTile({ pending }: { pending: PendingTile }) {
  const tex = useTexture(tileImage(pending.tileId));
  useSrgb(tex);
  const [x, z] = hexToWorld(pending.center);
  return (
    <group position={[x, 0.1, z]} rotation={[0, (-pending.rotation * Math.PI) / 3, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[TILE_W * S, TILE_H * S]} />
        <meshStandardMaterial map={tex} transparent alphaTest={0.5} opacity={0.92} emissive="#3a2a00" />
      </mesh>
    </group>
  );
}

const HIGHLIGHT: Record<FieldHighlight, string> = { move: "#6fcf7c", discover: "#8f7cf5", slot: "#e0b252" };

function FieldPicker({
  hex,
  highlight,
  selected,
  onPick,
  onHover,
}: {
  hex: Hex;
  highlight: FieldHighlight | null;
  selected: boolean;
  onPick: (p: MapPick) => void;
  onHover: (h: Hex | null) => void;
}) {
  const [hover, setHover] = useState(false);
  const [x, z] = hexToWorld(hex);
  const color = selected ? "#ffd27a" : highlight ? HIGHLIGHT[highlight] : "#fff4d6";
  const opacity = selected ? 0.55 : highlight ? (hover ? 0.6 : 0.38) : hover ? 0.22 : 0;
  const ring = !!highlight || selected;
  return (
    <group position={[x, 0.025, z]} rotation={[-Math.PI / 2, 0, Math.PI / 6]}>
      <mesh
        renderOrder={2}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          onHover(hex);
        }}
        onPointerOut={() => {
          setHover(false);
          onHover(null);
        }}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          if (e.delta > 6) return; // a drag of the view, not a click
          onPick({ hex, x: e.nativeEvent.clientX, y: e.nativeEvent.clientY });
        }}
      >
        <circleGeometry args={[HEX_R * S * 0.95, 6]} />
        <meshBasicMaterial color={color} transparent opacity={opacity * 0.6} depthWrite={false} toneMapped={false} />
      </mesh>
      {ring && (
        <mesh renderOrder={3} position={[0, 0, 0.002]}>
          <ringGeometry args={[HEX_R * S * 0.8, HEX_R * S * 0.93, 6]} />
          <meshBasicMaterial color={color} transparent opacity={hover || selected ? 1 : 0.85} depthWrite={false} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

/** A Hero standee: portrait from the Hero card, framed in the player's colour, on a round base. */
function HeroStandee({ heroId, pos, color, main, selected }: { heroId: string; pos: [number, number]; color: string; main: boolean; selected: boolean }) {
  const card = heroCard(heroId);
  const tex = useTexture(`${BASE}cards/${card.image}`);
  const portrait = useMemo(() => {
    const t = tex.clone();
    t.colorSpace = THREE.SRGBColorSpace;
    // The portrait is the top-left part of the Hero card (x 5–125, y 5–122 of 300 × 213), cut to the standee's 0.7 ratio.
    t.repeat.set(0.27, 0.55);
    t.offset.set(0.08, 0.427);
    t.needsUpdate = true;
    return t;
  }, [tex]);
  const scale = main ? 1 : 0.8;
  const w = 0.46 * scale;
  const h = 0.66 * scale;
  return (
    <group position={[pos[0], 0, pos[1]]}>
      <mesh position={[0, 0.03, 0]} castShadow>
        <cylinderGeometry args={[0.26 * scale, 0.3 * scale, 0.06, 32]} />
        <meshStandardMaterial color={color} roughness={0.5} metalness={0.2} />
      </mesh>
      {selected && (
        <mesh position={[0, 0.065, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.3 * scale, 0.36 * scale, 40]} />
          <meshBasicMaterial color="#ffd27a" />
        </mesh>
      )}
      <Html position={[0, 0.02, 0.34 * scale]} center zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}>
        <div className="standee-name" style={{ background: color }}>
          {card.name}
        </div>
      </Html>
      <Billboard position={[0, 0.07 + h / 2 + 0.04, 0]} lockX lockZ>
        <mesh position={[0, 0, -0.005]}>
          <planeGeometry args={[w + 0.07, h + 0.07]} />
          <meshBasicMaterial color={selected ? "#ffd27a" : color} />
        </mesh>
        <mesh>
          <planeGeometry args={[w, h]} />
          <meshBasicMaterial map={portrait} toneMapped={false} />
        </mesh>
      </Billboard>
    </group>
  );
}

function Flag({ pos, color }: { pos: [number, number]; color: string }) {
  return (
    <group position={[pos[0] + 0.32, 0, pos[1] - 0.3]}>
      <mesh position={[0, 0.2, 0]}>
        <cylinderGeometry args={[0.012, 0.012, 0.4, 8]} />
        <meshStandardMaterial color="#e8dcc0" />
      </mesh>
      <mesh position={[0.08, 0.34, 0]}>
        <boxGeometry args={[0.16, 0.1, 0.01]} />
        <meshStandardMaterial color={color} />
      </mesh>
    </group>
  );
}

function Guard({ pos }: { pos: [number, number] }) {
  return (
    <mesh position={[pos[0] - 0.3, 0.14, pos[1] - 0.28]}>
      <octahedronGeometry args={[0.11]} />
      <meshStandardMaterial color="#e5604a" emissive="#5a160c" />
    </mesh>
  );
}

function BlackCube({ pos }: { pos: [number, number] }) {
  return (
    <mesh position={[pos[0] - 0.3, 0.06, pos[1] - 0.28]}>
      <boxGeometry args={[0.12, 0.12, 0.12]} />
      <meshStandardMaterial color="#111" />
    </mesh>
  );
}

/** Moves the camera to a target when `focus` changes (recenter button, hero selection). */
function CameraRig({ focus, focusKey, controls }: { focus: [number, number]; focusKey: number; controls: React.RefObject<OrbitControlsImpl | null> }) {
  const { camera } = useThree();
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    const offset = camera.position.clone().sub(c.target);
    c.target.set(focus[0], 0, focus[1]);
    camera.position.copy(c.target.clone().add(offset));
    c.update();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);
  return null;
}

export function WorldMap3D({
  state,
  playerColor,
  highlights,
  slots,
  pending,
  selectedHex,
  selectedHeroId,
  focus,
  focusKey,
  onPick,
  onHover,
}: {
  state: AdventureState;
  playerColor: (id: string | null) => string;
  highlights: Map<string, FieldHighlight>;
  slots: Hex[];
  pending: (PendingTile & { kind: "discover" | "place" }) | null;
  selectedHex: Hex | null;
  selectedHeroId: string | null;
  focus: Hex;
  focusKey: number;
  onPick: (p: MapPick) => void;
  onHover: (h: Hex | null) => void;
}) {
  const controls = useRef<OrbitControlsImpl | null>(null);
  const [fx, fz] = hexToWorld(focus);
  const fields = useMemo(() => state.tiles.flatMap((t) => tileHexes(t)), [state.tiles]);
  const slotHexes = useMemo(
    () => slots.flatMap((s) => tileHexes({ tileId: "", group: "far", center: s, rotation: 0, faceUp: true })),
    [slots],
  );
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      camera={{ position: [fx, 6.2, fz + 4.6], fov: 42, near: 0.1, far: 200 }}
      onContextMenu={(e) => e.preventDefault()}
      style={{ background: "radial-gradient(ellipse at 50% 40%, #2a2016 0%, #0f0b08 75%)" }}
    >
      <ambientLight intensity={0.75} />
      <directionalLight position={[fx + 4, 10, fz + 3]} intensity={1.4} castShadow />
      <hemisphereLight args={["#fff2d6", "#20160e", 0.35]} />
      <OrbitControls
        ref={controls}
        target={[fx, 0, fz]}
        enableDamping
        dampingFactor={0.12}
        minPolarAngle={0.25}
        maxPolarAngle={1.1}
        minDistance={3}
        maxDistance={28}
        screenSpacePanning={false}
        mouseButtons={{ LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE }}
      />
      <CameraRig focus={[fx, fz]} focusKey={focusKey} controls={controls} />
      <Suspense fallback={null}>
        {state.tiles.map((tile) => (
          <TileMesh
            key={hexKey(tile.center)}
            tile={tile}
            preview={pending?.kind === "discover" && sameHex(pending.center, tile.center) ? pending : null}
          />
        ))}
        {pending?.kind === "place" && <PlacingTile pending={pending} />}
        {state.heroes.map((h) => {
          const same = state.heroes.filter((o) => sameHex(o.pos, h.pos));
          const [x, z] = hexToWorld(h.pos);
          const dx = same.length > 1 ? (same.indexOf(h) - (same.length - 1) / 2) * 0.42 : 0;
          const owner = state.players.find((p) => p.id === h.owner);
          return (
            <HeroStandee
              key={h.id}
              heroId={h.kind === "main" && owner ? owner.hero : (owner?.hero ?? "")}
              pos={[x + dx, z + 0.12]}
              color={playerColor(h.owner)}
              main={h.kind === "main"}
              selected={h.id === selectedHeroId}
            />
          );
        })}
      </Suspense>
      {fields.map((h) => {
        const m = marksAt(state, h);
        const info = fieldAt(state, h);
        const pos = hexToWorld(h);
        const guarded = !!info?.tile.faceUp && !!info.field.difficulty && !m.cleared && !m.everFlagged && !m.blackCube;
        return (
          <group key={`m-${hexKey(h)}`}>
            {m.flag && <Flag pos={pos} color={playerColor(m.flag)} />}
            {m.blackCube && <BlackCube pos={pos} />}
            {guarded && <Guard pos={pos} />}
          </group>
        );
      })}
      {fields.map((h) => (
        <FieldPicker
          key={hexKey(h)}
          hex={h}
          highlight={highlights.get(hexKey(h)) ?? null}
          selected={!!selectedHex && sameHex(selectedHex, h)}
          onPick={onPick}
          onHover={onHover}
        />
      ))}
      {slotHexes.map((h) => (
        <FieldPicker key={`s-${hexKey(h)}`} hex={h} highlight="slot" selected={false} onPick={onPick} onHover={onHover} />
      ))}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[fx, -0.02, fz]} receiveShadow>
        <planeGeometry args={[200, 200]} />
        <meshStandardMaterial color="#17110b" roughness={1} />
      </mesh>
    </Canvas>
  );
}
