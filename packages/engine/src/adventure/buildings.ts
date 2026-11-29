/**
 * Faction special buildings (Town Boards, p. 30; building texts from the wiki).
 *
 * Round effects run from `specialRoundEffects` (adventure/engine.ts startRound). Effects a player
 * chooses to use go through the `town-special` action; the ones used in Combat (Cage of
 * Warlords, Hall of Valhalla) return combat actions for the engine to apply.
 */
import { getSpell, getVariant, TIERS, type BuildingSlot, type School } from "@heroes/data";
import { IllegalAction } from "../combat/engine.ts";
import type { CombatAction, Side } from "../combat/types.ts";
import { nextInt } from "../rng.ts";
import { cardSide, drawCards, gainCard, mainHero, queueFirst } from "./cardplay.ts";
import { changeMorale, fieldAt, gain, getPlayer, log, pay } from "./core.ts";
import { sameHex } from "./hex.ts";
import { rollResourceDie, shuffle } from "./dice.ts";
import type { AdventureAction, AdventureState, Op, Player } from "./types.ts";

export type SpecialSlot = "special_1" | "special_2";
type SpecialAction = Extract<AdventureAction, { type: "town-special" }>;

const has = (p: Player, slot: SpecialSlot) => p.town.buildings.includes(slot as BuildingSlot);
const key = (p: Player, faction: string, slot: SpecialSlot) => p.faction === faction && has(p, slot);

/** Faction cubes on Cage of Warlords (Fortress, max 2) and Brimstone Stormclouds (Inferno, max 3). */
function addCube(p: Player, max: number) {
  p.town.cubes = Math.min(max, (p.town.cubes ?? 0) + 1);
}

/** "When built": the first faction cube. */
export function onSpecialBuilt(state: AdventureState, p: Player, slot: BuildingSlot) {
  if (p.faction === "fortress" && slot === "special_2") addCube(p, 2);
  if (p.faction === "inferno" && slot === "special_2") addCube(p, 3);
  if (slot.startsWith("special")) log(state, { type: "building-effect", player: p.id, slot });
}

/** Building effects at the beginning of a Resource or Astrologers' Round. */
export function specialRoundEffects(state: AdventureState, resourceRound: boolean) {
  for (const p of state.players) {
    if (p.eliminated) continue;
    if (resourceRound) {
      if (key(p, "castle", "special_1")) changeMorale(state, p, +1); // Brotherhood of the Sword
      if (key(p, "rampart", "special_1")) {
        // Mystic Pond: roll 1 Resource die.
        const [face, rng] = rollResourceDie(state.rng);
        state.rng = rng;
        log(state, { type: "dice", die: "resource", faces: [face] });
        gain(state, p.id, { [face.resource]: face.amount });
      }
      if (key(p, "fortress", "special_1")) {
        // Blood Obelisk: Search (4) your Discard Pile.
        const top = [...new Set(p.discard.slice(-4))];
        if (top.length > 0) state.queue.push({ kind: "choice", player: p.id, source: "blood_obelisk", options: [...top.map((card): Op => ({ op: "take", card, from: "own-discard" })), { op: "none" }] });
      }
      if (key(p, "fortress", "special_2")) addCube(p, 2); // Cage of Warlords
    } else {
      if (key(p, "inferno", "special_2")) addCube(p, 3); // Brimstone Stormclouds
      if (key(p, "tower", "special_2")) {
        // Wall of Knowledge: a Knowledge or Power Statistic card back from the Discard Pile.
        const options: Op[] = ["stat:knowledge", "stat:power"].filter((c) => p.discard.includes(c)).map((card) => ({ op: "take", card, from: "own-discard" }));
        if (options.length > 0) state.queue.push({ kind: "choice", player: p.id, source: "wall_of_knowledge", options: [...options, { op: "none" }] });
      }
      if (key(p, "rampart", "special_2")) {
        // Saplings: Reinforce a bronze or silver unit for half its gold cost.
        const options: Op[] = p.army.flatMap((u, armyIndex): Op[] => {
          const v = getVariant(u.unitId, "pack");
          if (u.variant !== "few" || !v.tier || TIERS.indexOf(v.tier) > 1) return [];
          return [{ op: "reinforce", armyIndex, cost: Math.floor((v.cost?.gold ?? 0) / 2) }];
        });
        if (options.length > 0) state.queue.push({ kind: "choice", player: p.id, source: "saplings", options: [...options, { op: "none" }] });
      }
      if (key(p, "cove", "special_2")) (p.cardFx ??= {}).reinforceDiscount = 3; // Pub
    }
    if (key(p, "conflux", "special_2")) gardenOfLife(state, p);
  }
}

