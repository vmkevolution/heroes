import { lazy, Suspense, useState, type ReactNode } from "react";
import { getHero as heroCard, getTile, getVariant } from "@heroes/data";
import {
  cardSide,
  fieldAt,
  fieldHex,
  getHero,
  getPlayer,
  getUnitByUid,
  hasRangedPenalty,
  isAdjacent,
  legalMoves,
  legalTargets,
  legalWallTargets,
  playersToAct,
  sidePlayer,
  statsOf,
  totalMp,
  wallProtects,
  type AdventureAction,
  type AdventureState,
  type CombatAction,
  type CombatUnit,
  type PlayerId,
  type Pos,
  type Side,
} from "@heroes/engine";
import { useI18n } from "../../i18n.tsx";
import { assetImage, cardImage, unitName } from "../../cards.ts";
import { CombatLog, damageRange, PhasePanel } from "../CombatScreen.tsx";
import { CombatBuildings, HandPanel } from "../CardsPanels.tsx";
import type { CombatGround } from "./CombatBoard3D.tsx";
import { tileImage } from "./assets.ts";

const CombatBoard3D = lazy(() => import("./CombatBoard3D.tsx").then((m) => ({ default: m.CombatBoard3D })));

const HEX_W = 140;
const HEX_R = HEX_W / Math.sqrt(3);
const TILE_W = 420;
const TILE_H = 5 * HEX_R;

/** The Field under the attacking hero: its tile picture, cropped around the Field, and its terrain. */
function combatGround(state: AdventureState, heroId: string): CombatGround {
  const hero = state.heroes.find((h) => h.id === heroId);
  const info = hero ? fieldAt(state, hero.pos) : null;
  if (!info) return { image: null, crop: null, terrain: "" };
  const tile = getTile(info.tile.tileId);
  const off = fieldHex({ q: 0, r: 0 }, 0, info.index);
  const cx = TILE_W / 2 + HEX_W * (off.q + off.r / 2);
  const cy = TILE_H / 2 + 1.5 * HEX_R * off.r;
  const size = 1.25 * HEX_W;
  const w = size / TILE_W;
  const h = size / TILE_H;
  const x = Math.min(1 - w, Math.max(0, (cx - size / 2) / TILE_W));
  const y = Math.min(1 - h, Math.max(0, 1 - (cy + size / 2) / TILE_H));
  return { image: tileImage(info.tile.tileId), crop: { x, y, w, h }, terrain: tile.terrain };
}

interface Preview {
  attacker: CombatUnit;
  target: CombatUnit;
  dealt: [number, number];
  hpAfter: [number, number];
  /** Retaliation damage range, null when the target cannot strike back. */
  back: [number, number] | null;
  penalty: boolean;
}

