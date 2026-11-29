/**
 * Spells cast on the Combat board (rule book p. 26–27; spell cards), and the units' spell
 * immunities and resistances (unit cards).
 *
 * The adventure layer checks the cards, the Power paid and the Spell limit; this module checks the
 * targets and resolves the effect on the board. A cast is described by `SpellCast`: the spell id,
 * the empower option (`tier`), the chosen units (`targets`) and spaces (`spaces`).
 */
import { getSpell, getVariant, TIERS } from "@heroes/data";
import { distance, inBounds, isAdjacent, isBlocked, samePos, unitAt } from "./board.ts";
import { getUnitByUid, IllegalAction, internals, isTower, statsOf } from "./engine.ts";
import { WALL_ROW, type BuffStat, type CombatState, type CombatUnit, type PendingAttack, type Pos, type Side, type SpellCast, type UnitFx } from "./types.ts";

// ---------------------------------------------------------------------------
// Immunities and resistances (unit cards)

interface SpellGuard {
  /** Ignores every Spell effect and Spell damage (Oceanids, Azure Dragons, Black Dragons (Pack)…). */
  all?: boolean;
  /** Ignores every Spell effect other than damage (Fangarm). */
  allButDamage?: boolean;
  /** Immune to Magic Arrow (all Elementals). */
  arrow?: boolean;
  /** Immune to the Spells of these Schools (Elementals, Phoenixes). */
  schools?: School[];
  /** Ignores damage only, from Magic Arrows and from these Schools (Efreet). */
  arrowDamage?: boolean;
  schoolDamage?: School[];
  /** Reduces Spell damage (Golems, Black Dragons (Few), Unicorns). */
  reduce?: number;
  /** Unicorns (Pack): adjacent friendly units also reduce Spell damage by 1. */
  reduceAura?: number;
  /** Dwarves: roll an Attack die when targeted; on "+1" the card has no effect. */
  save?: boolean;
  /** Gargoyles ignore Ongoing Spell effects. */
  ignoreOngoing?: boolean;
  /** Pegasi (Pack): the Power of enemy Spells is reduced by 1. */
  enemyPowerMinus?: number;
  /** Familiars, Pegasi (Neutral): an enemy casting a Spell discards 1 more card. */
  enemyDiscards?: number;
  /** Energy/Ice/Magma/Storm Elementals (Pack): +1 Power to the first Spell of a School during their activation. */
  powerDuringActivation?: School | "any";
}
type School = "air" | "earth" | "fire" | "water";

const elemental = (school: School | null): SpellGuard => ({ arrow: true, schools: school ? [school] : [] });
const GUARDS: Record<string, SpellGuard> = {
  air_elementals: elemental("air"),
  earth_elementals: elemental("earth"),
  fire_elementals: elemental("fire"),
  water_elementals: elemental("water"),
  "water_elementals/derelict-ship": elemental(null),
  "energy_elementals/neutral": elemental("fire"),
  "energy_elementals/pack": { powerDuringActivation: "fire" },
  "ice_elementals/neutral": elemental("water"),
  "ice_elementals/pack": { powerDuringActivation: "water" },
  "magma_elementals/neutral": elemental("earth"),
  "magma_elementals/pack": { powerDuringActivation: "earth" },
  "storm_elementals/neutral": elemental("air"),
  "storm_elementals/pack": { powerDuringActivation: "air" },
  "magic_elementals/neutral": elemental(null),
  "magic_elementals/pack": { all: true },
  "magi/pack": { powerDuringActivation: "any" },
  phoenixes: { schools: ["fire"] },
  "efreet/few": { arrowDamage: true },
  efreet: { arrowDamage: true, schoolDamage: ["fire"] },
  "azure_dragons/neutral": { all: true },
  "black_dragons/pack": { all: true },
  "black_dragons/few": { reduce: 2 },
  oceanids: { all: true },
  "fangarm/neutral": { allButDamage: true },
  diamond_golems: { reduce: 3 },
  gold_golems: { reduce: 2 },
  "iron_golems/few": { reduce: 1 },
  iron_golems: { reduce: 2 },
  "steel_golems/neutral": { reduce: 2 },
  "unicorns/few": { reduce: 1 },
  "unicorns/pack": { reduce: 1, reduceAura: 1 },
  dwarves: { save: true },
  gargoyles: { ignoreOngoing: true },
  "pegasi/pack": { enemyPowerMinus: 1 },
  "pegasi/neutral": { enemyDiscards: 1 },
  "familiars/pack": { enemyDiscards: 1 },
  "familiars/neutral": { enemyDiscards: 1 },
};

