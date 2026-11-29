/**
 * Ability and Artifact card effects that the card-text reader (cards.ts) cannot read by itself:
 * a hand-written table keyed `ref#option` (ability:archery#1, artifact:golden_bow#0), and their
 * resolution. Rules: rule book p. 22–28 and the card texts (wiki).
 */
import { getSpell, getVariant, TIERS, type Resource, type School } from "@heroes/data";
import { IllegalAction } from "../combat/engine.ts";
import type { CardEffect, CombatAction, CombatState, Side } from "../combat/types.ts";
import { nextInt, rollAttackDie, type RngState } from "../rng.ts";
import { shuffle } from "./dice.ts";
import type { Effect } from "./cards.ts";
import { changeMorale, gainMp, getPlayer, log, pay } from "./core.ts";
import type { AdventureAction, AdventureState, CombatContext, Op, Player } from "./types.ts";

type Stat = "attack" | "defense" | "power";

/** Effects beyond the generic ones of cards.ts. */
export type CardFx =
  /** +n to the attack or defense about to be rolled, or to a Spell's Power when used to empower one; `perDiscard` multiplies by the cards discarded. */
  | { k: "mod"; stat: Stat; n: number; perDiscard?: boolean; school?: School }
  /** Discard cards from hand as a cost (`a.discard`): exactly `n`, up to `upTo`, or any number. */
  | { k: "discard"; n?: number; upTo?: number; drawIfSpell?: boolean }
  | { k: "remove-self" }
  | { k: "return-self" }
  /** Cards back from your Discard Pile to your hand (the most recent ones that match). */
  | { k: "recall"; filter: "spell" | "non-artifact" | "any"; n: number; shuffle?: boolean }
  /** Look at the top cards of your Discard Pile and take one (a Spell first, then an Artifact or Ability). */
  | { k: "recall-top"; look: number }
  /** Draw, then choose a card to discard among the drawn cards or the whole hand. */
  | { k: "draw-discard"; draw: number; among: "drawn" | "hand" }
  | { k: "expert"; n: number }
  /** "If the enemy has Positive Morale, they gain Negative Morale." */
  | { k: "enemy-morale" }
  /** Roll the Attack die: on a "0", gain Positive Morale. */
  | { k: "morale-roll" }
  | { k: "enemy-discard" }
  /** Legion artifacts: the next unit recruited or reinforced costs less gold. */
  | { k: "discount"; n: number }
  | { k: "choose"; options: Op[] }
  /** Permanent: one resource at the start of each Resources Round (see adventure/engine.ts income). */
  | { k: "periodic"; resource: Resource }
  /** Remove a card from hand (`a.discard[0]`), then Search (2) its deck. */
  | { k: "remove-search"; filter?: "spell" }
  /** Remove another card from hand or Discard Pile (`a.discard[0]` in hand). */
  | { k: "remove-other" }
  /** Find the first matching Spell in the Spell Deck, take it, reshuffle. */
  | { k: "find-spell"; school?: School; level?: "basic" | "expert" }
  /** Tomes: the next Spell of the School needs no Power. */
  | { k: "free-spell"; school: School }
  /** Orbs: the Power paid for Spells of the School counts double. */
  | { k: "double-power"; school: School }
  /** Rules for this Combat. */
  | { k: "rule"; rule: "no-zero-power" | "no-spells" | "draw-on-spell" | "shackles" | "spell-limit" }
  | { k: "board"; flag: "no-penalty" | "no-rerolls" | "no-spell-damage" | "no-spell-guards" | "no-abilities-round" }
  /** The Attack die of the attack about to be rolled. */
  | { k: "die"; mode: "ignore" | "triple" | "reroll"; ranged?: boolean }
  /** Your own unit in this attack gains `n` and suffers `damage` (Sword of Hellfire, Shield of the Damned). */
  | { k: "self-buff"; stat: "attack" | "defense"; n: number; damage: number }
  /** Until the end of the Combat, your unit in this attack suffers −1 (Buckler, Flail). */
  | { k: "after-buff"; stat: "attack" | "defense"; n: number }
  | { k: "unit-fx"; fx: "low2" | "no-paralysis" | "cleanse" | "ward-air" }
  /** All your units of a type gain a Statistic for the Combat. */
  | { k: "side-buff"; stat: "initiative"; n: number; type: "ground" }
  /** Archery: your Ranged units gain +1 Attack against non-adjacent units, and +1 Initiative (Expert). */
  | { k: "archery"; rounds: 1 | 2; initiative: boolean }
  | { k: "nudge" }
  | { k: "swap" }
  /** Ring of the Wayfarer: Paralysis on any unit except an Azure one, at the start of a Neutral Combat. */
  | { k: "paralyze"; notAzure: boolean }
  /** Artillery: damage to the enemy unit with the lowest Initiative. */
  | { k: "lowest-init-damage"; n: number }
  | { k: "siege"; what: "wall" | "tower" | "all" }
  /** Answer the enemy Spell that just resolved: always, only Air, only when cast with ≤ `maxPower`, or on a "+1" of 2 dice. */
  | { k: "undo"; maxPower?: number; school?: School; roll2?: boolean }
  /** Skip Combat with Neutral Units of your Level and visit the Field. */
  | { k: "diplomacy" }
  /** Necromancy: reinforce a unit for half its gold cost. */
  | { k: "necro"; maxTier: number }
  /** Move through Neutral Units, enemy Heroes (and blocked Fields) without resolving them. */
  | { k: "pathfinding"; neutrals: boolean; blocked: boolean; mp?: number }
  | { k: "logistics" }
  | { k: "wisdom"; search: number }
  | { k: "scholar" }
  | { k: "repeat-search" }
  | { k: "ignore-negative-morale" }
  /** Only on a Sea tile / only with an empty Discard Pile: the rest of the effects need it. */
  | { k: "if"; cond: "sea" | "empty-discard" }
  /** Mysticism (Expert): the Spell and the cards played with it come back. */
  | { k: "recall-played" }
  /** "During Combat, before any unit activates, play a Spell card": a timing note only. */
  | { k: "note" }
  /** Helm of the Alabaster Unicorn: the top card of the Spell Discard Pile comes to your hand to be cast. */
  | { k: "take-spell-discard" };

