import type { UnitType } from "@heroes/data";
import type { RngState } from "../rng.ts";

export type Side = "attacker" | "defender";
export const SIDES: readonly Side[] = ["attacker", "defender"];
export const other = (s: Side): Side => (s === "attacker" ? "defender" : "attacker");

/**
 * The 4×5 Combat Board (rule book p. 41): 4 columns, 5 rows.
 * Row 0 = attacker Backline, 1 = attacker Frontline, 2 = middle row,
 * 3 = defender Frontline, 4 = defender Backline.
 */
export const COLS = 4;
export const ROWS = 5;
export interface Pos {
  col: number;
  row: number;
}

export interface CombatUnit {
  uid: string;
  unitId: string;
  /** Current card side: `few`, `pack`, `neutral`, … (see UnitVariant.key). */
  variant: string;
  side: Side;
  pos: Pos;
  damage: number;
  activated: boolean;
  retaliated: boolean;
  /** Defense Token (p. 42). */
  defending: boolean;
  /** Paralysis Token (p. 42). */
  paralyzed: boolean;
  /** Changes from cards that last until the end of the Combat (e.g. Haste, p. 26). */
  buffs?: Partial<Record<BuffStat, number>>;
  /** Tokens that last a few Combat Rounds (Weakness, Ogres' Attack token): applied through `until` (a round number). */
  timed?: TimedToken[];
  /** Faction cubes from Haspids, Wyverns or Manticores: each activation removes one for 1 damage. */
  poison?: number;
  /** Once-per-Combat abilities already used, and whether the unit was flipped from Pack to Few. */
  used?: string[];
  flipped?: boolean;
  /** Lasting Spell effects on the unit (p. 26–27, spell cards). */
  fx?: UnitFx[];
  /** Clones and summoned Elementals leave with the Combat: they never join the Unit Deck. */
  summoned?: "clone" | "elemental";
}

/** Spell effects that stay on a unit. `round` limits an effect to one Combat Round. */
export type UnitFx =
  | { kind: "air-shield"; n: number }
  | { kind: "anti-magic" }
  | { kind: "berserk" }
  | { kind: "disrupted"; round?: number }
  /** Shaman's Puppet: the unit rolls 2 dice and keeps the lower one during this round. */
  | { kind: "low2"; round: number }
  /** Pendant of Second Sight: no Paralysis this Combat. */
  | { kind: "no-paralysis" }
  /** Pendant of Negativity: Spells of this School have no effect on the unit. */
  | { kind: "ward-school"; school: "air" | "earth" | "fire" | "water" }
  /** Orb of Vulnerability: the unit's abilities about Spells do not apply. */
  | { kind: "no-spell-guard" }
  | { kind: "fire-shield"; n: number; round: number }
  | { kind: "forget" }
  | { kind: "sorrow" }
  | { kind: "death-ward" };

/** Spell effects on a space: a Fire Wall or a Force Field (p. 26–27, spell cards). */
export interface Hazard {
  kind: "fire-wall" | "force-field";
  pos: Pos;
  side: Side;
  /** Fire Wall damage. */
  n?: number;
  /** Last Combat Round it lasts (Force Field). */
  until?: number;
}

export type SpellLevel = "basic" | "expert";
/** A Spell cast on the Combat board; `tier` is the empower option (0 = no extra Power, p. 26). */
export interface SpellCast {
  spell: string;
  tier: number;
  school: "air" | "earth" | "fire" | "water" | null;
  level: SpellLevel;
  targets?: string[];
  spaces?: Pos[];
  stat?: BuffStat;
  /** Power paid (Resistance and the Surcoat of Counterpoise answer Spells of 1 Power or less). */
  power?: number;
}

export type BuffStat = "attack" | "defense" | "hp" | "initiative";
/** A Statistic change until the end of Combat Round `until`; `cond` limits it to attacks on non-adjacent units (Archery). */
export interface TimedToken {
  stat: BuffStat;
  amount: number;
  until: number;
  cond?: "non-adjacent";
}

/** Siege Combat (p. 46): 3 Walls and 1 Gate across the middle row. */
export const WALL_ROW = 2;
export interface SiegeWall {
  col: number;
  kind: "wall" | "gate";
  destroyed: boolean;
}
/** The Arrow Tower card stands beside the board, out of reach of melee units (p. 46). */
export const ARROW_TOWER = "arrow_tower";
export const TOWER_POS: Pos = { col: -9, row: -9 };