export function spellGuardOf(u: Pick<CombatUnit, "unitId" | "variant"> & Pick<Partial<CombatUnit>, "fx">): SpellGuard {
  if (u.fx?.some((f) => f.kind === "disrupted" || f.kind === "no-spell-guard")) return {}; // Disrupting Ray, Orb of Vulnerability
  return GUARDS[`${u.unitId}/${u.variant}`] ?? GUARDS[u.unitId] ?? {};
}

/** Units whose spell immunities and resistances the engine applies. */
export const AUTOMATED_SPELL_GUARDS = Object.keys(GUARDS);

/**
 * Power changes the units on the board give a Spell (unit cards): Pegasi lower enemy Spells,
 * Elementals (Pack) and Magi (Pack) raise the first Spell of their School during their activation.
 */
export function spellPowerModifier(state: CombatState, side: Side, school: School | null, firstThisActivation: boolean): number {
  let n = 0;
  for (const u of state.units) {
    const g = spellGuardOf(u);
    if (u.side !== side && g.enemyPowerMinus) n -= g.enemyPowerMinus;
  }
  const ph = state.phase;
  const active = ph.type === "activation" ? state.units.find((u) => u.uid === ph.uid) : null;
  if (active && active.side === side && firstThisActivation) {
    const g = spellGuardOf(active);
    if (g.powerDuringActivation && (g.powerDuringActivation === "any" || g.powerDuringActivation === school)) n += 1;
  }
  return n;
}

/** Cards the caster discards for the enemy units' abilities (Familiars, Pegasi (Neutral)). */
export function spellDiscards(state: CombatState, side: Side): number {
  return state.units.filter((u) => u.side !== side).reduce((n, u) => n + (spellGuardOf(u).enemyDiscards ?? 0), 0);
}

// ---------------------------------------------------------------------------
// What each Spell needs (for the screens) and the Spells the engine resolves

export interface SpellTargeting {
  /** Units to pick, and whose they are. */
  units: number;
  side: "ally" | "enemy" | "any";
  /** Spaces to pick on the board. */
  spaces: number;
  /** Prayer: which Statistic. */
  stat?: BuffStat[];
  /** Cast while an attack is about to be rolled (p. 43). */
  onAttack?: boolean;
  /** Played right after an enemy Spell (Protection, Magic Mirror). */
  answer?: boolean;
}

const T = (units: number, side: SpellTargeting["side"] = "any", spaces = 0, extra: Partial<SpellTargeting> = {}): SpellTargeting => ({ units, side, spaces, ...extra });

export const SPELL_TARGETING: Record<string, SpellTargeting> = {
  air_shield: T(1, "ally"),
  anti_magic: T(1, "ally"),
  berserk: T(1, "enemy"),
  bless: T(1, "ally", 0, { onAttack: true }),
  blind: T(1, "enemy"),
  bloodlust: T(1, "ally", 0, { onAttack: true }),
  chain_lightning: T(1, "enemy"),
  clone: T(1, "ally", 1),
  counterstrike: T(1, "ally"),
  cure: T(1, "ally"),
  curse: T(1, "enemy", 0, { onAttack: true }),
  dispel: T(1, "any"),
  disrupting_ray: T(1, "enemy"),
  earthquake: T(0, "any", 2),
  fire_shield: T(1, "ally"),
  fire_wall: T(0, "any", 1),
  fireball: T(0, "any", 2),
  force_field: T(0, "any", 1),
  forgetfulness: T(1, "enemy"),
  fortune: T(0, "any", 0, { onAttack: true }),
  frenzy: T(1, "enemy", 0, { onAttack: true }),
  frost_ring: T(2, "enemy", 1),
  haste: T(1, "ally"),
  implosion: T(1, "enemy"),
  inferno: T(0, "any", 1),
  lightning_bolt: T(1, "enemy"),
  magic_arrow: T(1, "enemy"),
  magic_mirror: T(1, "any", 0, { answer: true }),
  mirth: T(0),
  misfortune: T(1, "enemy", 0, { onAttack: true }),
  prayer: T(1, "ally", 0, { stat: ["attack", "defense", "initiative"] }),
  precision: T(1, "ally", 0, { onAttack: true }),
  protection_from_air: T(0, "any", 0, { answer: true }),
  protection_from_earth: T(0, "any", 0, { answer: true }),
  protection_from_fire: T(0, "any", 0, { answer: true }),
  protection_from_water: T(0, "any", 0, { answer: true }),
  remove_obstacle: T(0, "any", 3),
  resurrection: T(1, "ally"),
  sacrifice: T(2, "ally"),
  shield: T(1, "ally", 0, { onAttack: true }),
  slayer: T(0, "any", 0, { onAttack: true }),
  slow: T(1, "enemy"),
  sorrow: T(1, "enemy"),
  stone_skin: T(1, "ally", 0, { onAttack: true }),
  summon_air_elemental: T(0, "any", 1),
  summon_earth_elemental: T(0, "any", 1),
  summon_fire_elemental: T(0, "any", 1),
  summon_water_elemental: T(0, "any", 1),
  teleport: T(1, "ally", 1),
  weakness: T(1, "enemy", 0, { onAttack: true }),
};

