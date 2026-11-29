import { describe, expect, it } from "vitest";
import { activeUnit } from "../combat/engine.ts";
import { cardInfo } from "./cards.ts";
import { applyAdventureAction, getPlayer } from "./engine.ts";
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
const card = (handIndex: number, option: number, more: Partial<Extract<AdventureAction, { type: "play-card" }>> = {}): AdventureAction => ({
  type: "play-card",
  player: "p1",
  handIndex,
  option,
  ...more,
});

/** A Neutral Combat with one bronze unit, waiting for one of p1's activations. */
function inCombat(hand: string[]): AdventureState {
  let s = edit(fresh(), (d) => {
    getPlayer(d, "p1").hand = hand;
    d.phase = {
      type: "combat-setup",
      context: {
        attackerHero: "p1-main",
        foe: { kind: "neutral", hex: { q: 50, r: 50 }, difficulty: 1, units: [{ unitId: "boars", tier: "bronze", variant: "neutral", card: false }] },
        picks: {},
        placements: {},
      },
      side: "attacker",
    };
  });
  const army = getPlayer(s, "p1").army;
  s = play(s, { type: "combat-setup", picks: army.slice(0, 2).map((_, i) => ({ armyIndex: i, line: "front" as const })) });
  const combat = () => (s.phase.type === "combat" ? s.phase.combat : null)!;
  while (activeUnit(combat())?.side !== "attacker") s = play(s, { type: "combat", action: { type: "end-activation", uid: activeUnit(combat())!.uid } });
  return s;
}

describe("Ability and Artifact effects (cards, p. 22–28)", () => {
  it("every Ability and Artifact option the engine resolves is marked automated", () => {
    expect(cardInfo("artifact:golden_bow").options.every((o) => o.effects)).toBe(true);
    expect(cardInfo("ability:archery").options.every((o) => o.effects)).toBe(true);
  });

  it("\"Remove this card, then gain 6 gold\"", () => {
    const s = withHand("artifact:endless_bag_of_gold");
    const gold = getPlayer(s, "p1").resources.gold;
    const t = play(s, card(0, 1));
    expect(getPlayer(t, "p1").resources.gold).toBe(gold + 6);
    expect(getPlayer(t, "p1").removed).toContain("artifact:endless_bag_of_gold");
    expect(getPlayer(t, "p1").discard).not.toContain("artifact:endless_bag_of_gold");
  });

  it("discard costs are checked: the Everflowing Crystal Cloak needs exactly 3 cards", () => {
    const s = withHand("artifact:everflowing_crystal_cloak", "stat:attack", "stat:defense", "stat:power");
    expect(() => play(s, card(0, 0, { discard: [1, 2] }))).toThrow(/discard 3/);
    const t = play(s, card(0, 0, { discard: [1, 2, 3] }));
    expect(getPlayer(t, "p1").resources.valuables).toBe(getPlayer(s, "p1").resources.valuables + 2);
    expect(getPlayer(t, "p1").hand).toEqual([]);
  });

  it("an Orb gives +5 Power to a Spell of its School and is Removed", () => {
    const s = inCombat(["spell:implosion", "artifact:orb_of_silt"]);
    const boar = (s.phase.type === "combat" ? s.phase.combat : null)!.units.find((u) => u.side === "defender")!;
    const t = play(s, card(0, 2, { target: boar.uid, empower: [{ handIndex: 1, option: 1 }] }));
    expect(getPlayer(t, "p1").removed).toContain("artifact:orb_of_silt");
    expect(t.log.some((e) => e.type === "combat-end") || (t.phase.type === "combat" && !t.phase.combat.units.some((u) => u.uid === boar.uid))).toBe(true);
  });

  it("a Tome casts one Spell of its School without paying Power", () => {
    let s = inCombat(["artifact:tome_of_earth", "spell:implosion"]);
    s = play(s, card(0, 1));
    const boar = (s.phase.type === "combat" ? s.phase.combat : null)!.units.find((u) => u.side === "defender")!;
    const t = play(s, card(0, 2, { target: boar.uid }));
    expect(t.log.some((e) => e.type === "play-card" && e.card === "spell:implosion")).toBe(true);
  });

  it("Legion artifacts take gold off the next recruit", () => {
    let s = withHand("artifact:legs_of_legion");
    s = play(s, card(0, 0));
    expect(getPlayer(s, "p1").cardFx?.discount).toBe(4);
  });

  it("Scholar (Expert) turns Statistic cards into Empowered ones on the Discard Pile", () => {
    const s = edit(withHand("ability:scholar"), (d) => {
      const p = getPlayer(d, "p1");
      p.discard = ["stat:attack", "stat:defense"];
      p.expertUsed = -1;
    });
    const t = play(s, card(0, 1));
    expect(getPlayer(t, "p1").discard).toEqual(expect.arrayContaining(["stat+:attack", "stat+:defense"]));
  });

  it("Torso of Legion offers 1 valuable or 2 building materials", () => {
    const s = play(withHand("artifact:torso_of_legion"), card(0, 1));
    expect(s.phase.type).toBe("choice");
    const t = play(s, { type: "choose", option: 1 });
    expect(getPlayer(t, "p1").resources.buildingMaterials).toBe(getPlayer(s, "p1").resources.buildingMaterials + 2);
  });

  it("Golden Bow lets your Ranged units shoot without penalty for the Combat", () => {
    const s = inCombat(["artifact:golden_bow"]);
    const t = play(s, card(0, 0));
    expect(t.phase.type === "combat" && t.phase.combat.flags?.noPenalty).toEqual(["attacker"]);
  });

  it("Tactics switches two of your units", () => {
    const s = inCombat(["ability:tactics"]);
    const c = (s.phase.type === "combat" ? s.phase.combat : null)!;
    const mine = c.units.filter((u) => u.side === "attacker");
    expect(mine.length).toBe(2);
    const t = play(s, card(0, 0, { targets: [mine[0]!.uid, mine[1]!.uid] }));
    expect(t.phase.type === "combat" && t.phase.combat.units.find((u) => u.uid === mine[0]!.uid)!.pos).toEqual(mine[1]!.pos);
  });
});
