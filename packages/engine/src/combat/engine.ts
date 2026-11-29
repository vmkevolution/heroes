/**
 * Combat on the 4×5 Combat Board (rule book p. 40–45).
 *
 * The engine is pure: `applyCombatAction(state, action)` returns a new state and never
 * mutates its input. Whenever the rules wait for a player, `state.phase` says who and why.
 */
import { getVariant } from "@heroes/data";
import { rollAttackDie, type RngState } from "../rng.ts";
import { abilityOf, defenseBonusFromAttackRoll, hasUnlimitedRetaliation } from "./abilities.ts";
import { berserkActivation, fireWallAt, resolveSpell, spellDamage, undoSpell } from "./spells.ts";
import {
  backlineRow,
  distance,
  neighbors,
  flyingReach,
  groundReach,
  homeRows,
  inBounds,
  isAdjacent,
  isBlocked,
  samePos,
  wallAt,
} from "./board.ts";
import {
  ARROW_TOWER,
  COLS,
  ROWS,
  other,
  TOWER_POS,
  WALL_ROW,
  type ActivationResume,
  type CardEffect,
  type CombatAction,
  type CombatEvent,
  type CombatSetup,
  type CombatState,
  type CombatUnit,
  type PendingAttack,
  type Pos,
  type Side,
  type UnitFx,
  type UnitStats,
} from "./types.ts";

export class IllegalAction extends Error {}

const MAX_UNITS = 5;
/** Ground and Flying units move up to 3 spaces, Ranged units 1 (p. 38). */
const MOVE_RANGE = { ground: 3, flying: 3, ranged: 1 } as const;

export function statsOf(u: Pick<CombatUnit, "unitId" | "variant"> & Pick<Partial<CombatUnit>, "buffs" | "timed">): UnitStats {
  const v = getVariant(u.unitId, u.variant);
  const b: Partial<Record<string, number>> = { ...u.buffs };
  for (const t of u.timed ?? []) if (!t.cond) b[t.stat] = (b[t.stat] ?? 0) + t.amount;
  return {
    type: v.type,
    attack: Math.max(0, v.attack + (b.attack ?? 0)),
    defense: Math.max(0, v.defense + (b.defense ?? 0)),
    hp: Math.max(1, v.hp + (b.hp ?? 0)),
    initiative: v.initiative + (b.initiative ?? 0),
  };
}

export function getUnitByUid(state: CombatState, uid: string): CombatUnit {
  const u = state.units.find((x) => x.uid === uid);
  if (!u) throw new IllegalAction(`no unit "${uid}" on the board`);
  return u;
}

export function createCombat(setup: CombatSetup): CombatState {
  const state: CombatState = {
    options: { neutralSide: null, reactions: true, ...setup.options },
    round: 0,
    units: [],
    obstacles: setup.obstacles ?? [],
    rng: setup.rng,
    phase: { type: "round-end" },
    tie: null,
    log: [],
  };
  if (setup.siege) {
    state.walls = [0, 1, 2, 3].map((col) => ({ col, kind: col === setup.siege!.gateCol ? "gate" : "wall", destroyed: false }));
  }
  for (const side of ["attacker", "defender"] as const) {
    const placements = setup[side];
    if (placements.length > MAX_UNITS) throw new IllegalAction(`${side} places more than ${MAX_UNITS} units`);
    placements.forEach((p, i) => {
      if (!inBounds(p.pos) || !homeRows[side].includes(p.pos.row)) {
        throw new IllegalAction(`${side} unit ${p.unitId} must start on its own Backline or Frontline`);
      }
      if (isBlocked(state, p.pos)) throw new IllegalAction(`space ${p.pos.col},${p.pos.row} is taken`);
      getVariant(p.unitId, p.variant); // validates the card exists
      state.units.push({
        uid: `${side[0]}${i + 1}-${p.unitId}`,
        unitId: p.unitId,
        variant: p.variant,
        side,
        pos: { ...p.pos },
        damage: 0,
        activated: false,
        retaliated: false,
        defending: false,
        paralyzed: false,
      });
    });
  }
  if (setup.siege?.tower) {
    state.units.push({
      uid: `d0-${ARROW_TOWER}`,
      unitId: ARROW_TOWER,
      variant: "siege",
      side: "defender",
      pos: { ...TOWER_POS },
      damage: 0,
      activated: false,
      retaliated: false,
      defending: false,
      paralyzed: false,
    });
  }
  if (!checkOver(state)) startRound(state);
  return state;
}

export const isTower = (u: Pick<CombatUnit, "unitId">) => u.unitId === ARROW_TOWER;

/** Walls or the Gate the active unit could destroy with its attack (p. 46): any it stands next to. */
export function legalWallTargets(state: CombatState, uid: string): number[] {
  const ph = state.phase;
  if (ph.type !== "activation" || ph.uid !== uid || ph.attacked || !state.walls) return [];
  const u = getUnitByUid(state, uid);
  if (isTower(u)) return [];
  if (statsOf(u).type === "ranged" && ph.moved) return [];
  // Cyclopes destroy Walls from anywhere (unit card).
  const reach = abilityOf(u).wallBreaker ? () => true : (col: number) => isAdjacent(u.pos, { col, row: WALL_ROW });
  return state.walls.filter((w) => !w.destroyed && reach(w.col)).map((w) => w.col);
}

/** A defending unit on its own side behind a standing Wall or Gate takes 1 less damage from attacks made from the other side (p. 47). */
export function wallProtects(state: CombatState, attacker: CombatUnit, target: CombatUnit): boolean {
  if (!state.walls || target.side !== "defender" || isTower(target) || isTower(attacker)) return false;
  if (target.pos.row <= WALL_ROW || attacker.pos.row > WALL_ROW) return false;
  return state.walls.some((w) => w.col === target.pos.col && !w.destroyed);
}

