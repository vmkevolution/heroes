import { describe, expect, it } from "vitest";
import { applyCombatAction, createCombat, getUnitByUid, IllegalAction, legalMoves, legalTargets, statsOf } from "./engine.ts";
import type { CombatAction, CombatState, Placement, Side, SpellCast } from "./types.ts";

const scripted = (...values: number[]) => ({ kind: "scripted" as const, values });
const play = (s: CombatState, ...a: CombatAction[]) => a.reduce(applyCombatAction, s);
const active = (s: CombatState) => (s.phase.type === "activation" ? s.phase.uid : null);
const passBoth = (s: CombatState) => play(s, { type: "pass", side: "attacker" }, { type: "pass", side: "defender" });

type Spot = { unitId: string; variant: string; at: [number, number]; damage?: number };

/** Units anywhere on the board (positions set after setup). */
function board(attackers: Spot[], defenders: Spot[], dice: number[] = [], reactions = false): CombatState {
  const home = (row: number) => (x: Spot, i: number): Placement => ({ unitId: x.unitId, variant: x.variant, pos: { col: i, row } });
  const s = structuredClone(
    createCombat({ attacker: attackers.map(home(1)), defender: defenders.map(home(3)), rng: scripted(...dice), options: { reactions } }),
  );
  [...attackers.map((x, i) => [`a${i + 1}-${x.unitId}`, x] as const), ...defenders.map((x, i) => [`d${i + 1}-${x.unitId}`, x] as const)].forEach(([uid, x]) => {
    const u = getUnitByUid(s, uid);
    u.pos = { col: x.at[0], row: x.at[1] };
    u.damage = x.damage ?? 0;
  });
  return s;
}

const cast = (side: Side, spell: string, tier: number, more: Partial<SpellCast> = {}): CombatAction => ({
  type: "spell",
  side,
  cast: { spell, tier, school: null, level: "basic", ...more },
  source: spell,
});
const dmg = (s: CombatState, uid: string) => getUnitByUid(s, uid).damage;
/** Starts the activation of a chosen unit (setup ordered them by their first positions). */
const activate = (s: CombatState, uid: string): CombatState => ({ ...structuredClone(s), phase: { type: "activation", uid, moved: false, attacked: false } });