const fx = (...list: CardFx[]): Effect[] => list.map((f) => ({ kind: "card", fx: f }));
const mod = (stat: Stat, n: number, extra: Partial<Extract<CardFx, { k: "mod" }>> = {}): CardFx => ({ k: "mod", stat, n, ...extra });
const draw = (n: number): Effect => ({ kind: "draw", n });
const gainE = (r: Partial<Record<Resource, number>>): Effect => ({ kind: "gain", resources: r });
const SCHOOLS: School[] = ["air", "earth", "fire", "water"];

export const CARD_EFFECTS: Record<string, Effect[]> = {
  // --- Abilities
  "ability:archery#0": fx({ k: "archery", rounds: 1, initiative: false }),
  "ability:archery#1": fx({ k: "archery", rounds: 2, initiative: true }),
  "ability+:archery#0": fx({ k: "archery", rounds: 2, initiative: true }),
  "ability:artillery#0": fx({ k: "lowest-init-damage", n: 1 }),
  "ability:ballistics#0": fx({ k: "siege", what: "wall" }),
  "ability:ballistics#1": fx({ k: "siege", what: "tower" }),
  "ability+:ballistics#0": fx({ k: "siege", what: "all" }),
  "ability:diplomacy#1": fx({ k: "diplomacy" }),
  "ability+:diplomacy#1": fx({ k: "diplomacy" }),
  "ability:eagle_eye#0": fx({ k: "find-spell", level: "basic" }),
  "ability:eagle_eye#1": fx({ k: "find-spell", level: "expert" }),
  "ability+:eagle_eye#0": fx({ k: "find-spell" }),
  "ability:intelligence#0": fx({ k: "note" }),
  "ability:intelligence#1": [{ kind: "spell-limit", n: 1 }],
  "ability+:intelligence#0": [{ kind: "spell-limit", n: 1 }],
  "ability:interference#0": fx(mod("defense", 1)),
  "ability:interference#1": fx(mod("defense", 2)),
  "ability+:interference#0": fx(mod("defense", 2)),
  "ability:logistics#0": fx({ k: "logistics" }),
  "ability:mysticism#1": fx({ k: "recall-played" }),
  "ability+:mysticism#0": fx({ k: "recall-played" }),
  "ability:necromancy#0": fx({ k: "necro", maxTier: 1 }),
  "ability:necromancy#1": fx({ k: "necro", maxTier: 3 }),
  "ability+:necromancy#0": fx({ k: "necro", maxTier: 3 }),
  "ability:pathfinding#0": fx({ k: "pathfinding", neutrals: true, blocked: false }),
  "ability:pathfinding#1": fx({ k: "pathfinding", neutrals: false, blocked: true }),
  "ability+:pathfinding#0": fx({ k: "pathfinding", neutrals: true, blocked: true }),
  "ability:resistance#0": fx({ k: "undo", maxPower: 1 }),
  "ability:resistance#1": fx({ k: "undo" }),
  "ability+:resistance#0": fx({ k: "undo" }),
  "ability:scholar#0": fx({ k: "recall", filter: "any", n: 1 }),
  "ability+:scholar#0": fx({ k: "recall", filter: "any", n: 1 }),
  "ability:scholar#1": fx({ k: "scholar" }),
  "ability+:scholar#1": fx({ k: "scholar" }),
  "ability:tactics#0": fx({ k: "swap" }),
  "ability:tactics#1": fx({ k: "swap" }),
  "ability+:tactics#0": fx({ k: "swap" }),
  "ability+:tactics#1": fx({ k: "swap" }),
  "ability:wisdom#0": fx({ k: "wisdom", search: 3 }),
  "ability:wisdom#1": fx({ k: "wisdom", search: 4 }),
  "ability+:wisdom#0": fx({ k: "wisdom", search: 4 }),
  ...Object.fromEntries(
    SCHOOLS.flatMap((s) => [
      [`ability:${s}_magic#1`, fx(mod("power", 3, { school: s }))],
      [`ability+:${s}_magic#1`, fx(mod("power", 3, { school: s }))],
      [`ability:basic_${s}_magic#0`, fx({ k: "note" })],
      [`ability+:basic_${s}_magic#0`, fx({ k: "note" })],
      [`ability:basic_${s}_magic#1`, fx(mod("power", 3, { school: s }))],
      [`ability+:basic_${s}_magic#1`, fx(mod("power", 3, { school: s }))],
    ]),
  ),

  // --- Artifacts
  "artifact:angel_wings#0": fx({ k: "pathfinding", neutrals: true, blocked: true, mp: 1 }),
  "artifact:armor_of_wonder#0": [draw(1), ...fx(mod("attack", 1))],
  "artifact:armor_of_wonder#1": [draw(1), ...fx(mod("defense", 1))],
  "artifact:arms_of_legion#0": fx({ k: "discount", n: 5 }),
  "artifact:blackshard_of_the_dead_knight#0": fx(mod("attack", 2), { k: "discard", n: 1, drawIfSpell: true }),
  "artifact:boots_of_polarity#0": fx({ k: "undo", roll2: true }),
  "artifact:boots_of_polarity#1": fx({ k: "unit-fx", fx: "cleanse" }),
  "artifact:breastplate_of_brimstone#1": fx(mod("power", 1), { k: "discard", upTo: 3 }, mod("power", 1, { perDiscard: true })),
  "artifact:buckler_of_the_gnoll_king#0": fx(mod("defense", 2), { k: "after-buff", stat: "attack", n: -1 }),
  "artifact:cape_of_velocity#0": [{ kind: "buff", stat: "initiative", n: 2 }],
  "artifact:celestial_necklace_of_bliss#0": fx({ k: "discard" }, mod("attack", 1, { perDiscard: true })),
  "artifact:celestial_necklace_of_bliss#1": fx({ k: "remove-self" }, mod("attack", 4)),
  "artifact:centaurs_axe#0": fx({ k: "die", mode: "triple" }),
  "artifact:charm_of_mana#0": [...fx({ k: "discard", n: 2 }), draw(3)],
  "artifact:charm_of_mana#1": fx({ k: "draw-discard", draw: 2, among: "hand" }),
  "artifact:crest_of_valor#1": fx({ k: "ignore-negative-morale" }),
  "artifact:crown_of_dragontooth#0": fx({ k: "recall", filter: "spell", n: 2 }),
  "artifact:crown_of_dragontooth#1": fx({ k: "remove-search", filter: "spell" }),
  "artifact:crown_of_the_five_seas#0": fx({ k: "recall", filter: "spell", n: 1 }),
  "artifact:crown_of_the_five_seas#1": fx({ k: "if", cond: "sea" }, { k: "recall-top", look: 3 }),
  "artifact:dragon_wing_tabard#0": fx({ k: "enemy-discard" }),
  "artifact:endless_bag_of_gold#1": [...fx({ k: "remove-self" }), gainE({ gold: 6 })],
  "artifact:endless_purse_of_gold#1": [...fx({ k: "remove-self" }, { k: "discard", n: 2 }), gainE({ gold: 8 })],
  "artifact:endless_sack_of_gold#1": [...fx({ k: "remove-self" }), gainE({ gold: 8 })],
  "artifact:everflowing_crystal_cloak#0": [...fx({ k: "discard", n: 3 }), gainE({ valuables: 2 })],
  "artifact:everpouring_vial_of_mercury#1": [...fx({ k: "remove-self" }), gainE({ valuables: 2 })],
  "artifact:eversmoking_ring_of_sulfur#0": fx({ k: "periodic", resource: "valuables" }),
  "artifact:eversmoking_ring_of_sulfur#1": [...fx({ k: "remove-self" }), gainE({ valuables: 2 })],
  "artifact:golden_bow#0": fx({ k: "board", flag: "no-penalty" }),
  "artifact:golden_bow#1": fx(mod("attack", 2), { k: "die", mode: "reroll", ranged: true }),
  "artifact:greater_gnolls_flail#0": fx(mod("attack", 2), { k: "after-buff", stat: "defense", n: -1 }),
  "artifact:head_of_legion#0": fx({ k: "discount", n: 6 }),
  "artifact:helm_of_heavenly_enlightenment#0": fx({ k: "expert", n: 1 }),
  "artifact:helm_of_the_alabaster_unicorn#0": fx({ k: "recall", filter: "spell", n: 1 }),
  "artifact:helm_of_the_alabaster_unicorn#1": fx({ k: "take-spell-discard" }, { k: "remove-self" }),
  "artifact:bowstring_of_the_unicorns_mane#1": fx({ k: "die", mode: "ignore", ranged: true }),
  "artifact:hourglass_of_the_evil_hour#0": fx({ k: "enemy-morale" }),
  "artifact:hourglass_of_the_evil_hour#1": fx({ k: "morale-roll" }),
  "artifact:inexhaustible_cart_of_lumber#1": [...fx({ k: "remove-self" }), gainE({ buildingMaterials: 4 })],
  "artifact:inexhaustible_cart_of_ore#0": fx({ k: "periodic", resource: "buildingMaterials" }),
  "artifact:inexhaustible_cart_of_ore#1": [...fx({ k: "remove-self" }), gainE({ buildingMaterials: 3 })],
  "artifact:legs_of_legion#0": fx({ k: "discount", n: 4 }),
  "artifact:lions_shield_of_courage#0": fx({ k: "discard" }, mod("defense", 1, { perDiscard: true })),
  "artifact:lions_shield_of_courage#1": fx({ k: "remove-self" }, mod("defense", 4)),
  "artifact:loins_of_legion#0": fx({ k: "discount", n: 5 }),
  "artifact:mystic_orb_of_mana#0": fx({ k: "recall-top", look: 4 }),
  "artifact:mystic_orb_of_mana#1": [...fx({ k: "if", cond: "empty-discard" }), draw(2)],
  "artifact:necklace_of_dragonteeth#1": fx({ k: "rule", rule: "spell-limit" }),
  "artifact:necklace_of_swiftness#0": fx({ k: "side-buff", stat: "initiative", n: 1, type: "ground" }),
  "artifact:necklace_of_swiftness#1": fx({ k: "nudge" }),
  "artifact:ogres_club_of_havoc#0": fx({ k: "discard", n: 1 }, mod("attack", 2)),
  "artifact:orb_of_inhibition#0": fx({ k: "board", flag: "no-spell-damage" }, { k: "remove-self" }),
  "artifact:orb_of_inhibition#1": fx({ k: "board", flag: "no-abilities-round" }),
  "artifact:orb_of_vulnerability#0": fx({ k: "board", flag: "no-spell-guards" }),
  "artifact:pendant_of_courage#0": fx({ k: "repeat-search" }),
  "artifact:pendant_of_courage#1": fx({ k: "expert", n: 1 }),
  "artifact:pendant_of_negativity#0": fx({ k: "undo", school: "air" }),
  "artifact:pendant_of_negativity#1": fx({ k: "unit-fx", fx: "ward-air" }),
  "artifact:pendant_of_second_sight#0": fx({ k: "unit-fx", fx: "no-paralysis" }),
  "artifact:pendant_of_second_sight#1": fx({ k: "unit-fx", fx: "cleanse" }),
  "artifact:plate_of_the_dying_light#0": fx(mod("defense", 1)),
  "artifact:plate_of_the_dying_light#1": fx(mod("defense", 4), { k: "remove-self" }),
  "artifact:recanters_cloak#0": fx({ k: "rule", rule: "no-zero-power" }),
  "artifact:recanters_cloak#1": fx({ k: "rule", rule: "no-spells" }, { k: "remove-self" }),
  "artifact:rib_cage#0": fx({ k: "recall", filter: "spell", n: 1, shuffle: true }),
  "artifact:ring_of_the_wayfarer#1": fx({ k: "paralyze", notAzure: true }),
  "artifact:royal_armor_of_nix#1": [...fx({ k: "if", cond: "sea" }), { kind: "search", deck: "spell", n: 2 }],
  "artifact:sandals_of_the_saint#0": fx({ k: "discard" }, mod("power", 1, { perDiscard: true })),
  "artifact:sandals_of_the_saint#1": fx({ k: "remove-self" }, mod("power", 4)),
  "artifact:sentinels_shield#0": fx({ k: "discard", n: 1 }, mod("defense", 3)),
  "artifact:shackles_of_war#0": fx({ k: "rule", rule: "shackles" }),
  "artifact:shackles_of_war#1": fx({ k: "draw-discard", draw: 2, among: "drawn" }),
  "artifact:shamans_puppet#0": fx({ k: "unit-fx", fx: "low2" }),
  "artifact:shamans_puppet#1": fx({ k: "unit-fx", fx: "cleanse" }),
  "artifact:shield_of_naval_glory#1": [...fx({ k: "if", cond: "sea" }), { kind: "mp", n: 1 }, draw(1)],
  "artifact:shield_of_the_damned#0": fx({ k: "self-buff", stat: "defense", n: 3, damage: 1 }),
  "artifact:shield_of_the_damned#1": fx({ k: "self-buff", stat: "defense", n: 5, damage: 2 }),
  "artifact:shield_of_the_dwarven_lords#0": fx({ k: "die", mode: "ignore" }),
  "artifact:shield_of_the_yawning_dead#0": fx({ k: "discard", n: 1 }, mod("defense", 2)),
  "artifact:skull_helmet#0": fx({ k: "recall", filter: "non-artifact", n: 1 }),
  "artifact:skull_helmet#1": fx({ k: "enemy-morale" }),
  "artifact:speculum#1": [...fx({ k: "remove-self" }), draw(1)],
  "artifact:spellbinders_hat#0": fx({ k: "remove-search" }),
  "artifact:spellbinders_hat#1": fx({ k: "remove-self" }, { k: "remove-other" }),
  "artifact:spirit_of_oppression#0": fx({ k: "board", flag: "no-rerolls" }),
  "artifact:surcoat_of_counterpoise#0": fx({ k: "undo", maxPower: 1 }),
  "artifact:surcoat_of_counterpoise#1": [...fx({ k: "remove-self" }), { kind: "search", deck: "artifact", n: 1 }],
  "artifact:sword_of_hellfire#0": fx({ k: "self-buff", stat: "attack", n: 3, damage: 1 }),
  "artifact:sword_of_hellfire#1": fx({ k: "self-buff", stat: "attack", n: 4, damage: 2 }),
  "artifact:sword_of_judgement#0": fx({ k: "discard" }, mod("attack", 1, { perDiscard: true })),
  "artifact:sword_of_judgement#1": fx({ k: "discard" }, mod("defense", 1, { perDiscard: true })),
  "artifact:targ_of_the_rampaging_ogre#0": fx({ k: "discard", n: 2 }, mod("defense", 2), { k: "return-self" }),
  "artifact:thunder_helmet#0": fx({ k: "recall", filter: "spell", n: 1 }),
  "artifact:thunder_helmet#1": fx({ k: "rule", rule: "draw-on-spell" }, { k: "remove-self" }),
  "artifact:titans_cuirass#0": fx({ k: "discard", n: 1 }, mod("power", 4)),
  "artifact:titans_gladius#0": fx({ k: "discard", n: 1 }, mod("attack", 3)),
  "artifact:torso_of_legion#0": fx({ k: "discount", n: 6 }),
  "artifact:torso_of_legion#1": fx({ k: "choose", options: [{ op: "gain", resources: { valuables: 1 } }, { op: "gain", resources: { buildingMaterials: 2 } }] }),
  "artifact:trident_of_dominion#1": [...fx({ k: "if", cond: "sea" }), draw(2)],
  "artifact:tunic_of_the_cyclops_king#0": [draw(1), ...fx(mod("power", 1))],
  ...Object.fromEntries(
    (
      [
        ["air", "orb_of_the_firmament", "tome_of_air"],
        ["earth", "orb_of_silt", "tome_of_earth"],
        ["fire", "orb_of_tempestuous_fire", "tome_of_fire"],
        ["water", "orb_of_driving_rain", "tome_of_water"],
      ] as [School, string, string][]
    ).flatMap(([s, orb, tome]) => [
      [`artifact:${orb}#0`, fx({ k: "double-power", school: s })],
      [`artifact:${orb}#1`, fx({ k: "remove-self" }, mod("power", 5, { school: s }))],
      [`artifact:${tome}#0`, fx({ k: "find-spell", school: s })],
      [`artifact:${tome}#1`, fx({ k: "free-spell", school: s })],
    ]),
  ),
};