// ---------------------------------------------------------------------------
// Queries used by the UI and by AI

export function activeUnit(state: CombatState): CombatUnit | null {
  return state.phase.type === "activation" ? getUnitByUid(state, state.phase.uid) : null;
}

/** Spaces the active unit may move to right now. */
export function legalMoves(state: CombatState, uid: string): Pos[] {
  const ph = state.phase;
  if (ph.type !== "activation" || ph.uid !== uid || ph.moved) return [];
  const u = getUnitByUid(state, uid);
  const { type } = statsOf(u);
  if (type !== "ranged" && ph.attacked) return [];
  if (isTower(u) || ph.bound) return [];
  if (abilityOf(u).teleport) return flyingReach(state, u.pos, COLS + ROWS, u.side); // Arch Devils: any empty space
  const range = MOVE_RANGE[type];
  return type === "flying" ? flyingReach(state, u.pos, range, u.side) : groundReach(state, u.pos, range, u.side);
}

/** Enemy units the active unit may attack right now. */
export function legalTargets(state: CombatState, uid: string): string[] {
  const ph = state.phase;
  if (ph.type !== "activation" || ph.uid !== uid || ph.attacked || ph.noAttack) return [];
  const u = getUnitByUid(state, uid);
  const { type } = statsOf(u);
  const enemies = state.units.filter((e) => e.side !== u.side);
  if (type === "ranged") {
    if (ph.moved) return [];
    const adjacent = enemies.filter((e) => isAdjacent(e.pos, u.pos));
    return (adjacent.length ? adjacent : enemies).map((e) => e.uid);
  }
  return enemies.filter((e) => isAdjacent(e.pos, u.pos)).map((e) => e.uid);
}

export function canDefend(state: CombatState, uid: string): boolean {
  const ph = state.phase;
  if (ph.type !== "activation" || ph.uid !== uid || ph.attacked) return false;
  const u = getUnitByUid(state, uid);
  return u.side !== state.options.neutralSide && !isTower(u);
}

/** Ranged penalty (p. 38): adjacent target, or own Backline into the enemy Backline. */
export function hasRangedPenalty(state: CombatState, attacker: CombatUnit, target: CombatUnit): boolean {
  if (statsOf(attacker).type !== "ranged") return false;
  // The Arrow Tower is not affected by anything related to positioning, either way (p. 46).
  if (isTower(attacker) || isTower(target)) return false;
  if (state.flags?.noPenalty?.includes(attacker.side)) return false; // Golden Bow
  const free = abilityOf(attacker).noPenalty;
  if (free === "all") return false;
  if (free === "adjacent" && isAdjacent(attacker.pos, target.pos)) return false;
  if (isAdjacent(attacker.pos, target.pos)) return true;
  return attacker.pos.row === backlineRow(attacker.side) && target.pos.row === backlineRow(target.side);
}

/** Which side must answer next (for hotseat screens and network turn handling). */
export function waitingFor(state: CombatState): Side[] {
  const ph = state.phase;
  switch (ph.type) {
    case "activation":
      return [getUnitByUid(state, ph.uid).side];
    case "reaction":
      return (["attacker", "defender"] as const).filter((s) => !ph.passed[s]);
    case "round-end":
      return [state.options.neutralSide ? other(state.options.neutralSide) : "attacker"];
    case "over":
      return [];
  }
}

// ---------------------------------------------------------------------------
// Actions

