import { describe, expect, it } from "vitest";
import { astroSchoolPower, drawAstrologers } from "./astrologers.ts";
import { flushQueue, handLimitOf } from "./cardplay.ts";
import { applyAdventureAction, getPlayer, legalMoves } from "./engine.ts";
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

/** Draws `card` as the next Astrologers Proclaim card (p. 15), after the first Astrologers' Round. */
function draw(card: string, f?: (s: AdventureState, p1: Player) => void): AdventureState {
  const s = structuredClone(fresh());
  f?.(s, getPlayer(s, "p1"));
  s.astrologers.deck = [card];
  s.astrologers.drawn = 1;
  drawAstrologers(s);
  return s;
}

describe("Astrologers Proclaim (p. 15)", () => {
  it("Destruction: a Permanent card is Removed for 5 gold", () => {
    const s = draw("destruction", (_, p) => void (p.permanent = "ability:logistics"));
    const p = getPlayer(s, "p1");
    expect(p.permanent).toBeNull();
    expect(p.removed).toContain("ability:logistics");
    expect(p.resources.gold).toBe(getPlayer(fresh(), "p1").resources.gold + 5);
  });

  it("Big Cleanup: the hand is discarded and as many cards are drawn", () => {
    const before = getPlayer(fresh(), "p1").hand;
    const s = draw("big_cleanup");
    const p = getPlayer(s, "p1");
    expect(p.hand).toHaveLength(before.length);
    expect(p.discard).toEqual(expect.arrayContaining(before));
  });

  it("Annoying Lizard: Artifacts and Spells in hand are shuffled back and replaced", () => {
    const s = draw("annoying_lizard", (_, p) => void (p.hand = ["artifact:golden_bow", "spell:fireball", "stat:attack"]));
    const p = getPlayer(s, "p1");
    expect(p.hand).toHaveLength(3);
    expect(p.hand[0]).toBe("stat:attack");
    expect(p.deck.length + p.hand.length).toBeGreaterThanOrEqual(3);
  });

  it("Society and Magic Tortoise: Negative Morale for everyone, −1 Movement for every Hero", () => {
    expect(getPlayer(draw("society"), "p2").morale).toBe(-1);
    expect(draw("magic_tortoise").effects.extraMp).toBe(-1);
  });

  it("Merry Leprechaun and Wild Debauchery change the next Resource income", () => {
    expect(draw("merry_leprechaun").effects.nextIncome.valuables).toBe(1);
    expect(draw("wild_debauchery").effects.nextIncome.gold).toBe(-5);
  });

  it("Restart is drawn again on the first Astrologers' Round; it lowers the Hand Limit to a minimum of 4", () => {
    const s = structuredClone(fresh());
    s.astrologers.deck = ["restart", "dead_silence"];
    s.astrologers.drawn = 0;
    drawAstrologers(s);
    expect(s.astrologers.current).toBe("dead_silence");
    const r = draw("restart");
    expect(handLimitOf(r, getPlayer(r, "p1"))).toBe(4);
    const g = draw("profuse_growth");
    expect(handLimitOf(g, getPlayer(g, "p1"))).toBe(5);
  });

  it("Blue Sky and Scorched Ground: +1 Power for two Schools", () => {
    const s = draw("blue_sky");
    expect([astroSchoolPower(s, "air"), astroSchoolPower(s, "water"), astroSchoolPower(s, "fire")]).toEqual([1, 1, 0]);
    expect(astroSchoolPower(draw("scorched_ground"), "earth")).toBe(1);
  });

  it("Dancing Imp: each player may swap a Statistic card for its Empowered version", () => {
    const s = draw("dancing_imp", (d, p) => {
      p.hand = ["stat:attack", "spell:fireball"];
      d.phase = { type: "turn" };
      d.queue = [];
    });
    flushQueue(s);
    expect(s.phase).toMatchObject({ type: "choice", choice: { kind: "options", source: "astro:dancing_imp" } });
    const t = applyAdventureAction(s, { type: "choose", option: 0 });
    const p = getPlayer(t, "p1");
    expect(p.hand).toContain("stat+:attack");
    expect(p.removed).toContain("stat:attack");
  });

  it("Hero: 4 gold per exchange, twice", () => {
    const s = draw("hero", (d, p) => {
      p.hand = ["stat:attack", "stat:defense"];
      p.resources.gold = 10;
      d.phase = { type: "turn" };
      d.queue = d.queue.filter((t) => t.player === "p1");
    });
    flushQueue(s);
    let t = applyAdventureAction(s, { type: "choose", option: 0 });
    t = applyAdventureAction(t, { type: "choose", option: 0 });
    const p = getPlayer(t, "p1");
    expect(p.hand.filter((c) => c.startsWith("stat+:"))).toHaveLength(2);
    expect(p.resources.gold).toBe(2);
  });

  it("Terrible Plague: a Pack unit flips to its Few side", () => {
    const s = draw("terrible_plague", (d, p) => {
      p.army = [{ unitId: "halberdiers", variant: "pack" }];
      d.phase = { type: "turn" };
      d.queue = d.queue.filter((t) => t.player === "p1");
    });
    flushQueue(s);
    const t = applyAdventureAction(s, { type: "choose", option: 0 });
    expect(getPlayer(t, "p1").army[0]!.variant).toBe("few");
  });

  it("Isra's Friends: Reinforce a Few unit at half its cost", () => {
    const s = draw("isras_friends", (d, p) => {
      p.army = [{ unitId: "halberdiers", variant: "few" }];
      p.resources.gold = 20;
      d.phase = { type: "turn" };
      d.queue = d.queue.filter((t) => t.player === "p1");
    });
    flushQueue(s);
    const t = applyAdventureAction(s, { type: "choose", option: 0 });
    const p = getPlayer(t, "p1");
    expect(p.army[0]!.variant).toBe("pack");
    expect(p.resources.gold).toBeLessThan(20);
  });

  it("Sanctuary: Heroes cannot attack one another this Round", () => {
    const base = draw("dead_silence", (d) => {
      d.phase = { type: "turn" };
      const [a, b] = [d.heroes.find((h) => h.owner === "p1")!, d.heroes.find((h) => h.owner === "p2")!];
      const near = legalMoves(d, a.id)[0]!;
      b.pos = { ...near };
    });
    const a = base.heroes.find((h) => h.owner === "p1")!;
    const b = base.heroes.find((h) => h.owner === "p2")!;
    const can = (s: AdventureState) => legalMoves(s, a.id).some((h) => h.q === b.pos.q && h.r === b.pos.r);
    expect(can(base)).toBe(true);
    const s = structuredClone(base);
    s.astrologers = { ...s.astrologers, current: "sanctuary", round: s.round };
    expect(can(s)).toBe(false);
  });
});