/** Spells cast outside Combat that the adventure layer resolves (see adventure/cardplay.ts). */
export const MAP_SPELLS = ["dimension_door", "fly", "town_portal", "view_air", "view_earth", "water_walk"];

/**
 * Spells the engine resolves by itself. Land Mine and Quicksand use the Stronghold tokens, and
 * Visions reorders a Neutral Unit deck by hand: those stay with the players.
 */
export const AUTOMATED_SPELLS = [...Object.keys(SPELL_TARGETING), ...MAP_SPELLS];

// ---------------------------------------------------------------------------
// Resolution

const tierIndex = (u: CombatUnit) => {
  const t = getVariant(u.unitId, u.variant).tier;
  return t ? TIERS.indexOf(t) : 0;
};
const remainingHp = (u: CombatUnit) => {
  const hp = statsOf(u).hp - u.damage;
  return u.variant === "pack" ? hp + statsOf({ ...u, variant: "few" }).hp : hp;
};

/** Casts a Spell on the draft state (called by applyCombatAction). */
export function resolveSpell(state: CombatState, side: Side, cast: SpellCast, source: string) {
  const { lastSpell: _drop, ...rest } = state;
  const before = structuredClone(rest) as CombatState;
  const ctx = new Cast(state, side, cast);
  internals.log(state, { type: "spell", side, spell: cast.spell, tier: cast.tier, targets: cast.targets ?? [] });
  const run = RESOLVE[cast.spell];
  if (!run) throw new IllegalAction(`${source} is resolved by the players`);
  run(ctx);
  state.lastSpell = { side, cast, before, logLength: state.log.length };
  internals.settle(state);
}

/** Protection from … Magic and Magic Mirror answer the enemy Spell that just resolved. */
export function undoSpell(state: CombatState, side: Side, by: string, recast?: { targets?: string[]; spaces?: Pos[] }): CombatState {
  const last = state.lastSpell;
  if (!last || last.side === side || last.logLength !== state.log.length) throw new IllegalAction("play this right after an enemy Spell");
  const spell = getSpell(last.cast.spell);
  if (by.startsWith("protection_from_")) {
    if (spell.school !== by.slice("protection_from_".length) && last.cast.school !== by.slice("protection_from_".length)) {
      throw new IllegalAction("this Protection is for another School of Magic");
    }
  }
  const restored = structuredClone(last.before);
  restored.log.push({ type: "spell-undone", side: last.side, spell: last.cast.spell, by });
  if (!recast) return restored;
  resolveSpell(restored, last.side, { ...last.cast, ...recast }, last.cast.spell);
  return restored;
}

class Cast {
  private resisted = new Map<string, string | null>();
  private saves = new Map<string, boolean>();
  constructor(
    readonly state: CombatState,
    readonly side: Side,
    readonly cast: SpellCast,
  ) {}

  get tier() {
    return this.cast.tier;
  }
  get ongoing() {
    return getSpell(this.cast.spell).text.startsWith(":ongoing:");
  }