export function applyCombatAction(prev: CombatState, action: CombatAction): CombatState {
  const state = structuredClone(prev);
  const ph = state.phase;
  switch (action.type) {
    case "move": {
      if (!legalMoves(state, action.uid).some((p) => samePos(p, action.to))) {
        throw new IllegalAction(`${action.uid} cannot move to ${action.to.col},${action.to.row}`);
      }
      const u = getUnitByUid(state, action.uid);
      log(state, { type: "move", uid: u.uid, from: u.pos, to: action.to });
      u.pos = { ...action.to };
      const act = ph as Extract<typeof ph, { type: "activation" }>;
      act.moved = true;
      fireWallAt(state, u);
      if (!state.units.includes(u)) {
        if (!checkOver(state)) advance(state);
        return state;
      }
      if (checkOver(state)) return state;
      // A ranged unit that already attacked has used its whole activation.
      if (act.attacked) endActivation(state, u.uid);
      return state;
    }
    case "attack": {
      if (!legalTargets(state, action.uid).includes(action.targetUid)) {
        throw new IllegalAction(`${action.uid} cannot attack ${action.targetUid}`);
      }
      const u = getUnitByUid(state, action.uid);
      const act = ph as Extract<typeof ph, { type: "activation" }>;
      const ranged = statsOf(u).type === "ranged";
      startAttack(state, u.uid, action.targetUid, false, {
        uid: u.uid,
        moved: act.moved,
        afterAttack: ranged && !act.moved && !isTower(u) ? "may-move" : "end",
        returnTo: abilityOf(u).returnAfterAttack && act.from && !samePos(act.from, u.pos) ? act.from : undefined,
        bonus: act.bonus,
        bound: act.bound,
      });
      return state;
    }
    case "attack-wall": {
      if (!legalWallTargets(state, action.uid).includes(action.col)) throw new IllegalAction(`${action.uid} cannot reach that Wall`);
      const u = getUnitByUid(state, action.uid);
      const act = ph as Extract<typeof ph, { type: "activation" }>;
      // Always successful: no die, no cards, no abilities (p. 46).
      const wall = state.walls!.find((w) => w.col === action.col)!;
      wall.destroyed = true;
      log(state, { type: "wall-destroyed", uid: u.uid, col: wall.col, kind: wall.kind });
      towerFalls(state);
      if (checkOver(state)) return state;
      if (statsOf(u).type === "ranged" && !act.moved) state.phase = { type: "activation", uid: u.uid, moved: false, attacked: true };
      else endActivation(state, u.uid);
      return state;
    }
    case "defend": {
      if (!canDefend(state, action.uid)) throw new IllegalAction(`${action.uid} cannot defend now`);
      const u = getUnitByUid(state, action.uid);
      u.defending = true;
      log(state, { type: "defend", uid: u.uid });
      endActivation(state, u.uid);
      return state;
    }
    case "end-activation": {
      if (ph.type !== "activation" || ph.uid !== action.uid) throw new IllegalAction(`${action.uid} is not active`);
      const u = getUnitByUid(state, action.uid);
      if (u.side === state.options.neutralSide && !ph.attacked && legalTargets(state, u.uid).length > 0) {
        throw new IllegalAction("Neutral Units must attack if they can (p. 43)");
      }
      endActivation(state, u.uid);
      return state;
    }
    case "modify": {
      if (ph.type !== "reaction" || ph.passed[action.side]) throw new IllegalAction(`${action.side} cannot play a card now`);
      const attackerSide = getUnitByUid(state, ph.attack.attackerUid).side;
      // Each player boosts their own unit: Attack for the attacking unit, Defense for the target.
      const expected = action.side === attackerSide ? "attack" : "defense";
      if (action.stat !== expected) throw new IllegalAction(`${action.side} can only modify ${expected} on this attack`);
      if (action.stat === "attack") ph.attack.attackBonus += action.amount;
      else ph.attack.defenseBonus += action.amount;
      log(state, { type: "modify", side: action.side, stat: action.stat, amount: action.amount, source: action.source });
      return state;
    }
    case "pass": {
      if (ph.type !== "reaction" || ph.passed[action.side]) throw new IllegalAction(`${action.side} has nothing to pass`);
      ph.passed[action.side] = true;
      if (ph.passed.attacker && ph.passed.defender) resolveAttack(state, ph.attack, ph.then);
      return state;
    }
    case "effect": {
      if (ph.type === "over") throw new IllegalAction("the Combat is over");
      applyCardEffect(state, action.side, action.effect, action.source);
      return state;
    }
    case "spell": {
      if (ph.type === "over") throw new IllegalAction("the Combat is over");
      resolveSpell(state, action.side, action.cast, action.source);
      return state;
    }
    case "undo-spell": {
      if (ph.type === "over") throw new IllegalAction("the Combat is over");
      return undoSpell(state, action.side, action.by, action.recast);
    }
    case "continue": {
      if (ph.type !== "round-end" || state.options.neutralSide === null) throw new IllegalAction("nothing to continue");
      startRound(state);
      return state;
    }
    case "retreat": {
      if (ph.type !== "round-end" || state.options.neutralSide === null) throw new IllegalAction("cannot retreat now");
      log(state, { type: "retreat" });
      state.phase = { type: "over", winner: null, reason: "retreat" };
      log(state, { type: "over", winner: null });
      return state;
    }
  }
}

/**
 * Deals damage that ignores Defense (Spells and other non-attack effects, p. 37).
 * Pure: returns a new state.
 */
export function dealEffectDamage(prev: CombatState, uid: string, amount: number): CombatState {
  const state = structuredClone(prev);
  applyDamage(state, getUnitByUid(state, uid), amount);
  checkOver(state);
  return state;
}

// ---------------------------------------------------------------------------
// Internals (mutate the cloned draft)

function applyCardEffect(state: CombatState, side: Side, effect: CardEffect, source: string) {
  log(state, { type: "effect", side, effect, source });
  if (effect.kind === "flag") {
    const f = (state.flags ??= {});
    if (effect.flag === "no-penalty") f.noPenalty = [...(f.noPenalty ?? []), effect.side];
    else if (effect.flag === "no-rerolls") f.noRerolls = true;
    else f.noSpellDamage = true;
    return;
  }
  if (effect.kind === "siege") {
    if (!state.walls) throw new IllegalAction("play this card during a siege");
    for (const col of effect.cols) {
      const w = state.walls.find((x) => x.col === col && !x.destroyed);
      if (!w) throw new IllegalAction("choose a standing Wall or Gate");
      w.destroyed = true;
      log(state, { type: "wall-destroyed", uid: source, col, kind: w.kind });
    }
    const tower = state.units.find(isTower);
    if (effect.tower && tower) {
      state.units = state.units.filter((x) => x !== tower);
      log(state, { type: "damage", uid: tower.uid, amount: 0, flipped: false, defeated: true });
    }
    towerFalls(state);
    settle(state);
    return;
  }
  const unit = getUnitByUid(state, effect.uid);
  switch (effect.kind) {
    case "damage":
      applyDamage(state, unit, effect.amount);
      break;
    case "heal":
      unit.damage = Math.max(0, unit.damage - effect.amount);
      break;
    case "buff":
      unit.buffs = { ...unit.buffs, [effect.stat]: (unit.buffs?.[effect.stat] ?? 0) + effect.amount };
      break;
    case "paralyze":
      if (!unit.fx?.some((f) => f.kind === "no-paralysis")) unit.paralyzed = true;
      break;
    case "defend":
      unit.defending = true;
      break;
    case "cleanse":
      unit.paralyzed = false;
      unit.poison = 0;
      unit.fx = unit.fx?.filter((f) => !["berserk", "forget", "sorrow", "disrupted", "low2"].includes(f.kind));
      unit.timed = unit.timed?.filter((t) => t.amount > 0);
      for (const k of Object.keys(unit.buffs ?? {}) as (keyof NonNullable<typeof unit.buffs>)[]) if ((unit.buffs![k] ?? 0) < 0) delete unit.buffs![k];
      break;
    case "swap": {
      const other = getUnitByUid(state, effect.other);
      if (other.side !== unit.side || unit.side !== side) throw new IllegalAction("switch two of your own units");
      [unit.pos, other.pos] = [other.pos, unit.pos];
      break;
    }
    case "move":
      if (unit.side !== side || !isAdjacent(unit.pos, effect.to) || isBlocked(state, effect.to, side)) throw new IllegalAction("move one of your units to an adjacent empty space");
      log(state, { type: "move", uid: unit.uid, from: unit.pos, to: effect.to });
      unit.pos = { ...effect.to };
      fireWallAt(state, unit);
      break;
    case "fx":
      unit.fx = [...(unit.fx ?? []).filter((f) => f.kind !== effect.fx.kind), effect.fx];
      break;
    case "timed":
      (unit.timed ??= []).push({ ...effect.token });
      break;
    case "pending": {
      const ph = state.phase;
      if (ph.type !== "reaction") throw new IllegalAction("play this card when an attack is about to be rolled (p. 43)");
      if (ph.attack.attackerUid !== unit.uid) throw new IllegalAction("this card works on the attacking unit");
      if (effect.ignoreDie) ph.attack.ignoreDie = true;
      if (effect.dieMultiplier) ph.attack.dieMultiplier = effect.dieMultiplier;
      if (effect.fortune) ph.attack.fortune = { side, n: effect.fortune };
      break;
    }
  }
  settle(state);
}