/** What a card option asks the player to choose, for the screens. */
export interface CardNeeds {
  units: number;
  spaces: number;
  /** Cards to discard from hand: an exact number, or any number when null. */
  discard: number | null | undefined;
  army: boolean;
  hex: boolean;
}

export function cardNeeds(effects: Effect[] | null): CardNeeds {
  const out: CardNeeds = { units: 0, spaces: 0, discard: undefined, army: false, hex: false };
  for (const e of effects ?? []) {
    if (e.kind === "heal" || e.kind === "buff" || e.kind === "damage") out.units = Math.max(out.units, 1);
    if (e.kind !== "card") continue;
    const f = e.fx;
    if (f.k === "discard") out.discard = f.n ?? (f.upTo ? null : null);
    if (f.k === "remove-search" || f.k === "remove-other") out.discard = 1;
    if (f.k === "unit-fx" || f.k === "paralyze" || f.k === "self-buff") out.units = Math.max(out.units, 1);
    if (f.k === "swap") out.units = 2;
    if (f.k === "nudge") {
      out.units = 1;
      out.spaces = 1;
    }
    if (f.k === "siege" && f.what === "wall") out.spaces = 1;
    if (f.k === "necro") out.army = true;
    if (f.k === "logistics") out.hex = true;
  }
  return out;
}