  /** The i-th chosen unit, checked against the card's restrictions. */
  unit(i: number, opts: { side?: "ally" | "enemy"; maxTier?: number; exactTier?: number; types?: string[] } = {}): CombatUnit {
    const uid = this.cast.targets?.[i];
    if (!uid) throw new IllegalAction("choose a unit on the board");
    const u = getUnitByUid(this.state, uid);
    if (isTower(u)) throw new IllegalAction("Spells do not target the Arrow Tower");
    if (opts.side === "ally" && u.side !== this.side) throw new IllegalAction("choose one of your units");
    if (opts.side === "enemy" && u.side === this.side) throw new IllegalAction("choose an enemy unit");
    if (opts.maxTier !== undefined && tierIndex(u) > opts.maxTier) throw new IllegalAction("this unit's tier is too high for this effect");
    if (opts.exactTier !== undefined && tierIndex(u) !== opts.exactTier) throw new IllegalAction("this effect targets another tier");
    if (opts.types && !opts.types.includes(statsOf(u).type)) throw new IllegalAction("this unit's type cannot be chosen");
    if (u.fx?.some((f) => f.kind === "anti-magic") && u.side !== this.side) throw new IllegalAction("Anti-Magic: this unit cannot be targeted by Spells");
    return u;
  }

  space(i: number, empty = false): Pos {
    const p = this.cast.spaces?.[i];
    if (!p || !inBounds(p)) throw new IllegalAction("choose a space on the board");
    if (empty && isBlocked(this.state, p)) throw new IllegalAction("choose an empty space");
    return { col: p.col, row: p.row };
  }

  /** The attack about to be rolled (Instant Spells played in the reaction window, p. 43). */
  pending(): PendingAttack {
    const ph = this.state.phase;
    if (ph.type !== "reaction") throw new IllegalAction("play this Spell when an attack is about to be rolled (p. 43)");
    return ph.attack;
  }

  /** Whether the Spell takes effect on the unit, logging why not. */
  affects(u: CombatUnit, damage = false): boolean {
    const key = `${u.uid}:${damage}`;
    if (!this.resisted.has(key)) this.resisted.set(key, this.resistance(u, damage));
    const why = this.resisted.get(key)!;
    if (why) internals.log(this.state, { type: "spell-resisted", uid: u.uid, spell: this.cast.spell, reason: why });
    return !why;
  }

  private resistance(u: CombatUnit, damage: boolean): string | null {
    const g = spellGuardOf(u);
    const arrow = this.cast.spell === "magic_arrow";
    if (g.all) return "immune";
    if (g.allButDamage && !damage) return "immune";
    if (arrow && g.arrow) return "immune";
    if (this.cast.school && g.schools?.includes(this.cast.school)) return "immune";
    if (damage && ((arrow && g.arrowDamage) || (this.cast.school && g.schoolDamage?.includes(this.cast.school)))) return "immune";
    if (this.ongoing && g.ignoreOngoing) return "ongoing";
    if (this.cast.school && u.fx?.some((f) => f.kind === "ward-school" && f.school === this.cast.school)) return "immune";
    if (g.save && (this.cast.targets ?? []).includes(u.uid)) {
      // Dwarves roll once per Spell that targets them.
      if (!this.saves.has(u.uid)) this.saves.set(u.uid, internals.roll(this.state) === 1);
      if (this.saves.get(u.uid)) return "save";
    }
    return null;
  }

  /** Spell damage, ignoring Defense (p. 37), after resistances. Returns true if the unit is still on the board. */
  damage(u: CombatUnit, n: number): boolean {
    if (!this.state.units.includes(u)) return false;
    if (!this.affects(u, true)) return true;
    const g = spellGuardOf(u);
    const aura = this.state.units.some((o) => o !== u && o.side === u.side && isAdjacent(o.pos, u.pos) && spellGuardOf(o).reduceAura);
    const amount = this.state.flags?.noSpellDamage ? 0 : Math.max(0, n - (g.reduce ?? 0) - (aura ? 1 : 0)); // Orb of Inhibition
    internals.log(this.state, { type: "effect", side: this.side, effect: { kind: "damage", uid: u.uid, amount }, source: this.cast.spell });
    return internals.applyDamage(this.state, u, amount);
  }

  fx(u: CombatUnit, f: UnitFx) {
    if (!this.affects(u)) return;
    u.fx = [...(u.fx ?? []).filter((x) => x.kind !== f.kind), f];
  }

