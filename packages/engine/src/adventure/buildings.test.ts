import { describe, expect, it } from "vitest";
import { onSpecialBuilt, recruitPay, specialRoundEffects } from "./buildings.ts";
import { applyAdventureAction, getPlayer } from "./engine.ts";
import { setupAdventure } from "./scenario.ts";
import type { AdventureAction, AdventureState, Player } from "./types.ts";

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
function edit(s: AdventureState, f: (draft: AdventureState, p1: Player) => void): AdventureState {
  const next = structuredClone(s);
  f(next, getPlayer(next, "p1"));
  return next;
}
const built = (faction: Player["faction"], ...slots: ("special_1" | "special_2")[]) =>
  edit(fresh(), (_, p) => {
    p.faction = faction;
    p.town.buildings.push(...slots);
  });

describe("Faction special buildings (Town Boards)", () => {
  it("Castle — Brotherhood of the Sword: Positive Morale each Resource Round", () => {
    const s = built("castle", "special_1");
    specialRoundEffects(s, true);
    expect(getPlayer(s, "p1").morale).toBe(1);
  });

  it("Castle — Blacksmith: Remove an Artifact for 4 gold, once per Turn", () => {
    const s = edit(built("castle", "special_2"), (_, p) => void (p.hand = ["artifact:centaurs_axe", "artifact:golden_bow"]));
    const gold = getPlayer(s, "p1").resources.gold;
    const t = play(s, { type: "town-special", player: "p1", slot: "special_2", option: 0, handIndex: 0 });
    expect(getPlayer(t, "p1").resources.gold).toBe(gold + 4);
    expect(getPlayer(t, "p1").removed).toContain("artifact:centaurs_axe");
    expect(() => play(t, { type: "town-special", player: "p1", slot: "special_2", option: 0, handIndex: 0 })).toThrow(/already/);
  });

  it("Fortress — Cage of Warlords: a cube when built and each Resource Round, at most 2", () => {
    const s = built("fortress", "special_2");
    const p = getPlayer(s, "p1");
    onSpecialBuilt(s, p, "special_2");
    specialRoundEffects(s, true);
    specialRoundEffects(s, true);
    expect(p.town.cubes).toBe(2);
  });

  it("Stronghold — Freelancer's Guild: Building Materials and Valuables pay like gold", () => {
    const s = built("stronghold", "special_2");
    const p = getPlayer(s, "p1");
    p.resources = { gold: 2, buildingMaterials: 3, valuables: 1 };
    recruitPay(s, p, { gold: 5 });
    expect(p.resources).toEqual({ gold: 0, buildingMaterials: 0, valuables: 1 });
  });

  it("Conflux — Garden of Life: free Sprites each Round, then reinforced", () => {
    const s = built("conflux", "special_2");
    specialRoundEffects(s, false);
    expect(getPlayer(s, "p1").army.find((u) => u.unitId === "sprites")?.variant).toBe("few");
    specialRoundEffects(s, true);
    expect(getPlayer(s, "p1").army.find((u) => u.unitId === "sprites")?.variant).toBe("pack");
  });

  it("Rampart — Mystic Pond: a Resource die each Resource Round", () => {
    const s = built("rampart", "special_1");
    const before = { ...getPlayer(s, "p1").resources };
    specialRoundEffects(s, true);
    const after = getPlayer(s, "p1").resources;
    expect(after.gold + after.buildingMaterials + after.valuables).toBeGreaterThan(before.gold + before.buildingMaterials + before.valuables);
  });

  it("Cove — Thieves' Guild: one of the top 2 cards goes to the Discard Pile", () => {
    const s = edit(built("cove", "special_1"), (d) => void (d.decks.spell.deck = ["spell:bless", "spell:curse", "spell:haste"]));
    const t = play(s, { type: "town-special", player: "p1", slot: "special_1", option: 0, deck: "spell" });
    expect(t.phase.type).toBe("choice");
    const u = play(t, { type: "choose", option: 0 });
    expect(u.decks.spell.discard.at(-1)).toBe("spell:haste");
    expect(u.decks.spell.deck).toEqual(["spell:bless", "spell:curse"]);
  });
});