/** After an effect off the attack sequence: the Combat may be over, or the acting units gone. */
function settle(state: CombatState) {
  if (checkOver(state)) return;
  // A unit taken off the board by the effect cannot finish what it was doing.
  const ph = state.phase;
  if (ph.type === "activation" && !state.units.some((u) => u.uid === ph.uid)) advance(state);
  if (ph.type === "reaction") {
    const gone = (uid: string) => !state.units.some((u) => u.uid === uid);
    if (gone(ph.attack.attackerUid) || gone(ph.attack.targetUid)) {
      if (gone(ph.then.uid)) advance(state);
      else endActivation(state, ph.then.uid);
    }
  }
}

/** All Walls and the Gate destroyed: the Arrow Tower falls too (p. 46). */
function towerFalls(state: CombatState) {
  if (!state.walls?.every((w) => w.destroyed)) return;
  const tower = state.units.find(isTower);
  if (tower) {
    state.units = state.units.filter((x) => x !== tower);
    log(state, { type: "damage", uid: tower.uid, amount: 0, flipped: false, defeated: true });
  }
}

/** Engine steps shared with combat/spells.ts. */
export const internals = { log, roll, applyDamage, paralyze, settle, towerFalls };

function log(state: CombatState, e: CombatEvent) {
  state.log.push(structuredClone(e));
}

function roll(state: CombatState): number {
  const [value, rng] = rollAttackDie(state.rng);
  state.rng = rng as RngState;
  return value;
}

function startRound(state: CombatState) {
  state.round += 1;
  state.tie = null;
  for (const u of state.units) {
    u.activated = false;
    u.retaliated = false;
    // Tokens "for 2 Combat Rounds" end with the round they were placed in plus one.
    if (u.timed) u.timed = u.timed.filter((t) => t.until >= state.round);
    if (u.fx) u.fx = u.fx.filter((f) => !((f.kind === "fire-shield" || f.kind === "disrupted") && f.round !== undefined && f.round < state.round));
  }
  if (state.hazards) state.hazards = state.hazards.filter((h) => h.until === undefined || h.until >= state.round);
  for (const side of ["attacker", "defender"] as const) {
    const m = state.mirth?.[side];
    if (m && !m.combat) delete state.mirth![side];
  }
  log(state, { type: "round-start", round: state.round });
  advance(state);
}