  buff(u: CombatUnit, stat: BuffStat, n: number) {
    if (!this.affects(u)) return;
    u.buffs = { ...u.buffs, [stat]: (u.buffs?.[stat] ?? 0) + n };
    internals.log(this.state, { type: "effect", side: this.side, effect: { kind: "buff", uid: u.uid, stat, amount: n }, source: this.cast.spell });
  }

  /** "Instant" Statistic changes outside an attack last until the end of the Combat Round. */
  roundToken(u: CombatUnit, stat: BuffStat, n: number) {
    if (!this.affects(u)) return;
    (u.timed ??= []).push({ stat, amount: n, until: this.state.round });
    internals.log(this.state, { type: "effect", side: this.side, effect: { kind: "buff", uid: u.uid, stat, amount: n }, source: this.cast.spell });
  }
}

const pick = <T>(tier: number, values: T[]) => values[Math.min(tier, values.length - 1)]!;
const damageSpell = (values: number[]) => (c: Cast) => void c.damage(c.unit(0), pick(c.tier, values));

/** Attack of the pending attack, checked as "the selected unit". */
function onAttacker(c: Cast, types?: string[]): { p: PendingAttack; u: CombatUnit } {
  const p = c.pending();
  const u = c.unit(0, { types });
  if (u.uid !== p.attackerUid) throw new IllegalAction("choose the attacking unit");
  return { p, u };
}
function onDefender(c: Cast): { p: PendingAttack; u: CombatUnit } {
  const p = c.pending();
  const u = c.unit(0);
  if (u.uid !== p.targetUid) throw new IllegalAction("choose the attacked unit");
  return { p, u };
}

const summon = (unitId: string) => (c: Cast) => {
  if (c.tier === 0) return; // no effect
  const at = c.space(0, true);
  const n = c.state.units.filter((u) => u.side === c.side && u.summoned).length + 1;
  const unit: CombatUnit = {
    uid: `${c.side[0]}s${n}-${unitId}`,
    unitId,
    variant: c.tier >= 2 ? "pack" : "few",
    side: c.side,
    pos: at,
    damage: 0,
    activated: true, // it acts from the next Combat Round
    retaliated: false,
    defending: false,
    paralyzed: false,
    summoned: "elemental",
  };
  c.state.units.push(unit);
  internals.log(c.state, { type: "ability", uid: unit.uid, ability: "summoned" });
};

function removeWalls(c: Cast, cols: number[]) {
  for (const col of cols) {
    const w = c.state.walls?.find((x) => x.col === col && !x.destroyed);
    if (!w) throw new IllegalAction("choose a standing Wall or Gate");
    w.destroyed = true;
    internals.log(c.state, { type: "wall-destroyed", uid: c.cast.spell, col: w.col, kind: w.kind });
  }
  internals.towerFalls(c.state);
}

