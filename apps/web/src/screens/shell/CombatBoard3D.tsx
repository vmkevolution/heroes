import { Suspense, useMemo, useRef } from "react";
import { Canvas, useFrame, type ThreeEvent } from "@react-three/fiber";
import { Html, useTexture } from "@react-three/drei";
import * as THREE from "three";
import { cardUrl, textureUrl } from "./assets.ts";
import { COLS, ROWS, samePos, statsOf, type CombatState, type CombatUnit, type Pos, type Side } from "@heroes/engine";
import { cardImage, unitName } from "../../cards.ts";

/** Combat board cells in world units (the printed board is 4 × 5 cards, p. 40). */
const CW = 1.45;
const CH = 1.2;
const GAP = 0.1;
export const cellToWorld = (p: Pos): [number, number] => [(p.col - (COLS - 1) / 2) * (CW + GAP), -(p.row - (ROWS - 1) / 2) * (CH + GAP)];

export const TERRAIN_COLOR: Record<string, string> = {
  Grass: "#4f7a35",
  Dirt: "#7a5f3a",
  Snow: "#c9d3dc",
  Swamp: "#3f5a3a",
  Rough: "#8a7350",
  Highlands: "#6e7a3c",
  Subterranean: "#4a3f52",
  Water: "#2f5f8f",
  "Elemental Fire": "#b0482a",
  "Elemental Water": "#3a78b0",
  "Elemental Air": "#9fb6c9",
  "Elemental Earth": "#6b5a3a",
};

export interface CombatGround {
  /** Picture of the map tile where the fight happens. */
  image: string | null;
  /** Crop of that picture centred on the Field, as texture offset/repeat. */
  crop: { x: number; y: number; w: number; h: number } | null;
  terrain: string;
}

export interface CombatBoardProps {
  combat: CombatState;
  ground: CombatGround;
  sideColor: Record<Side, string>;
  activeUid: string | null;
  moves: Pos[];
  targets: string[];
  hoverUid: string | null;
  /** Damage range shown on each attackable unit. */
  preview: (target: CombatUnit) => [number, number] | null;
  /** Columns of the Walls or Gate the active unit may destroy (siege, p. 46). */
  wallTargets?: number[];
  onCell: (p: Pos) => void;
  onHover: (uid: string | null) => void;
}

function Ground({ ground }: { ground: CombatGround }) {
  const color = TERRAIN_COLOR[ground.terrain] ?? "#5a5040";
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
        <planeGeometry args={[40, 40]} />
        <meshStandardMaterial color={color} roughness={1} />
      </mesh>
      {ground.image && (
        <Suspense fallback={null}>
          <GroundPicture image={ground.image} crop={ground.crop} />
        </Suspense>
      )}
    </group>
  );
}

function GroundPicture({ image, crop }: { image: string; crop: CombatGround["crop"] }) {
  const tex = useTexture(textureUrl(image));
  const t = useMemo(() => {
    const c = tex.clone();
    c.colorSpace = THREE.SRGBColorSpace;
    c.anisotropy = 8;
    if (crop) {
      c.repeat.set(crop.w, crop.h);
      c.offset.set(crop.x, crop.y);
    }
    c.needsUpdate = true;
    return c;
  }, [tex, crop]);
  const w = COLS * (CW + GAP) + 3.2;
  const h = ROWS * (CH + GAP) + 1.6;
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]}>
      <planeGeometry args={[Math.max(w, h * 1.05), Math.max(w, h * 1.05)]} />
      <meshStandardMaterial map={t} transparent roughness={1} color="#d8d0c4" />
    </mesh>
  );
}

function Cell({ p, kind, onCell }: { p: Pos; kind: "move" | "target" | "active" | "zone-a" | "zone-d" | "mid"; onCell: (p: Pos) => void }) {
  const [x, z] = cellToWorld(p);
  const fill = { move: "#6fcf7c", target: "#e5604a", active: "#e0b252", "zone-a": "#000000", "zone-d": "#000000", mid: "#000000" }[kind];
  const opacity = { move: 0.45, target: 0.35, active: 0.4, "zone-a": 0.18, "zone-d": 0.18, mid: 0.08 }[kind];
  const edge = { move: "#9ff0a8", target: "#ff8a70", active: "#ffd27a", "zone-a": "#f3e6c8", "zone-d": "#f3e6c8", mid: "#f3e6c8" }[kind];
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onCell(p);
  };
  const outline = useMemo(() => {
    const s = new THREE.Shape();
    const w = CW / 2;
    const h = CH / 2;
    const r = 0.12;
    s.moveTo(-w + r, -h);
    s.lineTo(w - r, -h);
    s.quadraticCurveTo(w, -h, w, -h + r);
    s.lineTo(w, h - r);
    s.quadraticCurveTo(w, h, w - r, h);
    s.lineTo(-w + r, h);
    s.quadraticCurveTo(-w, h, -w, h - r);
    s.lineTo(-w, -h + r);
    s.quadraticCurveTo(-w, -h, -w + r, -h);
    return s;
  }, []);
  const hole = useMemo(() => {
    const s = outline.clone();
    s.holes = [new THREE.Path(new THREE.Shape(outline.getPoints(24).map((v) => v.clone().multiplyScalar(0.95))).getPoints())];
    return s;
  }, [outline]);
  return (
    <group position={[x, 0.005, z]} rotation={[-Math.PI / 2, 0, 0]}>
      <mesh onClick={click} renderOrder={1}>
        <shapeGeometry args={[outline] as never} />
        <meshBasicMaterial color={fill} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0, 0.002]} renderOrder={2}>
        <shapeGeometry args={[hole] as never} />
        <meshBasicMaterial color={edge} transparent opacity={kind.startsWith("zone") || kind === "mid" ? 0.45 : 0.95} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** The board spot of the Arrow Tower, beside the defender's lines (p. 46). */