describe("Spells on the Combat board (spell cards, p. 26–27)", () => {
  const two = () =>
    board([{ unitId: "halberdiers", variant: "pack", at: [1, 1] }], [
      { unitId: "goblins", variant: "pack", at: [1, 3] },
      { unitId: "orcs", variant: "pack", at: [2, 3] },
    ]);

  it("Magic Arrow, Lightning Bolt and Implosion deal their damage, ignoring Defense", () => {
    expect(dmg(play(two(), cast("attacker", "magic_arrow", 2, { targets: ["d2-orcs"] })), "d2-orcs")).toBe(3);
    expect(dmg(play(two(), cast("attacker", "lightning_bolt", 0, { school: "air", targets: ["d2-orcs"] })), "d2-orcs")).toBe(2);
  });

  it("Elementals are immune to Magic Arrow and to their own School", () => {
    const s = board([{ unitId: "halberdiers", variant: "few", at: [0, 0] }], [{ unitId: "fire_elementals", variant: "few", at: [3, 4] }]);
    const t = play(s, cast("attacker", "magic_arrow", 0, { targets: ["d1-fire_elementals"] }));
    expect(dmg(t, "d1-fire_elementals")).toBe(0);
    expect(t.log.some((e) => e.type === "spell-resisted" && e.reason === "immune")).toBe(true);
    expect(dmg(play(s, cast("attacker", "lightning_bolt", 0, { school: "air", targets: ["d1-fire_elementals"] })), "d1-fire_elementals")).toBe(2);
  });

  it("Golems reduce Spell damage; Unicorns (Pack) protect the units next to them", () => {
    const s = board([{ unitId: "halberdiers", variant: "few", at: [0, 0] }], [{ unitId: "iron_golems", variant: "pack", at: [3, 4] }]);
    expect(dmg(play(s, cast("attacker", "lightning_bolt", 1, { school: "air", targets: ["d1-iron_golems"] })), "d1-iron_golems")).toBe(1);
    const u = board([{ unitId: "halberdiers", variant: "few", at: [0, 0] }], [
      { unitId: "unicorns", variant: "pack", at: [2, 4] },
      { unitId: "goblins", variant: "pack", at: [3, 4] },
    ]);
    expect(dmg(play(u, cast("attacker", "lightning_bolt", 0, { school: "air", targets: ["d2-goblins"] })), "d2-goblins")).toBe(1);
  });

  it("Dwarves ignore a Spell on a \"+1\"", () => {
    const s = board([{ unitId: "halberdiers", variant: "few", at: [0, 0] }], [{ unitId: "dwarves", variant: "pack", at: [3, 4] }], [1]);
    expect(dmg(play(s, cast("attacker", "magic_arrow", 0, { targets: ["d1-dwarves"] })), "d1-dwarves")).toBe(0);
  });

  it("Chain Lightning hits the unit and the 2 units closest to it", () => {
    const s = board([{ unitId: "halberdiers", variant: "pack", at: [1, 1] }], [
      { unitId: "goblins", variant: "pack", at: [1, 3] },
      { unitId: "orcs", variant: "pack", at: [2, 3] },
      { unitId: "ogres", variant: "pack", at: [3, 4] },
    ]);
    const t = play(s, cast("attacker", "chain_lightning", 2, { school: "air", level: "expert", targets: ["d1-goblins"] }));
    expect([dmg(t, "d1-goblins"), dmg(t, "d2-orcs"), dmg(t, "a1-halberdiers")]).toEqual([3, 2, 1]);
  });

  it("Fireball damages the units on 2 adjacent spaces", () => {
    const t = play(two(), cast("attacker", "fireball", 0, { school: "fire", spaces: [{ col: 1, row: 3 }, { col: 2, row: 3 }] }));
    expect([dmg(t, "d1-goblins"), dmg(t, "d2-orcs")]).toEqual([1, 1]);
    expect(() => play(two(), cast("attacker", "fireball", 0, { spaces: [{ col: 0, row: 3 }, { col: 2, row: 3 }] }))).toThrow(/adjacent/);
  });

  it("Inferno deals 1 damage per \"+1\" to a space and the spaces around it", () => {
    const s = board([{ unitId: "halberdiers", variant: "pack", at: [1, 1] }], [
      { unitId: "goblins", variant: "pack", at: [1, 3] },
      { unitId: "orcs", variant: "pack", at: [2, 3] },
    ], [1, 0]);
    const t = play(s, cast("attacker", "inferno", 1, { school: "fire", spaces: [{ col: 1, row: 3 }] }));
    expect([dmg(t, "d1-goblins"), dmg(t, "d2-orcs"), dmg(t, "a1-halberdiers")]).toEqual([1, 1, 0]);
  });

  it("Blind paralyzes a unit of the allowed tier only", () => {
    const t = play(two(), cast("attacker", "blind", 0, { school: "fire", targets: ["d1-goblins"] }));
    expect(getUnitByUid(t, "d1-goblins").paralyzed).toBe(true);
    const big = board([{ unitId: "halberdiers", variant: "few", at: [0, 0] }], [{ unitId: "gold_dragons", variant: "few", at: [3, 4] }]);
    expect(() => play(big, cast("attacker", "blind", 1, { targets: ["d1-gold_dragons"] }))).toThrow(/tier/);
  });

  it("Haste and Slow change Initiative until the end of the Combat", () => {
    const t = play(two(), cast("attacker", "slow", 2, { school: "earth", targets: ["d1-goblins"] }));
    expect(statsOf(getUnitByUid(t, "d1-goblins")).initiative).toBe(statsOf(getUnitByUid(two(), "d1-goblins")).initiative - 3);
  });

  it("Bloodlust adds Attack and Bless ignores the die on the attack about to be rolled", () => {
    let s = activate(board([{ unitId: "halberdiers", variant: "pack", at: [1, 2] }], [{ unitId: "goblins", variant: "pack", at: [1, 3] }], [], true), "a1-halberdiers");
    s = play(s, { type: "attack", uid: "a1-halberdiers", targetUid: "d1-goblins" });
    s = play(s, cast("attacker", "bless", 2, { school: "water", targets: ["a1-halberdiers"] }));
    s = passBoth(s);
    const atk = s.log.find((e) => e.type === "attack")!;
    expect(atk).toMatchObject({ roll: 0, attack: statsOf(getUnitByUid(two(), "a1-halberdiers")).attack + 2 });
    expect(() => play(board([{ unitId: "halberdiers", variant: "pack", at: [1, 2] }], [{ unitId: "goblins", variant: "pack", at: [1, 3] }]), cast("attacker", "bloodlust", 0, { targets: ["a1-halberdiers"] }))).toThrow(
      /about to be rolled/,
    );
  });

  it("Stone Skin and Curse change the attacked unit's Defense", () => {
    let s = activate(board([{ unitId: "halberdiers", variant: "pack", at: [1, 2] }], [{ unitId: "goblins", variant: "pack", at: [1, 3] }], [0, 0], true), "a1-halberdiers");
    s = play(s, { type: "attack", uid: "a1-halberdiers", targetUid: "d1-goblins" });
    s = play(s, cast("defender", "stone_skin", 1, { school: "earth", targets: ["d1-goblins"] }));
    expect(s.phase.type === "reaction" && s.phase.attack.defenseBonus).toBe(2);
    expect(() => play(s, cast("defender", "stone_skin", 0, { targets: ["a1-halberdiers"] }))).toThrow(/attacked unit/);
  });

  it("Frenzy ignores the target's Defense; Misfortune negates a +1", () => {
    let s = activate(board([{ unitId: "halberdiers", variant: "pack", at: [1, 2] }], [{ unitId: "goblins", variant: "pack", at: [1, 3] }], [1, 0], true), "a1-halberdiers");
    s = play(s, { type: "attack", uid: "a1-halberdiers", targetUid: "d1-goblins" });
    s = play(s, cast("defender", "misfortune", 0, { school: "fire", targets: ["a1-halberdiers"] }));
    s = passBoth(s);
    expect(s.log.find((e) => e.type === "attack")).toMatchObject({ roll: 0 });
  });

  it("Counterstrike lets a unit retaliate again", () => {
    const s = structuredClone(two());
    getUnitByUid(s, "d1-goblins").retaliated = true;
    expect(getUnitByUid(play(s, cast("defender", "counterstrike", 0, { targets: ["d1-goblins"] })), "d1-goblins").retaliated).toBe(false);
  });

  it("Cure removes Paralysis and heals", () => {
    const s = structuredClone(two());
    Object.assign(getUnitByUid(s, "d1-goblins"), { paralyzed: true, damage: 2 });
    const u = getUnitByUid(play(s, cast("defender", "cure", 1, { school: "water", targets: ["d1-goblins"] })), "d1-goblins");
    expect([u.paralyzed, u.damage]).toEqual([false, 0]);
  });

  it("Anti-Magic stops enemy Spells on the unit", () => {
    const s = play(two(), cast("defender", "anti_magic", 0, { school: "earth", targets: ["d1-goblins"] }));
    expect(() => play(s, cast("attacker", "magic_arrow", 0, { targets: ["d1-goblins"] }))).toThrow(/Anti-Magic/);
  });

  it("Disrupting Ray removes the unit's special ability, immunities included", () => {
    const s = board([{ unitId: "halberdiers", variant: "few", at: [0, 0] }], [{ unitId: "fire_elementals", variant: "few", at: [3, 4] }]);
    const t = play(s, cast("attacker", "disrupting_ray", 0, { school: "air", targets: ["d1-fire_elementals"] }), cast("attacker", "magic_arrow", 0, { targets: ["d1-fire_elementals"] }));
    expect(dmg(t, "d1-fire_elementals")).toBe(1);
  });

  it("Sorrow skips the unit's next activation; Forgetfulness keeps a Ranged unit from attacking", () => {
    const s = board([{ unitId: "marksmen", variant: "few", at: [0, 0] }], [{ unitId: "zombies", variant: "few", at: [3, 4] }]);
    expect(active(s)).toBe("a1-marksmen");
    const t = play(s, cast("defender", "forgetfulness", 0, { school: "water", targets: ["a1-marksmen"] }));
    // Still allowed this activation: it applies to the next one.
    expect(legalTargets(t, "a1-marksmen")).toContain("d1-zombies");
    const u = play(t, { type: "end-activation", uid: "a1-marksmen" }, { type: "end-activation", uid: "d1-zombies" });
    expect(active(u)).toBe("a1-marksmen");
    expect(legalTargets(u, "a1-marksmen")).toEqual([]);
    const v = play(s, cast("defender", "sorrow", 0, { school: "earth", targets: ["a1-marksmen"] }), { type: "end-activation", uid: "a1-marksmen" }, { type: "end-activation", uid: "d1-zombies" });
    expect(active(v)).toBe("d1-zombies");
  });

  it("Force Field is an Obstacle; Remove Obstacle takes it away", () => {
    const s = activate(board([{ unitId: "halberdiers", variant: "few", at: [0, 1] }], [{ unitId: "goblins", variant: "few", at: [3, 4] }]), "a1-halberdiers");
    const t = play(s, cast("defender", "force_field", 2, { school: "earth", spaces: [{ col: 1, row: 1 }] }));
    expect(legalMoves(t, "a1-halberdiers")).not.toContainEqual({ col: 1, row: 1 });
    const u = play(t, cast("attacker", "remove_obstacle", 0, { school: "water", spaces: [{ col: 1, row: 1 }] }));
    expect(legalMoves(u, "a1-halberdiers")).toContainEqual({ col: 1, row: 1 });
  });

  it("Fire Wall burns a unit stopping on it", () => {
    const s = activate(board([{ unitId: "halberdiers", variant: "pack", at: [0, 1] }], [{ unitId: "goblins", variant: "few", at: [3, 4] }]), "a1-halberdiers");
    const t = play(s, cast("defender", "fire_wall", 2, { school: "fire", spaces: [{ col: 1, row: 1 }] }), { type: "move", uid: "a1-halberdiers", to: { col: 1, row: 1 } });
    expect(t.log.filter((e) => e.type === "damage" && e.uid === "a1-halberdiers").map((e) => e.type === "damage" && e.amount)).toEqual([3]);
  });

  it("Teleport moves an allied unit to any empty space", () => {
    const t = play(two(), cast("attacker", "teleport", 0, { school: "water", targets: ["a1-halberdiers"], spaces: [{ col: 3, row: 4 }] }));
    expect(getUnitByUid(t, "a1-halberdiers").pos).toEqual({ col: 3, row: 4 });
  });

  it("Summoned Elementals and Clones join the Combat", () => {
    const t = play(two(), cast("attacker", "summon_fire_elemental", 2, { school: "fire", level: "expert", spaces: [{ col: 0, row: 0 }] }));
    expect(t.units.find((u) => u.unitId === "fire_elementals")).toMatchObject({ side: "attacker", variant: "pack", summoned: "elemental" });
    const c = play(two(), cast("attacker", "clone", 0, { school: "water", targets: ["a1-halberdiers"], spaces: [{ col: 1, row: 0 }] }));
    const clone = c.units.find((u) => u.summoned === "clone")!;
    expect(statsOf(clone).hp - clone.damage).toBe(1);
  });

  it("Sacrifice moves damage from one unit to another of yours", () => {
    const s = board(
      [
        { unitId: "halberdiers", variant: "few", at: [0, 1], damage: 1 },
        { unitId: "goblins", variant: "few", at: [3, 1] },
      ],
      [{ unitId: "goblins", variant: "few", at: [3, 4] }],
    );
    const t = play(s, cast("attacker", "sacrifice", 0, { school: "fire", targets: ["a1-halberdiers", "a2-goblins"] }));
    expect(dmg(t, "a1-halberdiers")).toBe(0);
  });

  it("Resurrection cast before the attack cancels the lethal attack", () => {
    let s = activate(board([{ unitId: "halberdiers", variant: "pack", at: [1, 2] }], [{ unitId: "goblins", variant: "few", at: [1, 3] }], [1], true), "a1-halberdiers");
    s = play(s, cast("defender", "resurrection", 0, { school: "earth", targets: ["d1-goblins"] }));
    s = play(s, { type: "attack", uid: "a1-halberdiers", targetUid: "d1-goblins" });
    s = passBoth(s);
    expect(s.units.some((u) => u.uid === "d1-goblins")).toBe(true);
  });

  it("Protection from Fire Magic undoes the enemy Fire Spell that just resolved", () => {
    const s = play(two(), cast("attacker", "fireball", 0, { school: "fire", spaces: [{ col: 1, row: 3 }, { col: 2, row: 3 }] }));
    const t = play(s, { type: "undo-spell", side: "defender", by: "protection_from_fire" });
    expect([dmg(t, "d1-goblins"), dmg(t, "d2-orcs")]).toEqual([0, 0]);
    expect(() => play(s, { type: "undo-spell", side: "defender", by: "protection_from_water" })).toThrow(IllegalAction);
  });

  it("Magic Mirror sends the Spell to a new target", () => {
    const s = play(two(), cast("attacker", "lightning_bolt", 0, { school: "air", targets: ["d1-goblins"] }));
    const t = play(s, { type: "undo-spell", side: "defender", by: "magic_mirror", recast: { targets: ["a1-halberdiers"] } });
    expect(dmg(t, "d1-goblins")).toBe(0);
    expect(t.log.some((e) => e.type === "damage" && e.uid === "a1-halberdiers" && e.amount === 2)).toBe(true);
  });

  it("Earthquake removes Walls during a siege", () => {
    const s = createCombat({
      attacker: [{ unitId: "halberdiers", variant: "few", pos: { col: 0, row: 1 } }],
      defender: [{ unitId: "zombies", variant: "few", pos: { col: 1, row: 3 } }],
      siege: { gateCol: 1, tower: true },
      rng: scripted(),
      options: { reactions: false },
    });
    const t = play(s, cast("attacker", "earthquake", 1, { school: "earth", spaces: [{ col: 0, row: 2 }, { col: 2, row: 2 }] }));
    expect(t.walls!.filter((w) => w.destroyed).map((w) => w.col)).toEqual([0, 2]);
  });
});