/** Power a card gives a Spell when played with it (p. 26): its +Power effects, for the Spell's School too. */
export function cardPower(effects: Effect[] | null, school: School | null, discarded: number): number {
  let n = 0;
  for (const e of effects ?? []) {
    if (e.kind === "power" && (!e.school || e.school === school)) n += e.n;
    if (e.kind === "card" && e.fx.k === "mod" && e.fx.stat === "power" && (!e.fx.school || e.fx.school === school)) n += e.fx.n * (e.fx.perDiscard ? discarded : 1);
  }
  return n;
}

// ---------------------------------------------------------------------------
// Resolution

export interface FxEnv {
  state: AdventureState;
  p: Player;
  a: Extract<AdventureAction, { type: "play-card" }>;
  card: string;
  side: Side | null;
  ctx: CombatContext | null;
  combat: CombatState | null;
  out: { combat: CombatAction[]; map: { skipCombat?: boolean } };
  /** Cards discarded as the cost of this card. */
  discarded: string[];
  /** Set by an `if` effect that fails: the remaining effects do nothing. */
  stop?: boolean;
  helpers: {
    drawCards: (state: AdventureState, p: Player, n: number) => void;
    queueSearch: (deck: "ability" | "artifact" | "spell", n: number) => void;
    queueChoice: (options: Op[]) => void;
    level: number;
    isSea: boolean;
  };
}