/** Picks the next unit in Initiative order (p. 43) or ends the Combat Round. */
function advance(state: CombatState) {
  if (state.phase.type === "over") return;
  const waiting = state.units.filter((u) => !u.activated);
  if (waiting.length === 0) {
    if (state.options.neutralSide !== null) state.phase = { type: "round-end" };
    else startRound(state);
    return;
  }
  const init = (u: CombatUnit) => statsOf(u).initiative;
  const top = Math.max(...waiting.map(init));
  const group = waiting.filter((u) => init(u) === top);
  if (!state.tie || state.tie.initiative !== top) state.tie = { initiative: top, next: "attacker" };
  const side = group.some((u) => u.side === state.tie!.next) ? state.tie.next : other(state.tie.next);
  state.tie.next = other(side);
  const unit = group.find((u) => u.side === side)!;

  unit.activated = true;
  unit.defending = false; // a Defense Token is discarded at the start of the unit's activation
  log(state, { type: "activate", uid: unit.uid });
  // Faction cubes of Haspids, Wyverns and Manticores: 1 damage as the unit activates.
  if (unit.poison) {
    unit.poison -= 1;
    log(state, { type: "ability", uid: unit.uid, ability: "poison", amount: 1 });
    const alive = applyDamage(state, unit, 1);
    if (checkOver(state)) return;
    if (!alive) {
      advance(state);
      return;
    }
  }
  if (unit.paralyzed) {
    unit.paralyzed = false;
    log(state, { type: "skip-paralyzed", uid: unit.uid });
    advance(state);
    return;
  }
  // Sorrow (spell card): this activation is skipped.
  if (unit.fx?.some((f) => f.kind === "sorrow")) {
    unit.fx = unit.fx.filter((f) => f.kind !== "sorrow");
    log(state, { type: "ability", uid: unit.uid, ability: "sorrow" });
    advance(state);
    return;
  }
  // Forgetfulness (spell card): no attack during this activation.
  const noAttack = !!unit.fx?.some((f) => f.kind === "forget");
  if (noAttack) unit.fx = unit.fx!.filter((f) => f.kind !== "forget");
  const ab = abilityOf(unit);
  if (ab.regenOnActivation && unit.damage > 0) {
    const healed = Math.min(unit.damage, ab.regenOnActivation);
    unit.damage -= healed;
    log(state, { type: "ability", uid: unit.uid, ability: "regenerate", amount: healed });
  }
  let bonus = 0;
  if (ab.enchant) {
    // Heal the most damaged friendly unit by up to 2, otherwise +1 Attack this activation.
    const hurt = state.units.filter((u) => u.side === unit.side && u.damage > 0).sort((a, b) => b.damage - a.damage)[0];
    if (hurt) {
      const healed = Math.min(2, hurt.damage);
      hurt.damage -= healed;
      log(state, { type: "ability", uid: unit.uid, ability: "enchant", targetUid: hurt.uid, amount: healed });
    } else bonus = 1;
  }
  if (ab.activationDamage) {
    const foes = state.units.filter((u) => u.side !== unit.side && !isTower(u));
    const victim = [...foes].sort((a, b) => statsOf(a).hp - a.damage - (statsOf(b).hp - b.damage))[0];
    if (victim) {
      log(state, { type: "ability", uid: unit.uid, ability: "spell-damage", targetUid: victim.uid, amount: ab.activationDamage });
      applyDamage(state, victim, ab.activationDamage);
      if (checkOver(state)) return;
    }
  }
  // Dendroids: an enemy unit starting its activation next to them cannot move.
  const bound = state.units.some((d) => d.side !== unit.side && abilityOf(d).bind && isAdjacent(d.pos, unit.pos));
  state.phase = { type: "activation", uid: unit.uid, moved: false, attacked: false, from: { ...unit.pos }, bound, bonus, noAttack };
  // Berserk (spell card): the unit attacks the nearest unit, friend or foe.
  if (unit.fx?.some((f) => f.kind === "berserk")) {
    unit.fx = unit.fx.filter((f) => f.kind !== "berserk");
    log(state, { type: "ability", uid: unit.uid, ability: "berserk" });
    const plan = berserkActivation(state, unit, legalMoves(state, unit.uid));
    let moved = false;
    if (plan.move) {
      log(state, { type: "move", uid: unit.uid, from: unit.pos, to: plan.move });
      unit.pos = plan.move;
      moved = true;
      fireWallAt(state, unit);
      if (checkOver(state)) return;
      if (!state.units.includes(unit)) {
        advance(state);
        return;
      }
    }
    const target = plan.target && state.units.find((x) => x.uid === plan.target);
    if (target && !noAttack && (isAdjacent(target.pos, unit.pos) || (statsOf(unit).type === "ranged" && !moved))) {
      startAttack(state, unit.uid, target.uid, false, { uid: unit.uid, moved, afterAttack: "end", bonus, bound });
    } else endActivation(state, unit.uid);
  }
}

function endActivation(state: CombatState, uid: string) {
  log(state, { type: "end-activation", uid });
  const u = state.units.find((x) => x.uid === uid);
  if (u?.fx) u.fx = u.fx.filter((f) => f.kind !== "low2");
  if (!checkOver(state)) advance(state);
}

function startAttack(state: CombatState, attackerUid: string, targetUid: string, retaliation: boolean, then: ActivationResume, extra: Partial<PendingAttack> = {}) {
  const attacker = getUnitByUid(state, attackerUid);
  const target = getUnitByUid(state, targetUid);
  const attack: PendingAttack = {
    attackerUid,
    targetUid,
    retaliation,
    penalty: hasRangedPenalty(state, attacker, target),
    attackBonus: 0,
    defenseBonus: 0,
    ...extra,
  };
  if (!state.options.reactions) {
    resolveAttack(state, attack, then);
    return;
  }
  // Neutral units have no Hero, so no one plays cards for them.
  const neutral = state.options.neutralSide;
  state.phase = {
    type: "reaction",
    attack,
    passed: { attacker: neutral === "attacker", defender: neutral === "defender" },
    then,
  };
}

/** The Attack die of an attack, with the abilities of both units (unit cards; penalty p. 38). */
function attackDie(state: CombatState, attacker: CombatUnit, target: CombatUnit, pending: PendingAttack, then: ActivationResume): { rolls: number[]; die: number } {
  const ab = abilityOf(attacker);
  const forced = abilityOf(target).forceAttackerDie;
  if (forced !== undefined) return { rolls: [forced], die: forced };
  if (ab.ignoreOwnDie || pending.ignoreDie) return { rolls: [0], die: 0 }; // Bless: the die is not rolled
  if (pending.slayerDice) {
    // Slayer: every result counts except a "−1".
    const rolls = Array.from({ length: pending.slayerDice }, () => roll(state));
    return { rolls, die: rolls.filter((r) => r > 0).reduce((a, b) => a + b, 0) };
  }
  const m = state.mirth?.[attacker.side];
  const noRerolls = !!state.flags?.noRerolls; // Spirit of Oppression
  const mirth = !noRerolls && !!m && (m.combat || (m.round === state.round && (m.uid === undefined || m.uid === then.uid)));
  const one = () => {
    let r = roll(state);
    if (noRerolls) return r;
    if (ab.reroll?.includes(r)) r = roll(state);
    else if (ab.rerollIfMoved && then.moved && r === -1 && then.uid === attacker.uid) r = roll(state);
    else if (mirth && r === -1) r = roll(state); // Mirth: each Attack die may be rerolled once
    return r;
  };
  // A unit retaliating against Dread Knights (Few) rolls 2 dice and keeps the lower one.
  const low2 =
    pending.penalty ||
    (pending.retaliation && !!abilityOf(target).retaliatorLow2) ||
    !!attacker.fx?.some((f) => f.kind === "low2" && f.round === state.round); // Shaman's Puppet
  const high2 = ab.dice === "high2";
  let rolls: number[];
  let die: number;
  if (ab.dice === "both2") {
    rolls = [one(), one()];
    die = rolls[0]! + rolls[1]!;
  } else if (low2 && !high2) {
    rolls = [one(), one()];
    die = Math.min(...rolls);
  } else if (high2 && !low2) {
    rolls = [one(), one()];
    die = Math.max(...rolls);
  } else {
    rolls = [one()];
    die = rolls[0]!;
  }
  // Fortune: the caster rerolls a bad result (their own −1, or the enemy's +1).
  if (pending.fortune && !noRerolls) {
    const bad = pending.fortune.side === attacker.side ? -1 : 1;
    for (let i = 0; i < pending.fortune.n && die === bad && rolls.length === 1; i++) {
      die = roll(state);
      rolls.push(die);
    }
  }
  return { rolls, die: (die + (ab.dieBonus ?? 0)) * (pending.dieMultiplier ?? 1) };
}