/** Combat screen in the game frame: initiative strip, 3D board on the Field's terrain, phase panel, combat hand. */
export function CombatStage({
  state,
  act,
  error,
  playerName,
  playerColor,
  local,
  session,
}: {
  state: AdventureState;
  act: (a: AdventureAction) => void;
  error: string | null;
  playerName: (id: string | null) => string;
  playerColor: (id: string | null) => string;
  local: (player: PlayerId) => boolean;
  session?: ReactNode;
}) {
  const { t } = useI18n();
  const a = t.adv;
  const s = t.shell.combat;
  const [hoverUid, setHoverUid] = useState<string | null>(null);
  const ph = state.phase;
  if (ph.type !== "combat") throw new Error("not in combat");
  const combat = ph.combat;
  const ctx = ph.context;

  const names = new Map<string, string>();
  const addUid = (uid: string) => names.set(uid, unitName(uid.slice(uid.indexOf("-") + 1)));
  for (const u of combat.units) addUid(u.uid);
  for (const e of combat.log) {
    if ("uid" in e) addUid(e.uid);
    if (e.type === "attack") {
      addUid(e.attackerUid);
      addUid(e.targetUid);
    }
  }
  const owner = (side: Side) => sidePlayer(state, ctx, side);
  const sideNames: Record<Side, string> = { attacker: playerName(owner("attacker")), defender: playerName(owner("defender")) };
  const sideLabel = (side: Side) => sideNames[side];
  const sideColor: Record<Side, string> = {
    attacker: playerColor(owner("attacker")),
    defender: owner("defender") ? playerColor(owner("defender")) : "#6d6a63",
  };
  const hero = getHero(state, ctx.attackerHero);
  const ground = combatGround(state, ctx.attackerHero);
  const cph = combat.phase;
  const active = cph.type === "activation" ? getUnitByUid(combat, cph.uid) : null;
  const canControl = (side: Side) => {
    const o = owner(side);
    return o ? local(o) : playersToAct(state).some(local);
  };
  const mine = !!active && canControl(active.side);
  const moves = active && mine ? legalMoves(combat, active.uid) : [];
  const targets = active && mine ? legalTargets(combat, active.uid) : [];
  const wallTargets = active && mine ? legalWallTargets(combat, active.uid) : [];
  // No surrender when defending your own Faction Town (p. 46).
  const ownTownSiege = ctx.foe.kind === "siege" && active?.side === "defender" && fieldAt(state, ctx.foe.hex)?.field.location === "town";
  const canSurrender = ctx.foe.kind !== "neutral" && active !== null && !ownTownSiege;
  const doCombat = (action: CombatAction) => act({ type: "combat", action });

  const preview = (target: CombatUnit): Preview | null => {
    if (!active) return null;
    const raw = damageRange(active, target);
    // Walls protect defenders behind them: 1 less damage (p. 47).
    const cut = wallProtects(combat, active, target) ? 1 : 0;
    const dealt: [number, number] = [Math.max(0, raw[0] - cut), Math.max(0, raw[1] - cut)];
    const ts = statsOf(target);
    const hpLeft = ts.hp - target.damage;
    const hpAfter: [number, number] = [Math.max(0, hpLeft - dealt[1]), Math.max(0, hpLeft - dealt[0])];
    const survives = hpAfter[1] > 0 || target.variant === "pack";
    const canBack = survives && isAdjacent(active.pos, target.pos) && (!target.retaliated || target.unitId === "griffins");
    return { attacker: active, target, dealt, hpAfter, back: canBack ? damageRange(target, active) : null, penalty: hasRangedPenalty(combat, active, target) };
  };
  const hovered = hoverUid ? combat.units.find((u) => u.uid === hoverUid) : null;
  const pv = hovered && targets.includes(hovered.uid) ? preview(hovered) : null;

  const onCell = (p: Pos) => {
    if (!active || !mine) return;
    // The Arrow Tower is drawn beside the board (p. 46).
    const occupant = p.col >= 4 ? combat.units.find((u) => u.unitId === "arrow_tower") : combat.units.find((u) => u.pos.col === p.col && u.pos.row === p.row);
    if (!occupant && p.row === 2 && wallTargets.includes(p.col)) doCombat({ type: "attack-wall", uid: active.uid, col: p.col });
    else if (occupant && targets.includes(occupant.uid)) doCombat({ type: "attack", uid: active.uid, targetUid: occupant.uid });
    else if (!occupant && moves.some((m) => m.col === p.col && m.row === p.row)) doCombat({ type: "move", uid: active.uid, to: p });
  };

  // Initiative strip: the active unit, then those still to act by initiative, then the ones done.
  const order = [...combat.units].sort((x, y) => {
    const rank = (u: CombatUnit) => (u.uid === active?.uid ? 0 : u.activated ? 2 : 1);
    return rank(x) - rank(y) || statsOf(y).initiative - statsOf(x).initiative;
  });

  const foeLabel = ctx.foe.kind === "neutral" ? s.neutrals : sideNames.defender;
  const heroImg = assetImage(heroCard(getPlayer(state, hero.owner).hero).image);
  const handSides = (["attacker", "defender"] as const).filter((side) => {
    const o = owner(side);
    return o && local(o) && cardSide(state, ctx, o) === side;
  });

  const inspect = hovered ?? active;

  return (
    <div className="shell combat-shell">
      <header className="shell-top combat-top">
        <div className="shell-logo">{s.title}</div>
        <div className="combat-who">
          <i style={{ background: sideColor.attacker }} /> <b>{sideNames.attacker}</b> <span className="muted">{s.attacks}</span>{" "}
          <i style={{ background: sideColor.defender }} /> <b>{foeLabel}</b>
        </div>
        <div className="grow" />
        {ground.terrain && (
          <span className="muted small">
            {s.terrain} : <b>{t.shell.terrainName(ground.terrain)}</b>
          </span>
        )}
        <span className="combat-round">
          {t.round} <b>{combat.round}</b>
        </span>
        <span className="muted small">{s.rules}</span>
      </header>

      <div className="ini-strip">
        <div className="ini-head">
          <span className="lbl">{s.order}</span>
          <span className="muted small">{s.orderHint}</span>
        </div>
        {order.map((u) => (
          <button
            key={u.uid}
            className={`ini ${u.uid === active?.uid ? "on" : ""} ${u.activated && u.uid !== active?.uid ? "done" : ""}`}
            style={{ borderColor: sideColor[u.side] }}
            onMouseEnter={() => setHoverUid(u.uid)}
            onMouseLeave={() => setHoverUid(null)}
            title={names.get(u.uid)}
          >
            {cardImage(u.unitId, u.variant) && <img src={cardImage(u.unitId, u.variant)!} alt="" />}
            <span>
              {statsOf(u).initiative} · {unitName(u.unitId)}
            </span>
          </button>
        ))}
      </div>

      <div className="combat-body">
        <main className="combat-board">
          <div className="board-label top" style={{ borderColor: sideColor.defender }}>
            {t.defender} · {foeLabel}
          </div>
          <div className="board-label bottom" style={{ borderColor: sideColor.attacker }}>
            {t.attacker} · {sideNames.attacker}
          </div>
          <Suspense fallback={<div className="loading-3d">…</div>}>
          <CombatBoard3D
            combat={combat}
            ground={ground}
            sideColor={sideColor}
            activeUid={active?.uid ?? null}
            moves={moves}
            targets={targets}
            hoverUid={hoverUid}
            preview={(u) => preview(u)?.dealt ?? null}
            wallTargets={wallTargets}
            onCell={onCell}
            onHover={setHoverUid}
          />
          </Suspense>
          {pv && (
            <div className="panel attack-preview">
              <span className="lbl">{s.previewTitle}</span>
              <div>
                <b>{unitName(pv.attacker.unitId)}</b> → <b>{unitName(pv.target.unitId)}</b>
              </div>
              <div className="pv-row">
                <span>{s.dealt}</span>
                <b className="bad">{range(pv.dealt)}</b>
              </div>
              <div className="pv-row">
                <span>{s.after(unitName(pv.target.unitId))}</span>
                <b>
                  {range(pv.hpAfter)} / {statsOf(pv.target).hp} {s.hp}
                </b>
              </div>
              <div className="pv-row">
                <span>{s.retaliation}</span>
                <b className={pv.back ? "bad" : "good"}>{pv.back ? range(pv.back) : s.none}</b>
              </div>
              {pv.back && pv.back[1] >= statsOf(pv.attacker).hp - pv.attacker.damage && (
                <p className="why">{s.risk(unitName(pv.attacker.unitId))}</p>
              )}
              {pv.penalty && <p className="why">{t.penalty}</p>}
              {pv.target.defending && <p className="muted small">{s.defendingNote}</p>}
              <p className="muted small">{s.dieNote}</p>
            </div>
          )}
          {!mine && active && <div className="board-wait">{t.net.waitingFor(sideLabel(active.side))}</div>}
        </main>

        <aside className="combat-side">
          {session}
          {error && <p className="error">{error}</p>}
          {inspect && (
            <div className="panel unit-card">
              <span className="lbl">
                {inspect.uid === active?.uid ? s.activeUnit : s.hoveredUnit} · {sideLabel(inspect.side)}
              </span>
              <div className="unit-card-body">
                {cardImage(inspect.unitId, inspect.variant) && <img src={cardImage(inspect.unitId, inspect.variant)!} alt="" />}
                <div>
                  <div className="h">{unitName(inspect.unitId)}</div>
                  <div className="muted small">
                    {getVariant(inspect.unitId, inspect.variant).label} · {t.shell.town.unitType(statsOf(inspect).type)}
                  </div>
                  <div className="unit-stats-grid">
                    <span>
                      {t.statAttack} <b>{statsOf(inspect).attack}</b>
                    </span>
                    <span>
                      {t.statDefense} <b>{statsOf(inspect).defense}</b>
                    </span>
                    <span>
                      {s.hp}{" "}
                      <b>
                        {statsOf(inspect).hp - inspect.damage} / {statsOf(inspect).hp}
                      </b>
                    </span>
                    <span>
                      {s.initiative} <b>{statsOf(inspect).initiative}</b>
                    </span>
                  </div>
                </div>
              </div>
              {inspect.uid === active?.uid && mine && <p className="small hint">{targets.length ? s.hintTargets : moves.length ? s.hintMove : s.hintNothing}</p>}
            </div>
          )}
          <PhasePanel
            state={combat}
            cards={null}
            act={doCombat}
            names={names}
            sideLabel={sideLabel}
            canContinue={totalMp(hero) >= 1}
          />
          {cph.type === "round-end" && totalMp(hero) < 1 && <p className="warn">{a.noMpToContinue}</p>}
          {canSurrender && (
            <button className="btn" onClick={() => act({ type: "surrender", side: active!.side })}>
              {a.surrender} · {sideNames[active!.side]}
            </button>
          )}
          <CombatLog log={combat.log} names={names} sideLabel={sideLabel} />
        </aside>
      </div>

      <footer className="combat-foot">
        <div className="combat-foot-head">
          <span className="h">{s.handTitle}</span>
          <span className="muted small">{handSides.length ? s.handHint : s.noHand}</span>
        </div>
        <div className="combat-hand">
          {handSides.map((side) => {
            const o = owner(side)!;
            return (
              <div key={side}>
                <HandPanel state={state} player={getPlayer(state, o)} act={act} context={{ combat, side, unitNames: names }} />
                <CombatBuildings state={state} player={getPlayer(state, o)} act={act} />
              </div>
            );
          })}
        </div>
        <div className="combat-hero">
          {heroImg && (
            <div className="bb-portrait">
              <img src={heroImg} alt="" />
            </div>
          )}
          <div>
            <b>{playerName(hero.owner)}</b>
            <div className="muted small">
              {s.heroInCombat} · {totalMp(hero)} {t.shell.mp}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

const range = ([lo, hi]: [number, number]) => (lo === hi ? `${lo}` : `${lo} – ${hi}`);