const RESOLVE: Record<string, (c: Cast) => void> = {
  magic_arrow: damageSpell([1, 2, 3]),
  lightning_bolt: damageSpell([2, 3, 4]),
  implosion: damageSpell([2, 4, 6]),
  chain_lightning: (c) => {
    const first = c.unit(0);
    const others = c.state.units
      .filter((u) => u !== first && !isTower(u))
      .sort((a, b) => distance(a.pos, first.pos) - distance(b.pos, first.pos))
      .slice(0, 2);
    const amounts = pick(c.tier, [
      [1, 1, 1],
      [2, 1, 1],
      [3, 2, 1],
    ]);
    [first, ...others].forEach((u, i) => c.damage(u, amounts[i]!));
  },
  fireball: (c) => {
    const a = c.space(0);
    const b = c.space(1);
    if (!isAdjacent(a, b)) throw new IllegalAction("choose 2 adjacent spaces");
    const n = pick(c.tier, [1, 2, 3]);
    for (const u of c.state.units.filter((x) => samePos(x.pos, a) || samePos(x.pos, b))) c.damage(u, n);
  },
  frost_ring: (c) => {
    const at = c.space(0);
    const n = pick(c.tier, [1, 2, 3]);
    const near = c.state.units.filter((u) => isAdjacent(u.pos, at) && !isTower(u));
    const chosen = (c.cast.targets ?? []).map((uid) => near.find((u) => u.uid === uid));
    if (chosen.some((u) => !u)) throw new IllegalAction("choose units adjacent to the space");
    const victims = chosen.length > 0 ? (chosen as CombatUnit[]) : near.sort((a, b) => Number(a.side === c.side) - Number(b.side === c.side));
    for (const u of victims.slice(0, 2)) c.damage(u, n);
  },
  inferno: (c) => {
    const at = c.space(0);
    const rolls = Array.from({ length: pick(c.tier, [1, 2, 4]) }, () => internals.roll(c.state));
    const n = rolls.filter((r) => r === 1).length;
    internals.log(c.state, { type: "ability", uid: c.cast.spell, ability: "inferno", amount: n });
    if (n === 0) return;
    for (const u of c.state.units.filter((x) => !isTower(x) && (samePos(x.pos, at) || isAdjacent(x.pos, at)))) c.damage(u, n);
  },
  earthquake: (c) => {
    if (!c.state.walls) throw new IllegalAction("Earthquake is cast during a Town siege");
    if (c.tier < 2) {
      const cols = (c.cast.spaces ?? []).slice(0, c.tier + 1).map((p) => p.col);
      if (cols.length !== c.tier + 1) throw new IllegalAction(`choose ${c.tier + 1} Wall or Gate`);
      removeWalls(c, cols);
      return;
    }
    const standing = c.state.walls.filter((w) => !w.destroyed);
    for (const u of [...c.state.units]) {
      if (!isTower(u) && standing.some((w) => isAdjacent(u.pos, { col: w.col, row: WALL_ROW }))) c.damage(u, 1);
    }
    removeWalls(c, standing.map((w) => w.col));
  },

  bless: (c) => {
    const { p } = onAttacker(c, ["ground", "flying"]);
    p.ignoreDie = true;
    p.attackBonus += c.tier;
  },
  bloodlust: (c) => {
    const { p } = onAttacker(c, ["ground", "flying"]);
    p.attackBonus += c.tier + 1;
  },
  weakness: (c) => {
    const p = c.pending();
    const u = c.unit(0);
    if (u.uid !== p.attackerUid) throw new IllegalAction("choose the attacking unit");
    if (c.affects(u)) p.attackBonus -= c.tier + 1;
  },
  precision: (c) => {
    const { p, u } = onAttacker(c, ["ranged"]);
    const target = getUnitByUid(c.state, p.targetUid);
    if (isAdjacent(u.pos, target.pos)) throw new IllegalAction("Precision is for attacks on non-adjacent units");
    p.penalty = false;
    p.attackBonus += c.tier + 1;
  },
  stone_skin: (c) => {
    const { p } = onDefender(c);
    p.defenseBonus += c.tier + 1;
  },
  shield: (c) => {
    const { p } = onDefender(c);
    const attacker = getUnitByUid(c.state, p.attackerUid);
    if (statsOf(attacker).type === "ranged") throw new IllegalAction("Shield works against ground or flying units");
    p.defenseBonus += c.tier + 1;
  },
  curse: (c) => {
    const p = c.pending();
    const u = c.unit(0);
    if (u.uid !== p.targetUid) throw new IllegalAction("choose the attacked unit");
    if (c.affects(u)) p.defenseBonus -= c.tier + 1;
  },
  frenzy: (c) => {
    const p = c.pending();
    const target = getUnitByUid(c.state, p.targetUid);
    if (getUnitByUid(c.state, p.attackerUid).side !== c.side) throw new IllegalAction("play Frenzy on your own attack");
    if (tierIndex(target) > c.tier) throw new IllegalAction("this unit's tier is too high for this effect");
    p.ignoreDefense = true;
  },
  misfortune: (c) => {
    const p = c.pending();
    const u = c.unit(0, { side: "enemy", maxTier: c.tier });
    if (u.uid !== p.attackerUid) throw new IllegalAction("play Misfortune when that enemy unit is attacking");
    if (c.affects(u)) p.negateDie = true;
  },
  slayer: (c) => {
    const p = c.pending();
    if (getUnitByUid(c.state, p.attackerUid).side !== c.side) throw new IllegalAction("play Slayer on your own attack");
    if (tierIndex(getUnitByUid(c.state, p.targetUid)) < 2) throw new IllegalAction("Slayer is for attacks on Gold units");
    p.slayerDice = pick(c.tier, [2, 4, 6]);
  },
  fortune: (c) => {
    const p = c.pending();
    p.fortune = { side: c.side, n: c.tier + 1 };
  },
  prayer: (c) => {
    const stat = c.cast.stat ?? "attack";
    const n = c.tier + 1;
    if (stat === "initiative") {
      c.roundToken(c.unit(0), "initiative", n);
      return;
    }
    if (stat === "attack") onAttacker(c).p.attackBonus += n;
    else onDefender(c).p.defenseBonus += n;
  },

  haste: (c) => c.buff(c.unit(0), "initiative", c.tier + 1),
  slow: (c) => c.buff(c.unit(0), "initiative", -(c.tier + 1)),
  blind: (c) => {
    const u = c.unit(0, { side: "enemy", maxTier: c.tier });
    if (c.affects(u)) internals.paralyze(c.state, u, u);
  },
  sorrow: (c) => c.fx(c.unit(0, { maxTier: c.tier }), { kind: "sorrow" }),
  berserk: (c) => c.fx(c.unit(0, { exactTier: c.tier }), { kind: "berserk" }),
  forgetfulness: (c) => c.fx(c.unit(0, { maxTier: c.tier, types: ["ranged"] }), { kind: "forget" }),
  disrupting_ray: (c) => c.fx(c.unit(0, { maxTier: c.tier }), { kind: "disrupted" }),
  anti_magic: (c) => c.fx(c.unit(0, { maxTier: [0, 1, 2][c.tier] }), { kind: "anti-magic" }),
  air_shield: (c) => c.fx(c.unit(0), { kind: "air-shield", n: c.tier + 1 }),
  fire_shield: (c) => c.fx(c.unit(0), { kind: "fire-shield", n: c.tier + 1, round: c.state.round }),
  resurrection: (c) => {
    const uid = c.cast.targets?.[0];
    const fallen = c.state.fallen?.find((u) => u.uid === uid && u.side === c.side);
    if (fallen) {
      // Cast right after the enemy attack: the attack is cancelled and the unit comes back as it was.
      if (tierIndex(fallen) > c.tier) throw new IllegalAction("this unit's tier is too high for this effect");
      if (unitAt(c.state, fallen.pos)) throw new IllegalAction("its space is taken");
      c.state.units.push(structuredClone(fallen));
      c.state.fallen = c.state.fallen!.filter((u) => u !== fallen);
      internals.log(c.state, { type: "ability", uid: fallen.uid, ability: "resurrection" });
      return;
    }
    c.fx(c.unit(0, { side: "ally", maxTier: c.tier }), { kind: "death-ward" });
  },
  counterstrike: (c) => {
    const u = c.unit(0, { side: "ally", maxTier: c.tier });
    if (c.affects(u)) u.retaliated = false;
  },
  cure: (c) => {
    const u = c.unit(0);
    if (!c.affects(u)) return;
    u.paralyzed = false;
    u.poison = 0;
    u.fx = u.fx?.filter((f) => !["berserk", "forget", "sorrow", "disrupted"].includes(f.kind));
    u.timed = u.timed?.filter((t) => t.amount > 0);
    for (const k of Object.keys(u.buffs ?? {}) as BuffStat[]) if ((u.buffs![k] ?? 0) < 0) delete u.buffs![k];
    const healed = Math.min(u.damage, c.tier + 1);
    u.damage -= healed;
    internals.log(c.state, { type: "effect", side: c.side, effect: { kind: "heal", uid: u.uid, amount: healed }, source: c.cast.spell });
  },
  dispel: (c) => {
    // A unit and its space, or an empty space.
    let at: Pos;
    if (c.cast.targets?.[0]) {
      const u = c.unit(0, { maxTier: c.tier });
      at = u.pos;
      if (c.affects(u)) {
        delete u.buffs;
        delete u.timed;
        delete u.fx;
      }
    } else at = c.space(0);
    c.state.hazards = c.state.hazards?.filter((h) => !samePos(h.pos, at));
  },
  teleport: (c) => {
    const u = c.unit(0, { side: "ally", maxTier: c.tier });
    const to = c.space(0, true);
    internals.log(c.state, { type: "move", uid: u.uid, from: u.pos, to });
    u.pos = to;
  },
  sacrifice: (c) => {
    const from = c.unit(0, { side: "ally", maxTier: c.tier });
    const to = c.unit(1, { side: "ally" });
    if (from === to) throw new IllegalAction("choose two different units");
    const moved = Math.min(from.damage, remainingHp(to));
    from.damage -= moved;
    internals.log(c.state, { type: "effect", side: c.side, effect: { kind: "heal", uid: from.uid, amount: moved }, source: c.cast.spell });
    internals.applyDamage(c.state, to, moved);
  },
  clone: (c) => {
    const u = c.unit(0, { side: "ally", maxTier: c.tier });
    const at = c.space(0, true);
    if (!isAdjacent(at, u.pos)) throw new IllegalAction("place the Clone next to the unit");
    const n = c.state.units.filter((x) => x.summoned).length + 1;
    const clone: CombatUnit = {
      ...structuredClone(u),
      uid: `${c.side[0]}c${n}-${u.unitId}`,
      pos: at,
      activated: true,
      retaliated: false,
      defending: false,
      summoned: "clone",
    };
    clone.damage = statsOf(clone).hp - 1; // only 1 Health Point
    if (clone.variant === "pack") clone.variant = "few";
    clone.damage = statsOf(clone).hp - 1;
    c.state.units.push(clone);
    internals.log(c.state, { type: "ability", uid: clone.uid, ability: "summoned" });
  },
  summon_air_elemental: summon("air_elementals"),
  summon_earth_elemental: summon("earth_elementals"),
  summon_fire_elemental: summon("fire_elementals"),
  summon_water_elemental: summon("water_elementals"),
  fire_wall: (c) => {
    const at = c.space(0, true);
    (c.state.hazards ??= []).push({ kind: "fire-wall", pos: at, side: c.side, n: pick(c.tier, [1, 2, 3]) });
  },
  force_field: (c) => {
    const at = c.space(0, true);
    (c.state.hazards ??= []).push({ kind: "force-field", pos: at, side: c.side, until: pick(c.tier, [c.state.round, c.state.round + 1, 999]) });
  },
  remove_obstacle: (c) => {
    const spaces = (c.cast.spaces ?? []).slice(0, c.tier + 1);
    if (spaces.length === 0) throw new IllegalAction("choose the obstacles to remove");
    for (const p of spaces) {
      const before = c.state.obstacles.length + (c.state.hazards?.length ?? 0);
      c.state.obstacles = c.state.obstacles.filter((o) => !samePos(o, p));
      c.state.hazards = c.state.hazards?.filter((h) => !samePos(h.pos, p));
      if (before === c.state.obstacles.length + (c.state.hazards?.length ?? 0)) throw new IllegalAction("there is no obstacle on that space");
    }
  },
  mirth: (c) => {
    const ph = c.state.phase;
    const uid = ph.type === "activation" ? ph.uid : ph.type === "reaction" ? ph.then.uid : undefined;
    const m = pick(c.tier, [{ round: c.state.round, uid }, { round: c.state.round }, { combat: true }]);
    (c.state.mirth ??= {})[c.side] = m;
  },
};