function resolveAttack(state: CombatState, pending: PendingAttack, then: ActivationResume) {
  const attacker = getUnitByUid(state, pending.attackerUid);
  const target = getUnitByUid(state, pending.targetUid);
  const ab = abilityOf(attacker);
  const tab = abilityOf(target);
  const a = statsOf(attacker);
  const d = statsOf(target);

  state.fallen = [];
  const rolled = attackDie(state, attacker, target, pending, then);
  const rolls = rolled.rolls;
  let dieResult = rolled.die;
  // Misfortune: the larger of the die result and the card bonus is negated.
  if (pending.negateDie) {
    if (pending.attackBonus > Math.max(0, dieResult)) pending.attackBonus = 0;
    else dieResult = Math.min(0, dieResult);
  }
  const guarded = target.defending || state.units.some((u) => u !== target && u.side === target.side && abilityOf(u).guardAura && isAdjacent(u.pos, target.pos));
  const defenseRoll = guarded ? roll(state) : null;
  let attackValue =
    (pending.fixedAttack ?? a.attack) +
    dieResult +
    pending.attackBonus +
    (then.uid === attacker.uid && !pending.retaliation ? then.bonus ?? 0 : 0) +
    (ab.bonusVs && target.unitId === ab.bonusVs.unitId ? ab.bonusVs.n : 0) +
    (ab.extraOnFaces?.faces.includes(dieResult) ? ab.extraOnFaces.n : 0) +
    (ab.flippedBonus && attacker.flipped ? ab.flippedBonus : 0) +
    (isAdjacent(attacker.pos, target.pos) ? 0 : (attacker.timed ?? []).filter((x) => x.cond === "non-adjacent" && x.stat === "attack").reduce((n, x) => n + x.amount, 0));
  if (pending.retaliation && tab.retaliationMinus) attackValue -= tab.retaliationMinus;
  let cardDefense = ab.ignoreDefense || pending.ignoreDefense ? 0 : d.defense;
  cardDefense -= ab.defenseCut ?? 0;
  if (ab.defenseCutOnFaces?.faces.includes(dieResult)) cardDefense -= ab.defenseCutOnFaces.n;
  const defenseValue =
    Math.max(0, cardDefense) +
    pending.defenseBonus +
    (defenseRoll === 1 ? 1 : 0) +
    defenseBonusFromAttackRoll(target, dieResult) +
    (pending.retaliation ? tab.defenseVsRetaliation ?? 0 : 0) +
    (a.type === "ranged" ? fxOf(target, "air-shield")?.n ?? 0 : 0);
  let damage = Math.max(0, attackValue - defenseValue - (wallProtects(state, attacker, target) ? 1 : 0));
  if (tab.maxDamage !== undefined) damage = Math.min(damage, tab.maxDamage);
  // Resurrection cast beforehand: the attack that would remove the unit is cancelled.
  if (fxOf(target, "death-ward") && damage > 0 && wouldDefeat(target, damage)) {
    target.fx = target.fx!.filter((f) => f.kind !== "death-ward");
    log(state, { type: "ability", uid: target.uid, ability: "resurrection" });
    damage = 0;
  }
  log(state, {
    type: "attack",
    attackerUid: attacker.uid,
    targetUid: target.uid,
    retaliation: pending.retaliation,
    rolls,
    roll: dieResult,
    defenseRoll,
    attack: attackValue,
    defense: defenseValue,
    damage,
  });
  target.paralyzed = false; // attacked units lose Paralysis even at 0 damage
  if (ab.dispel && target.buffs) {
    // Dragon Flies remove the lasting boosts on the target.
    for (const k of Object.keys(target.buffs) as (keyof typeof target.buffs)[]) if ((target.buffs[k] ?? 0) > 0) delete target.buffs[k];
    log(state, { type: "ability", uid: attacker.uid, ability: "dispel", targetUid: target.uid });
  }
  const wasAdjacent = isAdjacent(attacker.pos, target.pos);
  let survived = applyDamage(state, target, damage);
  if (checkOver(state)) return;
  // Fire Shield: an adjacent attacker takes damage this Combat Round.
  const shield = fxOf(target, "fire-shield");
  if (shield && shield.round === state.round && wasAdjacent && !pending.retaliation) {
    fireShieldDamage(state, target, attacker, shield.n);
    if (checkOver(state)) return;
  }
  const primary = !pending.retaliation && !pending.followUp;

  // Effects right after the attack, before any Retaliation.
  if (survived && ab.beforeRetaliationDamage) {
    const r = roll(state);
    if (ab.beforeRetaliationDamage.faces.includes(r)) {
      log(state, { type: "ability", uid: attacker.uid, ability: "lightning", targetUid: target.uid, amount: ab.beforeRetaliationDamage.n });
      survived = applyDamage(state, target, ab.beforeRetaliationDamage.n);
      if (checkOver(state)) return;
    }
  }
  if (survived && ab.paralyzeOnFaces?.includes(dieResult)) paralyze(state, attacker, target);
  if (survived && ab.afterRoll) {
    const r = roll(state);
    if (ab.afterRoll.faces.includes(r)) {
      if (ab.afterRoll.effect === "paralyze") paralyze(state, attacker, target);
      else if (ab.afterRoll.effect === "push") push(state, attacker, target);
      else {
        log(state, { type: "ability", uid: attacker.uid, ability: "extra-damage", targetUid: target.uid, amount: 1 });
        survived = applyDamage(state, target, 1);
        if (checkOver(state)) return;
      }
    }
  }
  if (survived && ab.petrify !== undefined) {
    const r = [roll(state), roll(state)];
    if (r.every((x) => x === ab.petrify)) {
      log(state, { type: "ability", uid: attacker.uid, ability: "petrify", targetUid: target.uid });
      survived = applyDamage(state, target, statsOf(target).hp * 2 + 10, true);
      if (checkOver(state)) return;
    }
  }
  if (survived && ab.poison) {
    target.poison = (target.poison ?? 0) + ab.poison;
    log(state, { type: "ability", uid: attacker.uid, ability: "poison", targetUid: target.uid, amount: ab.poison });
  }
  if (survived && ab.weakness) {
    (target.timed ??= []).push({ stat: "attack", amount: -ab.weakness, until: state.round + 1 });
    log(state, { type: "ability", uid: attacker.uid, ability: "weakness", targetUid: target.uid, amount: ab.weakness });
  }
  if (pending.retaliation && survived && ab.retaliationParalyze) paralyze(state, attacker, target);
  if (pending.retaliation && survived && ab.retaliationParalyzeOnFace !== undefined && roll(state) === ab.retaliationParalyzeOnFace) {
    paralyze(state, attacker, target);
  }
  if (ab.healAfterAttack && attacker.damage > 0) {
    const healed = Math.min(attacker.damage, ab.healAfterAttack);
    attacker.damage -= healed;
    log(state, { type: "ability", uid: attacker.uid, ability: "drain", amount: healed });
  }
  if (primary && ab.splashSelf) {
    const other = state.units.find((u) => u.side !== attacker.side && u !== target && !isTower(u) && isAdjacent(u.pos, attacker.pos));
    if (other) {
      log(state, { type: "ability", uid: attacker.uid, ability: "splash", targetUid: other.uid, amount: ab.splashSelf });
      applyDamage(state, other, ab.splashSelf);
      if (checkOver(state)) return;
    }
  }
  if (primary && ab.splashTarget && !wasAdjacent) {
    const other = state.units.find((u) => u.side === target.side && u !== target && !isTower(u) && isAdjacent(u.pos, target.pos));
    if (other) {
      log(state, { type: "ability", uid: attacker.uid, ability: "splash", targetUid: other.uid, amount: ab.splashTarget });
      applyDamage(state, other, ab.splashTarget);
      if (checkOver(state)) return;
    }
  }

  // Follow-up attacks granted by the attacker's card, resolved after any Retaliation.
  if (primary) {
    const follow = [...(then.follow ?? [])];
    const enemiesNextTo = (p: Pos, except: CombatUnit[]) =>
      state.units.filter((u) => u.side !== attacker.side && !except.includes(u) && !isTower(u) && isAdjacent(u.pos, p));
    if (survived && ab.attackAgain) {
      const again =
        ab.attackAgain === "always" ||
        (!wasAdjacent && (ab.attackAgain === "non-adjacent" || dieResult <= 0));
      if (again) follow.push({ attackerUid: attacker.uid, targetUid: target.uid });
    }
    if (ab.lineAttack) {
      const next = { col: target.pos.col + Math.sign(target.pos.col - attacker.pos.col), row: target.pos.row + Math.sign(target.pos.row - attacker.pos.row) };
      const behind = wasAdjacent ? state.units.find((u) => u.side !== attacker.side && samePos(u.pos, next)) : undefined;
      if (behind) follow.push({ attackerUid: attacker.uid, targetUid: behind.uid, fixedAttack: ab.lineAttack });
    }
    if (ab.chain) {
      const next = enemiesNextTo(target.pos, [target])[0];
      if (next) follow.push({ attackerUid: attacker.uid, targetUid: next.uid, fixedAttack: ab.chain });
    }
    if (ab.multi === "two-adjacent-enemies") {
      const next = enemiesNextTo(attacker.pos, [target])[0];
      if (next) follow.push({ attackerUid: attacker.uid, targetUid: next.uid });
    } else if (ab.multi) {
      const all = state.units.filter(
        (u) => u !== attacker && u !== target && !isTower(u) && isAdjacent(u.pos, attacker.pos) && (ab.multi === "all-adjacent" || u.side !== attacker.side),
      );
      for (const u of all) follow.push({ attackerUid: attacker.uid, targetUid: u.uid });
    }
    if (!survived && ab.afterKillAttack) {
      const next = enemiesNextTo(attacker.pos, [target])[0];
      if (next) follow.push({ attackerUid: attacker.uid, targetUid: next.uid });
    }
    then = { ...then, follow };
  }

  const canRetaliate =
    !pending.retaliation &&
    state.units.includes(attacker) &&
    survived &&
    !ab.noRetaliation &&
    isAdjacent(attacker.pos, target.pos) &&
    (!target.retaliated || hasUnlimitedRetaliation(target));
  if (canRetaliate) {
    if (!hasUnlimitedRetaliation(target)) target.retaliated = true;
    startAttack(state, target.uid, attacker.uid, true, then);
    return;
  }
  continueActivation(state, then);
}