/** A card effect resolved on the board outside of an attack (Spells, Abilities, Artifacts). */
export type CardEffect =
  | { kind: "damage"; uid: string; amount: number }
  | { kind: "heal"; uid: string; amount: number }
  | { kind: "buff"; uid: string; stat: BuffStat; amount: number }
  | { kind: "paralyze"; uid: string }
  | { kind: "defend"; uid: string }
  /** Remove any effect or Paralysis (Shaman's Puppet, Pendant of Second Sight, Boots of Polarity). */
  | { kind: "cleanse"; uid: string }
  /** Tactics: two of your units switch places. */
  | { kind: "swap"; uid: string; other: string }
  /** Necklace of Swiftness: one of your units moves 1 space. */
  | { kind: "move"; uid: string; to: Pos }
  | { kind: "fx"; uid: string; fx: UnitFx }
  | { kind: "timed"; uid: string; token: TimedToken }
  /** Changes to the attack about to be rolled (`uid` is the attacking unit). */
  | { kind: "pending"; uid: string; ignoreDie?: boolean; dieMultiplier?: number; fortune?: number }
  /** Combat-wide rules from Artifacts (`uid` is empty). */
  | { kind: "flag"; uid: ""; flag: "no-penalty" | "no-rerolls" | "no-spell-damage"; side: Side }
  /** Ballistics: destroy Walls, the Gate or the Arrow Tower (`uid` is empty). */
  | { kind: "siege"; uid: ""; cols: number[]; tower: boolean };

/** Stats as resolved from the unit card, before temporary modifiers. */
export interface UnitStats {
  type: UnitType;
  attack: number;
  defense: number;
  hp: number;
  initiative: number;
}

export interface PendingAttack {
  attackerUid: string;
  targetUid: string;
  retaliation: boolean;
  /** Ranged unit firing at an adjacent unit, or Backline to Backline (p. 38). */
  penalty: boolean;
  attackBonus: number;
  defenseBonus: number;
  /** Follow-up attacks of an ability (second line of a Dragon, Liches, Hydras…): fixed Attack value, no further follow-ups. */
  fixedAttack?: number;
  followUp?: boolean;
  /** Spells played on this attack (Bless, Frenzy, Misfortune, Slayer, Fortune, Precision…). */
  ignoreDie?: boolean;
  ignoreDefense?: boolean;
  negateDie?: boolean;
  slayerDice?: number;
  /** Centaur's Axe: the die result counts this many times. */
  dieMultiplier?: number;
  fortune?: { side: Side; n: number };
}

export type Phase =
  /** Waiting for the active unit's controller. `moved`/`attacked` record what it already did. */
  | { type: "activation"; uid: string; moved: boolean; attacked: boolean; from?: Pos; bound?: boolean; bonus?: number; noAttack?: boolean }
  /** Both players may play cards before an attack is rolled (p. 43). */
  | { type: "reaction"; attack: PendingAttack; passed: Record<Side, boolean>; then: ActivationResume }
  /** Neutral Combat time limit (p. 43): the attacking player retreats or pays 1 MP to continue. */
  | { type: "round-end" }
  | { type: "over"; winner: Side | null; reason: "eliminated" | "retreat" };

/** What happens once a pending attack is resolved. */
export type ActivationResume = {
  uid: string;
  moved: boolean;
  afterAttack: "end" | "may-move";
  /** Attacks an ability adds after this one and its Retaliation. */
  follow?: { attackerUid: string; targetUid: string; fixedAttack?: number }[];
  /** Harpies go back to this space after attacking. */
  returnTo?: Pos;
  /** Carried from the activation: Enchanters' +1 Attack, Dendroids' hold. */
  bonus?: number;
  bound?: boolean;
  noAttack?: boolean;
};

export interface CombatOptions {
  /** Neutral Combat: one-round time limit with retreat; neutral units cannot Defend. */
  neutralSide: Side | null;
  /** When false, no reaction window is opened before attacks (used by quick simulations). */
  reactions: boolean;
}

