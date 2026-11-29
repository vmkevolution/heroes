/**
 * Unit abilities used on the adventure map (:map_effect: on Neutral unit cards gained by effects, and
 * the Champions' Stables discount). Combat abilities live in combat/abilities.ts.
 */
import type { Resource } from "@heroes/data";
import { IllegalAction } from "../combat/engine.ts";
import { rollAttackDie } from "../rng.ts";
import { changeMorale, currentPlayer, fieldAt, log } from "./core.ts";
import { queueFirst } from "./cardplay.ts";
import { areAdjacent, sameHex } from "./hex.ts";
import { categoryOf } from "./locations.ts";
import type { AdventureAction, AdventureState, Player } from "./types.ts";

/** "At the beginning of each Resource round, gain …" (Peasants, Crystal Dragons). */
export const UNIT_INCOME: Record<string, Partial<Record<Resource, number>>> = {
  peasants: { gold: 3 },
  crystal_dragons: { valuables: 2 },
};

/** Map abilities a player uses on their Turn, once per Turn. */
export const UNIT_MAP_ABILITIES = ["satyrs", "rogues", "nomads"] as const;

/** Champions (Few): reinforcing costs 6 gold less while the player's Hero stands on a Stables field. */
export function championsDiscount(state: AdventureState, p: Player, unitId: string): number {
  if (unitId !== "champions") return 0;
  const onStables = state.heroes.some((h) => h.owner === p.id && fieldAt(state, h.pos)?.field.location === "stables");
  return onStables ? 6 : 0;
}

export function useUnitMap(state: AdventureState, a: Extract<AdventureAction, { type: "unit-map" }>) {
  if (state.phase.type !== "turn") throw new IllegalAction("finish the current step first");
  const p = currentPlayer(state);
  if (p.id !== a.player) throw new IllegalAction("use it on your own Turn");
  const unit = p.army[a.armyIndex];
  if (!unit || !(UNIT_MAP_ABILITIES as readonly string[]).includes(unit.unitId)) throw new IllegalAction("this unit has no map ability");
  const fx = (p.cardFx ??= {});
  const key = `${unit.unitId}@${state.round}`;
  fx.unitUsed = (fx.unitUsed ?? []).filter((k) => k.endsWith(`@${state.round}`));
  if (fx.unitUsed.includes(key)) throw new IllegalAction("once per Turn");
  switch (unit.unitId) {
    case "satyrs": {
      // Roll an Attack die: on a "+1", gain Positive Morale.
      const [die, rng] = rollAttackDie(state.rng);
      state.rng = rng;
      log(state, { type: "dice", die: "attack", faces: [die] });
      if (die === 1) changeMorale(state, p, +1);
      break;
    }
    case "rogues": {
      // Look at the top card of any deck, then put it back on top or at the bottom.
      const deck = a.deck ?? "spell";
      const cards = deck === "ability" || deck === "artifact" || deck === "spell" ? state.decks[deck].deck : state.players.find((x) => x.id === deck)?.deck;
      if (!cards || cards.length === 0) throw new IllegalAction("that deck is empty");
      log(state, { type: "peek", player: p.id, deck, cards: [cards[cards.length - 1]!] });
      queueFirst(state, { kind: "choice", player: p.id, source: "rogues", options: [{ op: "none" }, { op: "to-bottom", deck }] });
      break;
    }
    case "nomads": {
      // At the end of the Turn, the Hero moves to an adjacent empty field (resolved like Logistics).
      const hero = state.heroes.find((h) => h.owner === p.id && h.kind === "main");
      const f = a.hex && fieldAt(state, a.hex);
      if (!hero || !a.hex || !f || !areAdjacent(hero.pos, a.hex) || categoryOf(f.field.location) !== "empty" || state.heroes.some((h) => sameHex(h.pos, a.hex!))) {
        throw new IllegalAction("choose an adjacent empty field");
      }
      fx.logistics = { ...a.hex };
      break;
    }
  }
  fx.unitUsed.push(key);
}
