import { getTile } from "@heroes/data";
import { hexKey, tileHexes, type AdventureState, type Hex } from "@heroes/engine";

const TERRAIN_COLOR: Record<string, string> = {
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

const R = 1;
const W = Math.sqrt(3) * R;
const px = (h: Hex) => ({ x: W * (h.q + h.r / 2), y: 1.5 * R * h.r });
const points = (x: number, y: number) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 180) * (60 * i - 90);
    return `${(x + R * Math.cos(a)).toFixed(2)},${(y + R * Math.sin(a)).toFixed(2)}`;
  }).join(" ");

function terrainColor(tileId: string): string {
  try {
    return TERRAIN_COLOR[getTile(tileId).terrain] ?? "#5a5040";
  } catch {
    return "#5a5040";
  }
}

/** Whole map at a glance: terrain colours, hidden tiles, every hero; click to move the camera there. */
export function Minimap({
  state,
  playerColor,
  onGo,
  label,
}: {
  state: AdventureState;
  playerColor: (id: string | null) => string;
  onGo: (h: Hex) => void;
  label: string;
}) {
  const fields = state.tiles.flatMap((t) => tileHexes(t).map((h) => ({ h, t })));
  const xs = fields.map((f) => px(f.h).x);
  const ys = fields.map((f) => px(f.h).y);
  const minX = Math.min(...xs) - 1.5;
  const minY = Math.min(...ys) - 1.5;
  const w = Math.max(...xs) + 1.5 - minX;
  const h = Math.max(...ys) + 1.5 - minY;
  return (
    <svg className="minimap" viewBox={`${minX} ${minY} ${w} ${h}`} role="img" aria-label={label}>
      {fields.map(({ h: hex, t }) => {
        const p = px(hex);
        return (
          <polygon
            key={hexKey(hex)}
            points={points(p.x, p.y)}
            fill={t.faceUp ? terrainColor(t.tileId) : "#2b2a55"}
            stroke="#14100c"
            strokeWidth={0.12}
            onClick={() => onGo(hex)}
          />
        );
      })}
      {state.heroes.map((hero) => {
        const p = px(hero.pos);
        return <circle key={hero.id} cx={p.x} cy={p.y} r={hero.kind === "main" ? 0.75 : 0.55} fill={playerColor(hero.owner)} stroke="#fff3dc" strokeWidth={0.2} onClick={() => onGo(hero.pos)} />;
      })}
    </svg>
  );
}