const opponent = (env: FxEnv): Player | undefined => {
  const { state, p, ctx, side } = env;
  if (ctx && side) {
    const other = side === "attacker" ? (ctx.foe.kind === "hero" ? state.heroes.find((h) => h.id === (ctx.foe as { heroId: string }).heroId)?.owner : undefined) : state.heroes.find((h) => h.id === ctx.attackerHero)?.owner;
    return other ? getPlayer(state, other) : undefined;
  }
  // On the map: the next player still in the game.
  const i = state.players.indexOf(p);
  for (let k = 1; k < state.players.length; k++) {
    const q = state.players[(i + k) % state.players.length]!;
    if (!q.eliminated && q !== p) return q;
  }
  return undefined;
};

function rollDie(state: AdventureState): number {
  const [v, rng] = rollAttackDie(state.rng);
  state.rng = rng as RngState;
  return v;
}

const combatOnly = (env: FxEnv): { combat: CombatState; side: Side } => {
  if (!env.combat || !env.side) throw new IllegalAction("play this card during Combat");
  return { combat: env.combat, side: env.side };
};
const pendingOf = (env: FxEnv) => {
  const { combat } = combatOnly(env);
  if (combat.phase.type !== "reaction") throw new IllegalAction("play this card when an attack is about to be rolled (p. 43)");
  return combat.phase.attack;
};
const targetUid = (env: FxEnv, i = 0) => {
  const uid = env.a.targets?.[i] ?? (i === 0 ? env.a.target : undefined);
  if (!uid || !env.combat?.units.some((u) => u.uid === uid)) throw new IllegalAction("choose a unit on the board");
  return uid;
};
const push = (env: FxEnv, effect: CardEffect) => env.out.combat.push({ type: "effect", side: env.side!, effect, source: env.card });