export const TOWER_SPOT: Pos = { col: COLS + 0.2, row: 3.5 };

/** Siege Wall (stone) or Gate (wood) across the middle row (p. 46). */
function WallPiece({ p, gate, target, onCell }: { p: Pos; gate: boolean; target: boolean; onCell: (p: Pos) => void }) {
  const [x, z] = cellToWorld(p);
  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onCell(p);
  };
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, gate ? 0.32 : 0.42, 0]} onClick={click}>
        <boxGeometry args={[CW * 0.96, gate ? 0.64 : 0.84, 0.32]} />
        <meshStandardMaterial color={target ? "#c46a4e" : gate ? "#7a5530" : "#8d8676"} roughness={0.85} flatShading />
      </mesh>
      {!gate &&
        [-0.45, 0, 0.45].map((dx) => (
          <mesh key={dx} position={[dx, 0.94, 0]} onClick={click}>
            <boxGeometry args={[0.26, 0.2, 0.34]} />
            <meshStandardMaterial color={target ? "#c46a4e" : "#8d8676"} roughness={0.85} flatShading />
          </mesh>
        ))}
      {gate && (
        <mesh position={[0, 0.34, 0.17]}>
          <boxGeometry args={[0.08, 0.6, 0.02]} />
          <meshStandardMaterial color="#3d2a17" />
        </mesh>
      )}
    </group>
  );
}

function Rock({ p }: { p: Pos }) {
  const [x, z] = cellToWorld(p);
  return (
    <group position={[x, 0, z]}>
      <mesh position={[-0.15, 0.22, 0]} rotation={[0.3, 0.6, 0.2]}>
        <dodecahedronGeometry args={[0.36, 0]} />
        <meshStandardMaterial color="#77705f" roughness={0.9} flatShading />
      </mesh>
      <mesh position={[0.28, 0.14, 0.18]} rotation={[0.8, 0.2, 0.5]}>
        <dodecahedronGeometry args={[0.22, 0]} />
        <meshStandardMaterial color="#8a8270" roughness={0.9} flatShading />
      </mesh>
    </group>
  );
}

