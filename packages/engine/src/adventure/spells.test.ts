import { describe, expect, it } from "vitest";
import { applyAdventureAction, fieldAt, getHero, getPlayer, legalMoves, marksAt, tileHexes } from "./engine.ts";
import { hexKey } from "./hex.ts";
import { setupAdventure } from "./scenario.ts";
import type { AdventureAction, AdventureState } from "./types.ts";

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
const play = (s: AdventureState, ...actions: AdventureAction[]) => actions.reduce(applyAdventureAction, s);
function edit(s: AdventureState, f: (draft: AdventureState) => void): AdventureState {
  const next = structuredClone(s);
  f(next);
  return next;
}
const withHand = (...cards: string[]) => edit(fresh(), (d) => void (getPlayer(d, "p1").hand = cards));

describe("Map Spells (spell cards)", () => {
  it("View Air gives the resource of the Power paid", () => {
    const s = withHand("spell:view_air");
    const gold = getPlayer(s, "p1").resources.gold;
    expect(getPlayer(play(s, { type: "play-card", player: "p1", handIndex: 0, option: 0 }), "p1").resources.gold).toBe(gold + 3);
  });

  it("Dimension Door moves the Hero without spending Movement Points", () => {
    const s = withHand("spell:dimension_door");
    const hero = getHero(s, "p1-main");
    const to = legalMoves(s, hero.id)[0]!;
    const t = play(s, { type: "play-card", player: "p1", handIndex: 0, option: 0, hex: to });
    expect(getHero(t, hero.id).pos).toEqual(to);
    expect(getHero(t, hero.id).mp).toBe(hero.mp);
    expect(() => play(s, { type: "play-card", player: "p1", handIndex: 0, option: 0, hex: { q: hero.pos.q + 5, r: hero.pos.r } })).toThrow(/Field/);
  });

  it("Fly lets the Hero cross blocked Fields this Turn, and Town Portal needs a Town you control", () => {
    const s = withHand("spell:fly", "spell:town_portal");
    const t = play(s, { type: "play-card", player: "p1", handIndex: 0, option: 0 });
    expect(getHero(t, "p1-main").flying).toBe(true);
    expect(() => play(s, { type: "play-card", player: "p1", handIndex: 1, option: 0, hex: { q: 99, r: 99 } })).toThrow(/Town/);
  });

  it("View Earth takes over an enemy Mine nearby", () => {
    let s = withHand("spell:view_earth");
    const mine = s.tiles.flatMap((t) => tileHexes(t)).find((h) => fieldAt(s, h)?.field.location === "mine")!;
    s = edit(s, (d) => {
      d.marks[hexKey(mine)] = { ...marksAt(d, mine), flag: "p2", everFlagged: true };
      getHero(d, "p1-main").pos = { ...mine };
    });
    const t = play(s, { type: "play-card", player: "p1", handIndex: 0, option: 0, hex: mine });
    expect(marksAt(t, mine).flag).toBe("p1");
  });
});