/** Garden of Life: Recruit or Reinforce Sprites for free at the beginning of each Round. */
function gardenOfLife(state: AdventureState, p: Player) {
  const sprites = p.army.find((u) => u.unitId === "sprites");
  if (sprites && sprites.variant === "few") sprites.variant = "pack";
  else if (!sprites) p.army.push({ unitId: "sprites", variant: "few" });
  else return;
  log(state, { type: "recruit", player: p.id, unitId: "sprites", variant: sprites ? "pack" : "few" });
}

/** Stronghold Freelancer's Guild: 1 gold after a win against Neutral Units. */
export function freelancerWin(state: AdventureState, p: Player) {
  if (key(p, "stronghold", "special_2")) gain(state, p.id, { gold: 1 });
}

/** Freelancer's Guild: Building Materials and Valuables pay like gold when recruiting. */
export function recruitPay(state: AdventureState, p: Player, cost: { gold?: number; buildingMaterials?: number; valuables?: number }) {
  if (!key(p, "stronghold", "special_2") || (cost.gold ?? 0) <= p.resources.gold) {
    pay(state, p, cost);
    return;
  }
  let missing = (cost.gold ?? 0) - p.resources.gold;
  const bm = Math.min(missing, p.resources.buildingMaterials - (cost.buildingMaterials ?? 0));
  missing -= Math.max(0, bm);
  const val = Math.min(missing, p.resources.valuables - (cost.valuables ?? 0));
  missing -= Math.max(0, val);
  if (missing > 0) throw new IllegalAction("not enough gold");
  pay(state, p, {
    gold: p.resources.gold,
    buildingMaterials: (cost.buildingMaterials ?? 0) + Math.max(0, bm),
    valuables: (cost.valuables ?? 0) + Math.max(0, val),
  });
}

/** What each special building lets its owner do with the `town-special` action, by option. */
export const SPECIAL_USES: Record<string, { options: number; when: "turn" | "round" | "combat"; combat?: number[] }> = {
  "castle:special_2": { options: 2, when: "turn" },
  "tower:special_1": { options: 2, when: "turn" },
  "dungeon:special_1": { options: 3, when: "turn" },
  "dungeon:special_2": { options: 1, when: "turn" },
  "necropolis:special_1": { options: 2, when: "turn" },
  "necropolis:special_2": { options: 2, when: "turn", combat: [1] },
  "inferno:special_1": { options: 2, when: "turn" },
  "conflux:special_1": { options: 1, when: "round" },
  "cove:special_1": { options: 1, when: "turn" },
  "fortress:special_2": { options: 2, when: "combat", combat: [0, 1] },
  "stronghold:special_1": { options: 1, when: "round", combat: [0] },
};

