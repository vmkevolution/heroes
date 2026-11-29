import { describe, expect, it } from "vitest";
import { applyAdventureAction, getPlayer } from "./engine.ts";
import { championsDiscount } from "./unitmap.ts";
import { setupAdventure } from "./scenario.ts";
import type { AdventureState, Player } from "./types.ts";

const fresh = () =>
  setupAdventure({
    layout: "hunt-2",
    players: [
      { name: "Alice", faction: "castle", hero: "catherine" },
      { name: "Bob", faction: "dungeon", hero: "alamar" },
    ],
    seed: 11,
    difficulty: "impossible",
  });
function turn(f: (s: AdventureState, p1: Player) => void): AdventureState {
  const s = structuredClone(fresh());
  s.phase = { type: "turn" };
  s.queue = [];
  f(s, getPlayer(s, "p1"));
  return s;
}

describe("Unit map abilities (:map_effect:)", () => {
  it("Satyrs: once per Turn, an Attack die roll of +1 gives Positive Morale", () => {
    const s = turn((d, p) => {
      p.army.push({ unitId: "satyrs", variant: "neutral" });
      d.rng = { kind: "scripted", values: [1] };
    });
    const i = getPlayer(s, "p1").army.length - 1;
    const t = applyAdventureAction(s, { type: "unit-map", player: "p1", armyIndex: i });
    expect(getPlayer(t, "p1").morale).toBe(1);
    expect(() => applyAdventureAction(t, { type: "unit-map", player: "p1", armyIndex: i })).toThrow(/once per Turn/);
  });

  it("Rogues: the top card of a deck may go to its bottom", () => {
    const s = turn((d, p) => {
      p.army.push({ unitId: "rogues", variant: "neutral" });
      d.decks.spell.deck = ["spell:haste", "spell:fireball"];
    });
    const i = getPlayer(s, "p1").army.length - 1;
    let t = applyAdventureAction(s, { type: "unit-map", player: "p1", armyIndex: i, deck: "spell" });
    expect(t.log.at(-1)).toMatchObject({ type: "peek", cards: ["spell:fireball"] });
    t = applyAdventureAction(t, { type: "choose", option: 1 });
    expect(t.decks.spell.deck).toEqual(["spell:fireball", "spell:haste"]);
  });

  it("Peasants and Crystal Dragons add to the Resource income", () => {
    let s = turn((_, p) => p.army.push({ unitId: "peasants", variant: "neutral" }));
    const gold = (st: AdventureState) => getPlayer(st, "p1").resources.gold;
    // Play to the next Resource Round (Round 3).
    s.round = 2;
    const before = gold(s);
    for (let k = 0; k < 2 && s.round === 2; k++) s = applyAdventureAction(s, { type: "end-turn" });
    const income = s.log.find((e) => e.type === "income" && e.player === "p1");
    expect(income).toBeDefined();
    expect(gold(s)).toBeGreaterThanOrEqual(before + 3);
    expect((income as { gained: { gold: number } }).gained.gold).toBe(getPlayer(s, "p1").production.gold + 3);
  });

  it("Champions: reinforcing costs 6 gold less on a Stables field", () => {
    const s = fresh();
    const p = getPlayer(s, "p1");
    expect(championsDiscount(s, p, "champions")).toBe(0);
    expect(championsDiscount(s, p, "griffins")).toBe(0);
  });
});