/** After an attack and its Retaliation: follow-up attacks, Harpies flying back, then the rest of the activation. */
function continueActivation(state: CombatState, then: ActivationResume) {
  const follow = [...(then.follow ?? [])];
  while (follow.length > 0) {
    const f = follow.shift()!;
    const a = state.units.find((u) => u.uid === f.attackerUid);
    const t = state.units.find((u) => u.uid === f.targetUid);
    if (!a || !t) continue;
    log(state, { type: "ability", uid: a.uid, ability: "follow-up", targetUid: t.uid });
    startAttack(state, a.uid, t.uid, false, { ...then, follow }, { followUp: true, fixedAttack: f.fixedAttack });
    return;
  }
  const active = state.units.find((u) => u.uid === then.uid);
  if (active && then.returnTo && !isBlocked(state, then.returnTo, active.side)) {
    log(state, { type: "move", uid: active.uid, from: active.pos, to: then.returnTo });
    active.pos = { ...then.returnTo };
  }
  if (!active || then.afterAttack === "end") {
    endActivation(state, then.uid);
  } else {
    state.phase = { type: "activation", uid: then.uid, moved: then.moved, attacked: true, bound: then.bound, bonus: then.bonus };
  }
}

/** Paralysis from a unit ability (p. 42), unless the target ignores it. */
function paralyze(state: CombatState, source: CombatUnit, target: CombatUnit) {
  if (abilityOf(target).ignoreParalysis || !state.units.includes(target) || target.fx?.some((f) => f.kind === "no-paralysis")) return;
  target.paralyzed = true;
  log(state, { type: "ability", uid: source.uid, ability: "paralyze", targetUid: target.uid });
}