export interface CombatState {
  options: CombatOptions;
  round: number;
  units: CombatUnit[];
  obstacles: Pos[];
  /** Walls and Gate of a siege (p. 46), absent otherwise. */
  walls?: SiegeWall[];
  rng: RngState;
  phase: Phase;
  /** Combat-wide rules from Artifacts: Golden Bow, Spirit of Oppression, Orb of Inhibition. */
  flags?: { noPenalty?: Side[]; noRerolls?: boolean; noSpellDamage?: boolean };
  /** Fire Walls and Force Fields on the board. */
  hazards?: Hazard[];
  /** Mirth: the side rerolls its Attack dice once, until `until` ("combat", a round number, or one activation). */
  mirth?: Partial<Record<Side, { round?: number; uid?: string; combat?: boolean }>>;
  /** The Spell that just resolved, so Protection or Magic Mirror can answer it (state before it, without this field). */
  lastSpell?: { side: Side; cast: SpellCast; before: CombatState; logLength: number };
  /** Units the last attack defeated, as they were before it (Resurrection). */
  fallen?: CombatUnit[];
  /** Initiative tie alternation (p. 43): the side that acts next within the current tie. */
  tie: { initiative: number; next: Side } | null;
  log: CombatEvent[];
}

export type CombatEvent =
  | { type: "round-start"; round: number }
  | { type: "activate"; uid: string }
  | { type: "skip-paralyzed"; uid: string }
  | { type: "move"; uid: string; from: Pos; to: Pos }
  | { type: "defend"; uid: string }
  | { type: "modify"; side: Side; stat: "attack" | "defense"; amount: number; source: string }
  | {
      type: "attack";
      attackerUid: string;
      targetUid: string;
      retaliation: boolean;
      rolls: number[];
      roll: number;
      defenseRoll: number | null;
      attack: number;
      defense: number;
      damage: number;
    }
  | { type: "damage"; uid: string; amount: number; flipped: boolean; defeated: boolean }
  | { type: "end-activation"; uid: string }
  | { type: "effect"; side: Side; effect: CardEffect; source: string }
  | { type: "retreat" }
  | { type: "wall-destroyed"; uid: string; col: number; kind: "wall" | "gate" }
  | { type: "spell"; side: Side; spell: string; tier: number; targets: string[] }
  /** A Spell had no effect on a unit (immunity, Dwarves' roll, Anti-Magic…). */
  | { type: "spell-resisted"; uid: string; spell: string; reason: string }
  | { type: "spell-undone"; side: Side; spell: string; by: string }
  /** A unit ability resolved by the engine (see combat/abilities.ts). */
  | { type: "ability"; uid: string; ability: string; targetUid?: string; amount?: number }
  | { type: "over"; winner: Side | null };

export type CombatAction =
  | { type: "move"; uid: string; to: Pos }
  | { type: "attack"; uid: string; targetUid: string }
  | { type: "defend"; uid: string }
  | { type: "end-activation"; uid: string }
  | { type: "modify"; side: Side; stat: "attack" | "defense"; amount: number; source: string }
  | { type: "pass"; side: Side }
  /** A card resolved directly on the board; the adventure layer checks who may play it and when. */
  | { type: "effect"; side: Side; effect: CardEffect; source: string }
  /** A Spell from a Hero's hand; the adventure layer checks the cards and the Power paid. */
  | { type: "spell"; side: Side; cast: SpellCast; source: string }
  /** Protection from … Magic / Magic Mirror: the last enemy Spell is undone (and cast again on new targets). */
  | { type: "undo-spell"; side: Side; by: string; recast?: { targets?: string[]; spaces?: Pos[] } }
  | { type: "continue" }
  | { type: "retreat" }
  /** Any adjacent unit, even a defending one, destroys a Wall or the Gate with its attack (p. 46). */
  | { type: "attack-wall"; uid: string; col: number };

export interface Placement {
  unitId: string;
  variant: string;
  pos: Pos;
}

export interface CombatSetup {
  attacker: Placement[];
  defender: Placement[];
  obstacles?: Pos[];
  rng: RngState;
  options?: Partial<CombatOptions>;
  /** Siege of a Town with a Citadel (p. 46): where the Gate stands, and whether the Arrow Tower joins the defender. */
  siege?: { gateCol: number; tower: boolean };
}