function takeFromDiscard(p: Player, test: (c: string) => boolean, n: number): string[] {
  const out: string[] = [];
  for (let i = p.discard.length - 1; i >= 0 && out.length < n; i--) {
    if (test(p.discard[i]!)) out.push(p.discard.splice(i, 1)[0]!);
  }
  p.hand.push(...out);
  return out;
}

/** Finds the first Spell matching from the top of the Spell Deck, takes it, reshuffles the deck. */
export function findSpell(state: AdventureState, p: Player, test: (spell: string) => boolean): string | null {
  const pile = state.decks.spell;
  for (let i = pile.deck.length - 1; i >= 0; i--) {
    if (test(pile.deck[i]!)) {
      const card = pile.deck.splice(i, 1)[0]!;
      p.hand.push(card);
      state.rng = shuffle(pile.deck, state.rng);
      log(state, { type: "gain-card", player: p.id, card, source: "card" });
      return card;
    }
  }
  state.rng = shuffle(pile.deck, state.rng);
  return null;
}

export function resolveCardFx(env: FxEnv, f: CardFx) {
  if (env.stop) return;
  const { state, p, a } = env;
  const cs = () => (p.cardFx ??= {});
  switch (f.k) {
    case "note":
    case "periodic":
    case "discard": // paid in playCard
      if (f.k === "discard" && f.drawIfSpell && env.discarded.some((c) => c.startsWith("spell:"))) env.helpers.drawCards(state, p, 1);
      return;
    case "remove-self":
    case "return-self":
      // Where the played card goes: handled once all effects are resolved (cardplay.ts).
      return;
    case "mod": {
      if (f.stat === "power") return; // only counts when empowering a Spell
      if (!env.combat || !env.side) return; // e.g. played on the map for its other effects
      const n = f.n * (f.perDiscard ? env.discarded.length : 1);
      env.out.combat.push({ type: "modify", side: env.side, stat: f.stat, amount: n, source: env.card });
      return;
    }
    case "recall":
      takeFromDiscard(p, (c) => f.filter === "any" || (f.filter === "spell" ? c.startsWith("spell:") : !c.startsWith("artifact:")), f.n);
      if (f.shuffle) {
        p.deck.push(...p.discard.splice(0));
        state.rng = shuffle(p.deck, state.rng);
      }
      return;
    case "recall-top": {
      const top = p.discard.slice(-f.look);
      const rank = (c: string) => (c.startsWith("spell:") ? 3 : c.startsWith("artifact:") ? 2 : c.startsWith("ability") ? 1 : 0);
      const best = [...top].sort((x, y) => rank(y) - rank(x))[0];
      if (best) p.hand.push(p.discard.splice(p.discard.lastIndexOf(best), 1)[0]!);
      return;
    }
    case "draw-discard": {
      const before = p.hand.length;
      env.helpers.drawCards(state, p, f.draw);
      const indexes = f.among === "drawn" ? p.hand.map((_, i) => i).slice(before) : p.hand.map((_, i) => i);
      if (indexes.length > 0) env.helpers.queueChoice(indexes.map((handIndex) => ({ op: "discard-card", handIndex })));
      return;
    }
    case "expert":
      p.expertUsed -= f.n;
      return;
    case "enemy-morale": {
      const o = opponent(env);
      if (o && o.morale > 0) changeMorale(state, o, -1);
      return;
    }
    case "morale-roll":
      if (rollDie(state) === 0) changeMorale(state, p, +1);
      return;
    case "enemy-discard": {
      const o = opponent(env);
      if (!o || o.hand.length === 0) return;
      const [i, rng] = nextInt(state.rng, o.hand.length);
      state.rng = rng;
      o.discard.push(o.hand.splice(i, 1)[0]!);
      log(state, { type: "discard", player: o.id, n: 1 });
      return;
    }
    case "discount":
      cs().discount = (cs().discount ?? 0) + f.n;
      return;
    case "choose":
      env.helpers.queueChoice(f.options);
      return;
    case "remove-search":
    case "remove-other": {
      const i = a.discard?.[0];
      // The chosen card was already taken out of the hand as a cost: it goes to the removed pile instead.
      const card = env.discarded[0];
      if (i === undefined || !card) throw new IllegalAction("choose the card to Remove");
      if (f.k === "remove-search" && f.filter === "spell" && !card.startsWith("spell:")) throw new IllegalAction("Remove a Spell card");
      p.discard.splice(p.discard.lastIndexOf(card), 1);
      (p.removed ??= []).push(card);
      log(state, { type: "remove-card", player: p.id, card });
      if (f.k === "remove-search") {
        const deck = card.startsWith("spell:") ? "spell" : card.startsWith("artifact:") ? "artifact" : card.startsWith("ability") ? "ability" : null;
        if (!deck) throw new IllegalAction("this card has no deck to Search");
        env.helpers.queueSearch(deck, 2);
      }
      return;
    }
    case "find-spell": {
      const school = f.school ?? (a.school as School | undefined);
      const level = f.level;
      findSpell(state, p, (c) => {
        const id = c.slice("spell:".length);
        const spell = SPELL_INFO(id);
        return (!school || spell.school === school) && (!level || spell.level === level);
      });
      return;
    }
    case "free-spell":
      cs().freeSchool = [...(cs().freeSchool ?? []), f.school];
      return;
    case "double-power":
      cs().doubleSchool = [...(cs().doubleSchool ?? []), f.school];
      return;
    case "rule": {
      const { side } = combatOnly(env);
      const r = (env.ctx!.rules ??= {});
      if (f.rule === "no-zero-power") r.noZeroPower = true;
      else if (f.rule === "no-spells") r.noSpells = true;
      else if (f.rule === "draw-on-spell") r.drawOnSpell = [...(r.drawOnSpell ?? []), side];
      else if (f.rule === "shackles") r.shackled = [...(r.shackled ?? []), side === "attacker" ? "defender" : "attacker"];
      else r.spellLimit = { ...r.spellLimit, [side]: (r.spellLimit?.[side] ?? 0) + 1 };
      return;
    }
    case "board": {
      const { combat, side } = combatOnly(env);
      if (f.flag === "no-penalty" || f.flag === "no-rerolls" || f.flag === "no-spell-damage") {
        push(env, { kind: "flag", uid: "", flag: f.flag, side });
        return;
      }
      for (const u of combat.units) {
        push(env, { kind: "fx", uid: u.uid, fx: f.flag === "no-spell-guards" ? { kind: "no-spell-guard" } : { kind: "disrupted", round: combat.round } });
      }
      return;
    }
    case "die": {
      const pending = pendingOf(env);
      const attacker = env.combat!.units.find((u) => u.uid === pending.attackerUid)!;
      if (f.ranged && getVariant(attacker.unitId, attacker.variant).type !== "ranged") throw new IllegalAction("this card works on a Ranged unit's attack");
      if ((f.mode === "triple" || f.mode === "reroll") && attacker.side !== env.side) throw new IllegalAction("play this card on your own attack");
      if (f.mode === "reroll") return; // Golden Bow (Expert): +2 Attack only
      push(env, { kind: "pending", uid: attacker.uid, ignoreDie: f.mode === "ignore", dieMultiplier: f.mode === "triple" ? 3 : undefined });
      return;
    }
    case "self-buff": {
      const pending = pendingOf(env);
      const uid = targetUid(env);
      const own = env.combat!.units.find((u) => u.uid === uid)!;
      if (own.side !== env.side) throw new IllegalAction("this effect cannot be used on an enemy unit");
      const expected = f.stat === "attack" ? pending.attackerUid : pending.targetUid;
      if (uid !== expected) throw new IllegalAction(f.stat === "attack" ? "choose your attacking unit" : "choose your attacked unit");
      env.out.combat.push({ type: "modify", side: env.side!, stat: f.stat, amount: f.n, source: env.card });
      push(env, { kind: "damage", uid, amount: f.damage });
      return;
    }
    case "after-buff": {
      const pending = pendingOf(env);
      const uid = f.stat === "attack" ? pending.targetUid : pending.attackerUid; // Buckler: the defending unit; Flail: the attacking one
      push(env, { kind: "buff", uid, stat: f.stat, amount: f.n });
      return;
    }
    case "unit-fx": {
      combatOnly(env);
      const uid = targetUid(env);
      if (f.fx === "cleanse") push(env, { kind: "cleanse", uid });
      else push(env, { kind: "fx", uid, fx: f.fx === "low2" ? { kind: "low2", round: env.combat!.round } : f.fx === "no-paralysis" ? { kind: "no-paralysis" } : { kind: "ward-school", school: "air" } });
      return;
    }
    case "side-buff": {
      const { combat, side } = combatOnly(env);
      for (const u of combat.units) {
        if (u.side === side && getVariant(u.unitId, u.variant).type === f.type) push(env, { kind: "buff", uid: u.uid, stat: f.stat, amount: f.n });
      }
      return;
    }
    case "archery": {
      const { combat, side } = combatOnly(env);
      const until = combat.round + f.rounds - 1;
      for (const u of combat.units) {
        if (u.side !== side || getVariant(u.unitId, u.variant).type !== "ranged") continue;
        push(env, { kind: "timed", uid: u.uid, token: { stat: "attack", amount: 1, until, cond: "non-adjacent" } });
        if (f.initiative) push(env, { kind: "timed", uid: u.uid, token: { stat: "initiative", amount: 1, until } });
      }
      return;
    }
    case "nudge": {
      combatOnly(env);
      const to = a.spaces?.[0];
      if (!to) throw new IllegalAction("choose a space");
      push(env, { kind: "move", uid: targetUid(env), to });
      return;
    }
    case "swap":
      combatOnly(env);
      push(env, { kind: "swap", uid: targetUid(env, 0), other: targetUid(env, 1) });
      return;
    case "paralyze": {
      const { combat } = combatOnly(env);
      if (env.ctx?.foe.kind !== "neutral" || combat.round !== 1) throw new IllegalAction("play this card at the start of a Combat with Neutral Units");
      const uid = targetUid(env);
      const u = combat.units.find((x) => x.uid === uid)!;
      if (getVariant(u.unitId, u.variant).tier === "azure") throw new IllegalAction("not on an Azure unit");
      push(env, { kind: "paralyze", uid });
      return;
    }
    case "lowest-init-damage": {
      const { combat, side } = combatOnly(env);
      const foes = combat.units.filter((u) => u.side !== side && u.unitId !== "arrow_tower");
      const init = (u: (typeof foes)[number]) => getVariant(u.unitId, u.variant).initiative + (u.buffs?.initiative ?? 0);
      const low = [...foes].sort((x, y) => init(x) - init(y))[0];
      if (low) push(env, { kind: "damage", uid: low.uid, amount: f.n });
      return;
    }
    case "siege": {
      const { combat } = combatOnly(env);
      if (!combat.walls) throw new IllegalAction("play this card during a siege");
      const cols = f.what === "all" ? combat.walls.filter((w) => !w.destroyed).map((w) => w.col) : f.what === "wall" ? [a.spaces?.[0]?.col ?? -1] : [];
      push(env, { kind: "siege", uid: "", cols, tower: f.what === "tower" });
      return;
    }
    case "undo": {
      const { combat, side } = combatOnly(env);
      const last = combat.lastSpell;
      if (!last || last.side === side) throw new IllegalAction("play this right after an enemy Spell");
      if (f.maxPower !== undefined && (last.cast.power ?? 0) > f.maxPower) throw new IllegalAction(`only a Spell cast with ${f.maxPower} Power or less`);
      if (f.school && last.cast.school !== f.school) throw new IllegalAction("only a Spell from the School of Air Magic");
      if (f.roll2) {
        const rolls = [rollDie(state), rollDie(state)];
        if (!rolls.includes(1)) return; // no "+1": the Spell stands
      }
      env.out.combat.push({ type: "undo-spell", side, by: env.card });
      return;
    }
    case "diplomacy": {
      const ph = state.phase;
      if (ph.type !== "combat-setup" || ph.context.foe.kind !== "neutral" || ph.context.placements.attacker?.length) throw new IllegalAction("play this card when a Combat with Neutral Units begins");
      const foe = ph.context.foe;
      if (foe.difficulty !== env.helpers.level) throw new IllegalAction("only Neutral Units on a Field of your Hero's Level");
      env.out.map.skipCombat = true;
      return;
    }
    case "necro": {
      const i = a.armyIndex;
      const unit = i === undefined ? undefined : p.army[i];
      if (!unit || unit.variant !== "few") throw new IllegalAction("choose a unit to Reinforce");
      const v = getVariant(unit.unitId, "pack");
      if (v.tier && TIERS.indexOf(v.tier) > f.maxTier) throw new IllegalAction("this unit's tier is too high");
      const cost = Math.floor((v.cost?.gold ?? 0) / 2);
      pay(state, p, { gold: cost });
      unit.variant = "pack";
      log(state, { type: "recruit", player: p.id, unitId: unit.unitId, variant: "pack" });
      return;
    }
    case "pathfinding": {
      const hero = state.heroes.find((h) => h.owner === p.id && h.kind === "main");
      if (!hero) return;
      if (f.neutrals) hero.pathfinding = true;
      if (f.blocked) hero.flying = true;
      if (f.mp) gainMp(state, hero, f.mp);
      return;
    }
    case "logistics":
      if (!a.hex) throw new IllegalAction("choose the Field your Hero moves to at the end of your Turn");
      cs().logistics = { ...a.hex };
      return;
    case "wisdom":
      cs().wisdom = { discount: 2, search: f.search };
      return;
    case "scholar": {
      // Up to 2 Statistic cards become 2 different Empowered Statistic cards on top of the Discard Pile.
      const taken: string[] = [];
      for (const pile of [p.discard, p.hand]) {
        for (let i = pile.length - 1; i >= 0 && taken.length < 2; i--) {
          const c = pile[i]!;
          if (c.startsWith("stat:") && !taken.includes(c)) taken.push(pile.splice(i, 1)[0]!);
        }
      }
      (p.removed ??= []).push(...taken);
      p.discard.push(...taken.map((c) => c.replace("stat:", "stat+:")));
      return;
    }
    case "repeat-search": {
      const last = p.cardFx?.lastSearch;
      if (!last) throw new IllegalAction("play this right after a Search");
      env.helpers.queueSearch(last.deck, last.n);
      return;
    }
    case "ignore-negative-morale":
      cs().ignoreNegativeMorale = true;
      return;
    case "if":
      if (f.cond === "sea" ? !env.helpers.isSea : p.discard.length > 0) env.stop = true;
      return;
    case "take-spell-discard": {
      const top = state.decks.spell.discard.pop();
      if (!top) throw new IllegalAction("the Spell Discard Pile is empty");
      p.hand.push(top);
      log(state, { type: "gain-card", player: p.id, card: top, source: "card" });
      return;
    }
    case "recall-played": {
      const s = env.side && env.ctx?.spells?.[env.side];
      const cards = s ? [s.last, ...(s.lastEmpower ?? [])].filter((c): c is string => !!c) : [];
      for (const c of cards) {
        const at = p.discard.lastIndexOf(c);
        if (at >= 0) p.hand.push(p.discard.splice(at, 1)[0]!);
      }
      return;
    }
  }
}

const SPELL_INFO = (id: string) => getSpell(id);