/** Ghost Dragons: the target moves away 1 space, if it can. */
function push(state: CombatState, source: CombatUnit, target: CombatUnit) {
  const away = neighbors(target.pos)
    .filter((p) => !isBlocked(state, p, target.side))
    .sort((p, q) => distance(q, source.pos) - distance(p, source.pos))[0];
  if (!away || distance(away, source.pos) <= distance(target.pos, source.pos)) return;
  log(state, { type: "move", uid: target.uid, from: target.pos, to: away });
  target.pos = away;
  log(state, { type: "ability", uid: source.uid, ability: "push", targetUid: target.uid });
}

/**
 * Applies damage with Pack → Few flipping (p. 37). Returns true if the unit is still on the board.
 * `lethal` skips "once per Combat, set it to 1 instead" (Gorgons turn the unit to stone).
 */
function applyDamage(state: CombatState, unit: CombatUnit, amount: number, lethal = false): boolean {
  if (amount <= 0) {
    log(state, { type: "damage", uid: unit.uid, amount: 0, flipped: false, defeated: false });
    return true;
  }
  unit.paralyzed = false;
  const before = structuredClone(unit);
  if (unit.summoned === "clone") {
    // A Clone has only 1 Health Point.
    log(state, { type: "damage", uid: unit.uid, amount, flipped: false, defeated: true });
    state.units = state.units.filter((u) => u.uid !== unit.uid);
    return false;
  }
  let total = unit.damage + amount;
  let flipped = false;
  let hp = statsOf(unit).hp;
  if (total >= hp && unit.variant === "pack" && !lethal) {
    total -= hp;
    unit.variant = "few";
    unit.flipped = true;
    flipped = true;
    hp = statsOf(unit).hp;
  }
  let defeated = total >= hp;
  if (defeated && !lethal && abilityOf(unit).surviveOnce && !unit.used?.includes("survive")) {
    // Phoenixes, Crypt Skeletons: once per Combat, back to 1 HP.
    (unit.used ??= []).push("survive");
    total = hp - 1;
    defeated = false;
    log(state, { type: "ability", uid: unit.uid, ability: "survive" });
  }
  log(state, { type: "damage", uid: unit.uid, amount, flipped, defeated });
  if (defeated) {
    state.units = state.units.filter((u) => u.uid !== unit.uid);
    (state.fallen ??= []).push(before);
    return false;
  }
  unit.damage = total;
  return true;
}

function fxOf<K extends UnitFx["kind"]>(u: CombatUnit, kind: K): Extract<UnitFx, { kind: K }> | undefined {
  return u.fx?.find((f) => f.kind === kind) as Extract<UnitFx, { kind: K }> | undefined;
}

function wouldDefeat(u: CombatUnit, damage: number): boolean {
  let left = statsOf(u).hp - u.damage;
  if (u.variant === "pack") left += statsOf({ ...u, variant: "few" }).hp;
  return damage >= left && !(abilityOf(u).surviveOnce && !u.used?.includes("survive"));
}

/** Fire Shield damage is Spell damage: Fire immunities apply. */
function fireShieldDamage(state: CombatState, owner: CombatUnit, attacker: CombatUnit, n: number) {
  spellDamage(state, owner.side, attacker, n, "fire_shield", "fire");
}

function checkOver(state: CombatState): boolean {
  if (state.phase.type === "over") return true;
  // The attacker does not need to destroy the Arrow Tower to win (p. 46).
  const alive = (s: Side) => state.units.some((u) => u.side === s && !isTower(u));
  if (alive("attacker") && alive("defender")) return false;
  const winner: Side | null = alive("attacker") ? "attacker" : alive("defender") ? "defender" : null;
  state.phase = { type: "over", winner, reason: "eliminated" };
  log(state, { type: "over", winner });
  return true;
}