export function useSpecial(state: AdventureState, a: SpecialAction): CombatAction[] {
  const p = getPlayer(state, a.player);
  if (!has(p, a.slot)) throw new IllegalAction("build it first");
  const id = `${p.faction}:${a.slot}`;
  const use = SPECIAL_USES[id];
  if (!use || a.option < 0 || a.option >= use.options) throw new IllegalAction("this building works by itself");
  const ph = state.phase;
  const inCombat = use.combat?.includes(a.option) ?? false;
  if (inCombat) {
    if (ph.type !== "combat" && !(ph.type === "combat-setup" && id === "necropolis:special_2")) throw new IllegalAction("use this during Combat");
  } else if (ph.type !== "turn" || state.players[state.current]!.id !== p.id) throw new IllegalAction("use this during your Turn");
  // Once per Turn ("During your turn, choose one") or once per Round.
  const stamp = use.when === "round" ? `r${state.round}` : `t${state.round}:${state.current}`;
  if (use.when !== "combat") {
    if (p.town.specialUsed?.[a.slot] === stamp) throw new IllegalAction("already used");
    (p.town.specialUsed ??= {})[a.slot] = stamp;
  }
  const out: CombatAction[] = [];
  const hand = (filter?: (c: string) => boolean) => {
    const i = a.handIndex;
    const c = i === undefined ? undefined : p.hand[i];
    if (!c || (filter && !filter(c))) throw new IllegalAction("choose a card from your hand");
    return p.hand.splice(i!, 1)[0]!;
  };
  const removeArtifact = (gold: number) => {
    const c = hand((x) => x.startsWith("artifact:"));
    (p.removed ??= []).push(c);
    log(state, { type: "remove-card", player: p.id, card: c });
    gain(state, p.id, { gold });
  };
  const searchArtifacts = (gold: number) => {
    pay(state, p, { gold });
    queueFirst(state, { kind: "search", player: p.id, deck: "artifact", n: 2, source: "building" });
  };
  switch (id) {
    case "castle:special_2": // Blacksmith
      if (a.option === 0) removeArtifact(4);
      else searchArtifacts(6);
      break;
    case "tower:special_1": // Artifact Merchants
      if (a.option === 0) searchArtifacts(7);
      else removeArtifact(2);
      break;
    case "dungeon:special_1": {
      // Portal of Summoning: a Neutral Unit of a tier whose Dwelling you have, for its Recruitment cost.
      const tier = TIERS[a.option]!;
      if (!p.town.buildings.includes(`dwelling_${tier}` as BuildingSlot)) throw new IllegalAction("you need that Dwelling");
      const pile = state.neutralDecks[tier];
      if (!pile) throw new IllegalAction("no Neutral Units of that tier");
      if (pile.deck.length === 0) {
        pile.deck = pile.discard;
        pile.discard = [];
        state.rng = shuffle(pile.deck, state.rng);
      }
      const unitId = pile.deck.shift();
      if (!unitId) throw new IllegalAction("no Neutral Units of that tier");
      const v = getVariant(unitId, "neutral");
      pay(state, p, { gold: v.cost?.gold ?? 0, buildingMaterials: v.cost?.buildingMaterials ?? 0, valuables: v.cost?.valuables ?? 0 });
      p.army.push({ unitId, variant: "neutral" });
      log(state, { type: "recruit", player: p.id, unitId, variant: "neutral" });
      break;
    }
    case "dungeon:special_2": {
      // Mana Vortex: discard 1 card, shuffle the Discard Pile into the deck, then Search (3) it.
      p.discard.push(hand());
      p.deck.push(...p.discard.splice(0));
      state.rng = shuffle(p.deck, state.rng);
      const top = p.deck.splice(-3);
      p.discard.push(...top);
      if (top.length > 0) queueFirst(state, { kind: "choice", player: p.id, source: "mana_vortex", options: [...new Set(top)].map((card) => ({ op: "take", card, from: "own-discard" })) });
      break;
    }
    case "necropolis:special_1": // Necromancy Amplifier
      if (a.option === 0) {
        const pile = state.decks.ability;
        const at = pile.deck.findIndex((c) => c === "ability:necromancy");
        if (at < 0) throw new IllegalAction("no Necromancy card left in the Ability deck");
        gainCard(state, p, pile.deck.splice(at, 1)[0]!, "building");
        state.rng = shuffle(pile.deck, state.rng);
      } else {
        let at = -1;
        p.discard.forEach((c, i) => c.startsWith("specialty:") && (at = i));
        if (at < 0) throw new IllegalAction("no Specialty card in your Discard Pile");
        p.hand.push(p.discard.splice(at, 1)[0]!);
      }
      break;
    case "necropolis:special_2": // Cover of Darkness
      if (a.option === 0) {
        const idx = [...new Set(a.discard ?? [])].sort((x, y) => y - x);
        if (idx.length === 0 || idx.length > 2 || idx.some((i) => !p.hand[i])) throw new IllegalAction("discard 1 or 2 cards");
        for (const i of idx) p.discard.push(p.hand.splice(i, 1)[0]!);
        drawCards(state, p, idx.length);
      } else {
        const ctx = ph.type === "combat" || ph.type === "combat-setup" ? ph.context : null;
        if (!ctx || ctx.foe.kind !== "hero" || (ph.type === "combat" && ph.combat.round !== 1)) throw new IllegalAction("at the beginning of Combat with an enemy Hero");
        const stamp2 = `c${state.log.length}:${ctx.attackerHero}`;
        if (ctx.rules?.coverUsed) throw new IllegalAction("already used");
        (ctx.rules ??= {}).coverUsed = stamp2;
        const enemy = enemyOf(state, p, ctx);
        if (enemy && enemy.hand.length > 0) {
          const [i, rng] = nextInt(state.rng, enemy.hand.length);
          state.rng = rng;
          enemy.discard.push(enemy.hand.splice(i, 1)[0]!);
          log(state, { type: "discard", player: enemy.id, n: 1 });
        }
      }
      break;
    case "inferno:special_1": // Castle Gate
      if (a.option === 0) {
        const enemy = a.target ? getPlayer(state, a.target) : undefined;
        if (!enemy || enemy === p) throw new IllegalAction("choose an opponent");
        pay(state, p, { gold: 3 });
        if (enemy.hand.length > 0) {
          const [i, rng] = nextInt(state.rng, enemy.hand.length);
          state.rng = rng;
          enemy.discard.push(enemy.hand.splice(i, 1)[0]!);
          log(state, { type: "discard", player: enemy.id, n: 1 });
        }
      } else {
        const hero = mainHero(state, p.id);
        const base = (h: { q: number; r: number }) => {
          const loc = fieldAt(state, h)?.field.location;
          return (loc === "town" || loc === "settlement" || loc === "random_town") && state.marks[`${h.q},${h.r}`]?.flag === p.id;
        };
        if (!hero || !base(hero.pos)) throw new IllegalAction("your Hero must stand in a Town or Settlement you control");
        if (!a.hex || !base(a.hex) || sameHex(a.hex, hero.pos) || state.heroes.some((h) => sameHex(h.pos, a.hex!))) throw new IllegalAction("choose another Town or Settlement you control");
        hero.pos = { ...a.hex };
        hero.lastVisited = { ...a.hex };
        log(state, { type: "move", heroId: hero.id, to: hero.pos });
      }
      break;
    case "conflux:special_1": {
      // Magic University: instead of Searching, dig the Spell deck for a School (the others are discarded).
      const school = (a.school ?? "fire") as School;
      const pile = state.decks.spell;
      for (let i = pile.deck.length - 1; i >= 0; i--) {
        const c = pile.deck.pop()!;
        if (c.startsWith("spell:") && findSchool(c) === school) {
          gainCard(state, p, c, "building");
          break;
        }
        pile.discard.push(c);
      }
      break;
    }
    case "cove:special_1": {
      // Thieves' Guild: the top 2 cards of a deck; one goes to its Discard Pile, the other back on top.
      const deck = a.deck ?? "spell";
      const cards = deck === "ability" || deck === "artifact" || deck === "spell" ? state.decks[deck].deck.slice(-2) : getPlayer(state, deck).deck.slice(-2);
      if (cards.length === 0) throw new IllegalAction("that deck is empty");
      log(state, { type: "peek", player: p.id, deck, cards: [...cards].reverse() });
      queueFirst(state, { kind: "choice", player: p.id, source: "thieves_guild", options: cards.map((_, i): Op => ({ op: "thieves", deck, fromTop: i })) });
      break;
    }
    case "fortress:special_2": {
      // Cage of Warlords: remove cubes for +1 Attack or Defense each.
      const side = combatSide(state, p);
      const n = Math.min(a.count ?? 1, p.town.cubes ?? 0);
      if (n < 1) throw new IllegalAction("no faction cube on the Cage of Warlords");
      p.town.cubes! -= n;
      out.push({ type: "modify", side, stat: a.option === 0 ? "attack" : "defense", amount: n, source: "Cage of Warlords" });
      break;
    }
    case "stronghold:special_1": // Hall of Valhalla: +1 Attack to a single attack, once per Round.
      out.push({ type: "modify", side: combatSide(state, p), stat: "attack", amount: 1, source: "Hall of Valhalla" });
      break;
  }
  return out;
}

function combatSide(state: AdventureState, p: Player): Side {
  const ph = state.phase;
  if (ph.type !== "combat") throw new IllegalAction("use this during Combat");
  const side = cardSide(state, ph.context, p.id);
  if (!side) throw new IllegalAction("only for a Combat with your Main Hero");
  return side;
}

function enemyOf(state: AdventureState, p: Player, ctx: { attackerHero: string; foe: { kind: string; heroId?: string } }): Player | undefined {
  const attacker = state.heroes.find((h) => h.id === ctx.attackerHero)?.owner;
  const defender = ctx.foe.kind === "hero" ? state.heroes.find((h) => h.id === ctx.foe.heroId)?.owner : undefined;
  const other = attacker === p.id ? defender : attacker;
  return other ? getPlayer(state, other) : undefined;
}

const findSchool = (card: string) => getSpell(card.slice("spell:".length)).school;

/** Brimstone Stormclouds: +1 Power to a Spell for one faction cube. */
export function brimstonePower(p: Player): number {
  if (!key(p, "inferno", "special_2") || (p.town.cubes ?? 0) < 1) throw new IllegalAction("no faction cube on the Brimstone Stormclouds");
  p.town.cubes! -= 1;
  return 1;
}
