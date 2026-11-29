/**
 * Unit special abilities that change combat resolution (unit cards, rule book p. 37–38).
 *
 * The card texts live in @heroes/data; this table turns the ones that only touch the Combat
 * Board into data the combat engine reads. Keys are `unitId/variant`, or `unitId` for every side
 * of the card. Abilities that touch cards, Resources or the map (draw a card, gain gold…) and
 * those of Stacked Creature Bank units are not listed here yet.
 */
import type { CombatUnit } from "./types.ts";

export interface Ability {
  /** "Ignores Retaliation Attacks." */
  noRetaliation?: boolean;
  /** "This unit can perform an unlimited number of Retaliation Attacks." */
  unlimitedRetaliation?: boolean;
  /** "When attacking X, this unit gains +n Attack." */
  bonusVs?: { unitId: string; n: number };
  /** Several Attack dice: keep the higher one, or apply both. */
  dice?: "high2" | "both2";
  /** Attack die faces rerolled once (automatic: the reroll is never worse). */
  reroll?: number[];
  /** Champions (Pack): may reroll the die when the unit moved this activation (taken on a "−1"). */
  rerollIfMoved?: boolean;
  /** "Add +1 to your Attack die result." */
  dieBonus?: number;
  /** Mummies: ignore the result on the Attack die. */
  ignoreOwnDie?: boolean;
  /** Mummies: "Whenever this unit is attacked, set your opponent's Attack die to −1." */
  forceAttackerDie?: number;
  /** "Decrease the target's Defense by n." */
  defenseCut?: number;
  /** Rust Dragons: on these die faces, the target's Defense drops by n for this attack. */
  defenseCutOnFaces?: { faces: number[]; n: number };
  /** "Ignore the Defense value from the target unit's card." */
  ignoreDefense?: boolean;
  /** Dread Knights (Pack): on these faces, +n more Attack. */
  extraOnFaces?: { faces: number[]; n: number };
  /** Ranged units that ignore the adjacent-target penalty, or every combat penalty (p. 38). */
  noPenalty?: "adjacent" | "all";
  /** The target gains Paralysis when the Attack die shows one of these faces. */
  paralyzeOnFaces?: number[];
  /** After the attack, roll 1 Attack die: on these faces, the effect hits the target. */
  afterRoll?: { faces: number[]; effect: "paralyze" | "damage" | "push" };
  /** Thunderbirds: right after the attack and before any Retaliation, roll: on these faces, 1 damage. */
  beforeRetaliationDamage?: { faces: number[]; n: number };
  /** Gorgons: roll 2 Attack dice after the attack; both showing this face defeat the target. */
  petrify?: number;
  /** Faction cubes left on the target: each of its activations removes one for 1 damage. */
  poison?: number;
  /** Sorceresses: a Weakness token (−n Attack) on the target for 2 Combat Rounds. */
  weakness?: number;
  /** Attack the same target again: when it is not adjacent, when not adjacent and the die showed −1/0, or always (after its Retaliation). */
  attackAgain?: "non-adjacent" | "non-adjacent-low" | "always";
  /** Dragons: also attack the unit in the next space in line, with this Attack value. */
  lineAttack?: number;
  /** Hydras: up to 2 adjacent enemy units; Magic Elementals: every adjacent unit, or every adjacent enemy. */
  multi?: "two-adjacent-enemies" | "all-adjacent" | "all-adjacent-enemies";
  /** Liches: then attack a unit adjacent to the target with this Attack value. */
  chain?: number;
  /** Cerberi: 1 damage to another enemy unit adjacent to this unit. */
  splashSelf?: number;
  /** Magogs: against a non-adjacent target, 1 damage to a unit adjacent to the target. */
  splashTarget?: number;
  /** Ayssids: when the target falls, attack another adjacent unit. */
  afterKillAttack?: boolean;
  /** Nix: never more than n damage from a single attack. */
  maxDamage?: number;
  /** "Once per Combat. When this unit's HP drops to 0, set it to 1 instead." */
  surviveOnce?: boolean;
  /** Activation: remove up to n damage from this unit. */
  regenOnActivation?: number;
  /** Vampires: after the attack, remove up to n damage from this unit. */
  healAfterAttack?: number;
  /** The unit this one retaliates against gains Paralysis; or only on a die face rolled after the Retaliation. */
  retaliationParalyze?: boolean;
  retaliationParalyzeOnFace?: number;
  /** Dread Knights (Few): a unit retaliating against this attack rolls 2 dice and keeps the lower. */
  retaliatorLow2?: boolean;
  /** Dragon Flies: Retaliation Attacks against this unit suffer −n Attack. */
  retaliationMinus?: number;
  /** Dread Knights (Neutral): +n Defense when targeted by a Retaliation Attack. */
  defenseVsRetaliation?: number;
  /** Zombies and Neutral Manticores: +1 Defense when the attacker's die shows one of these faces. */
  defenseOnFaces?: number[];
  /** "This unit ignores Paralysis effects." */
  ignoreParalysis?: boolean;
  /** Halberdiers (Neutral): allied adjacent units count as having a Defense Token. */
  guardAura?: boolean;
  /** Dendroids: enemy units that start their activation adjacent to this unit cannot move. */
  bind?: boolean;
  /** Arch Devils (Pack): may move to any empty space. */
  teleport?: boolean;
  /** Harpies: after attacking, go back to the space the unit moved from. */
  returnAfterAttack?: boolean;
  /** Cyclopes: destroy a Wall or the Gate from anywhere (Ranged). */
  wallBreaker?: boolean;
  /** Enchanters: on activation, remove up to 2 damage from a friendly unit, otherwise +1 Attack. */
  enchant?: boolean;
  /** Faerie Dragons: on activation, 2 damage to an enemy unit (a Spell outside the Spell limit). */
  activationDamage?: number;
  /** Haspids (Few): +n Attack once this unit was flipped from Pack to Few during the Combat. */
  flippedBonus?: number;
  /** Dragon Flies: remove the target's lasting effects played by its own side. */
  dispel?: boolean;
}