/** Spell damage outside a cast (Fire Wall, Fire Shield), with the target's resistances. */
export function spellDamage(state: CombatState, side: Side, u: CombatUnit, n: number, spell: string, school: School | null): boolean {
  return new Cast(state, side, { spell, tier: 0, school, level: "basic" }).damage(u, n);
}

/** Fire Wall (spell card): damage to a unit stopping on it. */
export function fireWallAt(state: CombatState, u: CombatUnit) {
  const wall = state.hazards?.find((h) => h.kind === "fire-wall" && samePos(h.pos, u.pos));
  if (wall) spellDamage(state, wall.side, u, wall.n ?? 1, "fire_wall", "fire");
}

/** Berserk (spell card): the unit attacks the nearest unit, moving next to it first if it must. */
export function berserkActivation(state: CombatState, u: CombatUnit, moves: Pos[]): { move?: Pos; target?: string } {
  const others = state.units.filter((x) => x !== u && !isTower(x));
  if (others.length === 0) return {};
  const nearest = [...others].sort((a, b) => distance(a.pos, u.pos) - distance(b.pos, u.pos))[0]!;
  if (isAdjacent(nearest.pos, u.pos) || statsOf(u).type === "ranged") return { target: nearest.uid };
  const spot = moves.filter((p) => isAdjacent(p, nearest.pos)).sort((a, b) => distance(a, u.pos) - distance(b, u.pos))[0];
  if (spot) return { move: spot, target: nearest.uid };
  const closer = [...moves].sort((a, b) => distance(a, nearest.pos) - distance(b, nearest.pos))[0];
  return closer && distance(closer, nearest.pos) < distance(u.pos, nearest.pos) ? { move: closer } : {};
}