function UnitStandee({
  unit,
  color,
  active,
  target,
  hovered,
  preview,
  onCell,
  onHover,
}: {
  unit: CombatUnit;
  color: string;
  active: boolean;
  target: boolean;
  hovered: boolean;
  preview: [number, number] | null;
  onCell: (p: Pos) => void;
  onHover: (uid: string | null) => void;
}) {
  const img = cardImage(unit.unitId, unit.variant);
  const tex = useTexture(textureUrl(img ?? cardUrl("adventure-back.webp")));
  useMemo(() => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
  }, [tex]);
  const [x, z] = cellToWorld(unit.pos);
  const ring = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (ring.current) ring.current.scale.setScalar(1 + 0.06 * Math.sin(clock.elapsedTime * 4));
  });
  const s = statsOf(unit);
  const hpLeft = s.hp - unit.damage;
  const done = unit.activated && !active;
  const w = 0.82;
  const h = w * 1.4;
  const lift = hovered || active ? 0.12 : 0;
  const events = {
    onClick: (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      onCell(unit.pos);
    },
    onPointerOver: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      onHover(unit.uid);
    },
    onPointerOut: () => onHover(null),
  };
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.04, 0]} {...events}>
        <cylinderGeometry args={[0.5, 0.56, 0.08, 40]} />
        <meshStandardMaterial color={color} roughness={0.45} metalness={0.25} />
      </mesh>
      {(active || target) && (
        <mesh ref={active ? ring : undefined} position={[0, 0.09, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.58, 0.66, 48]} />
          <meshBasicMaterial color={active ? "#ffd27a" : "#ff7a5c"} toneMapped={false} />
        </mesh>
      )}
      <group position={[0, 0.1 + h / 2 + lift, -0.05]} rotation={[-0.32, 0, 0]}>
        <mesh position={[0, 0, -0.01]} {...events}>
          <planeGeometry args={[w + 0.08, h + 0.08]} />
          <meshBasicMaterial color={active ? "#ffd27a" : target && hovered ? "#ff7a5c" : color} toneMapped={false} />
        </mesh>
        <mesh {...events}>
          <planeGeometry args={[w, h]} />
          <meshBasicMaterial map={tex} toneMapped={false} color={done ? "#8a8a8a" : "#ffffff"} />
        </mesh>
      </group>
      <Html position={[0, 0.02, 0.62]} center zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}>
        <div className={`cb-tag ${unit.side} ${done ? "done" : ""}`}>
          <div className="cb-name">{unitName(unit.unitId)}</div>
          <div className="cb-hp">
            <div style={{ width: `${(100 * hpLeft) / s.hp}%` }} />
            <span>
              {hpLeft}/{s.hp}
            </span>
          </div>
          {(unit.defending || unit.paralyzed || unit.retaliated) && (
            <div className="cb-badges">
              {unit.defending && <span>🛡</span>}
              {unit.paralyzed && <span>✶</span>}
              {unit.retaliated && <span>↺</span>}
            </div>
          )}
        </div>
      </Html>
      {preview && (
        <Html position={[0, 0.1 + h + 0.35 + lift, -0.3]} center zIndexRange={[6, 0]} style={{ pointerEvents: "none" }}>
          <div className="cb-dmg">💥 {preview[0] === preview[1] ? preview[0] : `${preview[0]}–${preview[1]}`}</div>
        </Html>
      )}
    </group>
  );
}

/** The 3D combat board: terrain of the map tile, 4 × 5 cells, units as card standees. */
export function CombatBoard3D(props: CombatBoardProps) {
  const { combat, ground, sideColor, activeUid, moves, targets, hoverUid, preview, onCell, onHover } = props;
  const wallTargets = props.wallTargets ?? [];
  const standing = (combat.walls ?? []).filter((w) => !w.destroyed);
  const cells: { p: Pos; kind: Parameters<typeof Cell>[0]["kind"] }[] = [];
  const active = combat.units.find((u) => u.uid === activeUid);
  for (let row = 0; row < ROWS; row++)
    for (let col = 0; col < COLS; col++) {
      const p = { col, row };
      const unit = combat.units.find((u) => samePos(u.pos, p));
      const kind = active && samePos(active.pos, p)
        ? "active"
        : unit && targets.includes(unit.uid)
          ? "target"
          : !unit && moves.some((m) => samePos(m, p))
            ? "move"
            : row === 2 && wallTargets.includes(col) && standing.some((w) => w.col === col)
              ? "target"
            : row === 2
              ? "mid"
              : row < 2
                ? "zone-a"
                : "zone-d";
      cells.push({ p, kind });
    }
  return (
    <Canvas className="combat-canvas" camera={{ position: [0, 7.4, 6.4], fov: 40 }} dpr={[1, 2]} onPointerMissed={() => onHover(null)}>
      <color attach="background" args={["#0d0a07"]} />
      <fog attach="fog" args={["#0d0a07", 12, 24]} />
      <ambientLight intensity={0.9} />
      <directionalLight position={[3, 8, 5]} intensity={1.4} />
      <CameraAim />
      <Ground ground={ground} />
      {cells.map((c) => (
        <Cell key={`${c.p.col}-${c.p.row}`} p={c.p} kind={c.kind} onCell={onCell} />
      ))}
      {combat.obstacles.map((p, i) => (
        <Rock key={i} p={p} />
      ))}
      {standing.map((w) => (
        <WallPiece key={w.col} p={{ col: w.col, row: 2 }} gate={w.kind === "gate"} target={wallTargets.includes(w.col)} onCell={onCell} />
      ))}
      <Suspense fallback={null}>
        {[...combat.units]
          .sort((a, b) => b.pos.row - a.pos.row)
          .map((u) => (u.unitId === "arrow_tower" ? { ...u, pos: TOWER_SPOT } : u))
          .map((u) => (
            <UnitStandee
              key={u.uid}
              unit={u}
              color={sideColor[u.side]}
              active={u.uid === activeUid}
              target={targets.includes(u.uid)}
              hovered={u.uid === hoverUid}
              preview={targets.includes(u.uid) ? preview(u) : null}
              onCell={onCell}
              onHover={onHover}
            />
          ))}
      </Suspense>
    </Canvas>
  );
}

function CameraAim() {
  useFrame(({ camera }) => camera.lookAt(0, 0, 0.35));
  return null;
}