const ABILITIES: Record<string, Ability> = {
  "arch_devils/few": { noRetaliation: true },
  "arch_devils/pack": { noRetaliation: true, teleport: true },
  "arch_devils/neutral": { bonusVs: { unitId: "archangels", n: 2 } },
  "archangels/neutral": { bonusVs: { unitId: "arch_devils", n: 2 } },
  ayssids: { afterKillAttack: true },
  "azure_dragons/neutral": { paralyzeOnFaces: [-1] },
  "basilisks/few": { paralyzeOnFaces: [-1] },
  "basilisks/pack": { paralyzeOnFaces: [-1] },
  "basilisks/neutral": { afterRoll: { faces: [0], effect: "paralyze" } },
  "behemoths/few": { defenseCut: 1 },
  "behemoths/pack": { defenseCut: 2 },
  "behemoths/neutral": { defenseCut: 2 },
  "black_dragons/neutral": { lineAttack: 2 },
  cerberi: { noRetaliation: true, splashSelf: 1 },
  "champions/pack": { rerollIfMoved: true },
  "champions/neutral": { dice: "both2", reroll: [-1] },
  "crusaders/neutral": { dice: "high2" },
  cyclopes: { wallBreaker: true },
  dendroids: { bind: true },
  "dragon_flies/few": { dispel: true },
  "dragon_flies/pack": { dispel: true, retaliationMinus: 1 },
  "dragon_flies/neutral": { retaliationMinus: 1 },
  "dragon_flies/dragon-fly-hive": { retaliationMinus: 2 },
  "dread_knights/few": { retaliatorLow2: true },
  "dread_knights/pack": { extraOnFaces: { faces: [0, 1], n: 1 } },
  "dread_knights/neutral": { defenseVsRetaliation: 1 },
  elves: { attackAgain: "non-adjacent-low" },
  "enchanters/neutral": { enchant: true },
  evil_eyes: { noPenalty: "adjacent" },
  "faerie_dragons/neutral": { activationDamage: 2 },
  "gargoyles/neutral": { ignoreParalysis: true },
  "genies/neutral": { bonusVs: { unitId: "efreet", n: 1 } },
  "ghost_dragons/pack": { dieBonus: 1 },
  "ghost_dragons/neutral": { afterRoll: { faces: [0], effect: "push" } },
  "gold_dragons/few": { lineAttack: 2 },
  "gold_dragons/pack": { lineAttack: 3 },
  "gold_dragons/neutral": { lineAttack: 3 },
  "gold_dragons/dragon-utopia": { lineAttack: 3 },
  "gorgons/pack": { petrify: 0 },
  "gorgons/neutral": { petrify: -1 },
  griffins: { unlimitedRetaliation: true },
  "halberdiers/neutral": { guardAura: true },
  "halflings/neutral": { dice: "high2", noPenalty: "all" },
  "harpies/few": { returnAfterAttack: true },
  "harpies/pack": { noRetaliation: true, returnAfterAttack: true },
  "harpies/neutral": { noRetaliation: true, returnAfterAttack: true },
  "haspids/few": { flippedBonus: 2 },
  "haspids/pack": { poison: 2 },
  "haspids/neutral": { poison: 1 },
  "hydras/few": { noRetaliation: true },
  "hydras/pack": { noRetaliation: true, multi: "two-adjacent-enemies" },
  "hydras/neutral": { noRetaliation: true, multi: "two-adjacent-enemies" },
  "leprechaun/neutral": { dice: "high2" },
  liches: { chain: 2 },
  magi: { noPenalty: "all" },
  "magic_elementals/few": { noRetaliation: true, multi: "all-adjacent" },
  "magic_elementals/pack": { noRetaliation: true, multi: "all-adjacent-enemies" },
  magogs: { splashTarget: 1 },
  "manticores/pack": { ignoreDefense: true },
  "manticores/few-alternate": { poison: 1 },
  "manticores/pack-alternate": { poison: 1 },
  "manticores/neutral": { defenseOnFaces: [0, 1] },
  "marksmen/pack": { attackAgain: "non-adjacent" },
  "marksmen/neutral": { attackAgain: "non-adjacent" },
  "medusas/few": { retaliationParalyzeOnFace: 0 },
  "medusas/pack": { noPenalty: "adjacent", retaliationParalyze: true },
  "medusas/neutral": { noPenalty: "adjacent", retaliationParalyze: true },
  "medusas/medusa-stores": { noRetaliation: true },
  "minotaurs/neutral": { reroll: [-1] },
  "mummies/neutral": { ignoreOwnDie: true, forceAttackerDie: -1 },
  nagas: { noRetaliation: true },
  "nix/pack": { maxDamage: 4 },
  "nix/neutral": { maxDamage: 5 },
  "phoenixes/few": { surviveOnce: true },
  "phoenixes/pack": { lineAttack: 2 },
  "phoenixes/neutral": { surviveOnce: true },
  "rust_dragons/neutral": { defenseCutOnFaces: { faces: [-1], n: 2 } },
  "sea_dogs/few": { noPenalty: "adjacent" },
  "sea_dogs/pack": { noRetaliation: true, noPenalty: "adjacent" },
  "sea_dogs/neutral": { noPenalty: "adjacent" },
  "sharpshooters/neutral": { noPenalty: "all" },
  "skeletons/crypt": { surviveOnce: true },
  "sorceresses/pack": { weakness: 1 },
  "sorceresses/neutral": { weakness: 1 },
  sprites: { noRetaliation: true },
  thunderbirds: { beforeRetaliationDamage: { faces: [0, 1], n: 1 } },
  "titans/pack": { noPenalty: "adjacent" },
  "titans/neutral": { noPenalty: "adjacent", bonusVs: { unitId: "black_dragons", n: 2 } },
  troglodytes: { ignoreParalysis: true },
  "trolls/neutral": { regenOnActivation: 3 },
  "unicorns/neutral": { retaliationParalyze: true },
  "vampires/few": { noRetaliation: true },
  "vampires/pack": { noRetaliation: true, healAfterAttack: 2 },
  "vampires/neutral": { noRetaliation: true, healAfterAttack: 2 },
  "vampires/crypt": { healAfterAttack: 99 },
  wolf_raiders: { attackAgain: "always" },
  "wraiths/few": { regenOnActivation: 1 },
  "wraiths/pack": { regenOnActivation: 1 },
  "wraiths/neutral": { regenOnActivation: 2 },
  "wyverns/few": { poison: 1 },
  "wyverns/pack": { poison: 2 },
  "wyverns/neutral": { afterRoll: { faces: [0], effect: "damage" } },
  zealots: { noPenalty: "adjacent" },
  "zombies/few": { defenseOnFaces: [1] },
  "zombies/pack": { defenseOnFaces: [0, 1] },
  "zombies/neutral": { defenseOnFaces: [0, 1] },
  "zombies/crypt": { defenseOnFaces: [1] },
};

/** The combat abilities of a unit's current card side. */
export function abilityOf(u: Pick<CombatUnit, "unitId" | "variant"> & Pick<Partial<CombatUnit>, "fx">): Ability {
  // Disrupting Ray: the unit cannot use its special ability (spell card).
  if (u.fx?.some((f) => f.kind === "disrupted")) return {};
  return ABILITIES[`${u.unitId}/${u.variant}`] ?? ABILITIES[u.unitId] ?? {};
}

export function hasUnlimitedRetaliation(u: CombatUnit): boolean {
  return !!abilityOf(u).unlimitedRetaliation;
}

/** Zombies (and Neutral Manticores): +1 Defense on some faces of the attacker's die. */
export function defenseBonusFromAttackRoll(target: CombatUnit, roll: number): number {
  return abilityOf(target).defenseOnFaces?.includes(roll) ? 1 : 0;
}

/** Every unit side the table covers (for tests and the interface). */
export const AUTOMATED_UNIT_ABILITIES = Object.keys(ABILITIES);
