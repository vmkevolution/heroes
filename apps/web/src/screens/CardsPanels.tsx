import { Fragment, useState, type ReactNode } from "react";
import { getTown, getVariant, type BuildingSlot, type Resource } from "@heroes/data";
import {
  buildable,
  canAfford,
  canReinforce,
  canUseSpellBook,
  cardInfo,
  expertLimit,
  astroHandLimit,
  handLimit,
  HIRE_COST,
  hireSpots,
  playerLevel,
  recruitable,
  SPELL_TARGETING,
  cardNeeds,
  cardPower,
  TRADE_RATES,
  fieldAt,
  hexDistance,
  hexKey,
  mainHero,
  marksAt,
  tileHexes,
  type AdventureAction,
  type AdventureState,
  type CombatState,
  type Hex,
  type Op,
  type Player,
  type Side,
} from "@heroes/engine";
import { useI18n, type Messages } from "../i18n.tsx";
import { TownScreen } from "./TownScreen.tsx";
import { assetImage, cardArt, unitName } from "../cards.ts";

const RESOURCES: Resource[] = ["gold", "buildingMaterials", "valuables"];
export const RES_ICON: Record<Resource, string> = { gold: "🪙", buildingMaterials: "🪨", valuables: "💎" };

/** Wiki glyphs (`:attack:`) as small icons. */
const GLYPHS: Record<string, string> = {
  attack: "⚔️",
  defense: "🛡️",
  power: "✨",
  knowledge: "📘",
  gold: "🪙",
  building_materials: "🪨",
  valuables: "💎",
  damage: "💥",
  health_points: "❤️",
  initiative: "⚡",
  movement_points: "👣",
  instant: "⏱️",
  activation: "▶️",
  map_effect: "🗺️",
  ongoing: "⏳",
  permanent: "♾️",
  spell: "🔮",
  artifact: "🏺",
  experience: "⭐",
  positive_morale: "🙂",
  negative_morale: "🙁",
  bronze_tier: "🥉",
  silver_tier: "🥈",
  gold_tier: "🥇",
  azure_tier: "🔷",
  ranged_unit: "🏹",
  ground_unit: "🥾",
  flying_unit: "🪽",
  expert: "👑",
  pay: "💰",
  resource_die: "🎲",
  treasure_die: "🎁",
  might: "💪",
  magic: "🪄",
  unit_passive: "◆",
  unit_attack: "⚔",
  unit_retaliation: "↩",
  unit_other: "✦",
};

export function CardText({ text, className }: { text: string; className?: string }) {
  const lines = text.split("\n");
  return (
    <span className={`card-text ${className ?? ""}`} lang="en">
      {lines.map((line, i) => (
        <Fragment key={i}>
          {line.split(/(:[a-z_]+:)/g).map((part, j) => {
            const m = part.match(/^:([a-z_]+):$/);
            if (m && GLYPHS[m[1]!]) {
              return (
                <span key={j} className="glyph" title={m[1]}>
                  {GLYPHS[m[1]!]}
                </span>
              );
            }
            return <Fragment key={j}>{part}</Fragment>;
          })}
          {i < lines.length - 1 && <br />}
        </Fragment>
      ))}
    </span>
  );
}

export function resText(r: Partial<Record<Resource, number>>): string {
  return (
    Object.entries(r)
      .filter(([, n]) => n)
      .map(([k, n]) => `${n} ${RES_ICON[k as Resource]}`)
      .join(" ") || "0"
  );
}

function CardThumb({ card, selected, onClick, dim }: { card: string; selected?: boolean; onClick?: () => void; dim?: boolean }) {
  const info = cardInfo(card);
  const art = cardArt(card);
  return (
    <button type="button" className={`card-thumb ${selected ? "on" : ""} ${dim ? "dim" : ""}`} onClick={onClick} title={info.name}>
      {art ? <img src={art} alt={info.name} loading="lazy" /> : <span className="card-name">{info.name}</span>}
    </button>
  );
}

export function CardRow({ cards, onPick }: { cards: string[]; onPick?: (i: number) => void }) {
  return (
    <div className="card-row">
      {cards.map((c, i) => (
        <CardThumb key={`${c}-${i}`} card={c} onClick={onPick ? () => onPick(i) : undefined} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Hand

export interface HandContext {
  combat: CombatState | null;
  side: Side | null;
  unitNames: Map<string, string>;
}

export function HandPanel({
  state,
  player,
  act,
  context,
  title,
  big = false,
  initialSelected = null,
}: {
  state: AdventureState;
  player: Player;
  act: (a: AdventureAction) => void;
  context: HandContext;
  title?: string;
  /** Large cards, for the Hero and cards tab. */
  big?: boolean;
  initialSelected?: number | null;
}) {
  const { t } = useI18n();
  const c = t.cards;
  const [selected, setSelected] = useState<number | null>(initialSelected);
  const level = playerLevel(state, player.id);
  const card = selected !== null ? player.hand[selected] : undefined;
  return (
    <div className="panel hand">
      <h3>
        {title ?? c.handOf(player.name)}{" "}
        <span className="muted small">
          · {c.handLimit(astroHandLimit(state, handLimit(level)))} · {c.experts(player.expertUsed, expertLimit(level))}
        </span>
      </h3>
      <p className="muted small">{c.deckCount(player.deck.length, player.hand.length, player.discard.length)}</p>
      {player.permanent && (
        <div className="permanent">
          <span className="muted small">{c.permanent} :</span> <strong>{cardInfo(player.permanent).name}</strong>
        </div>
      )}
      {player.hand.length === 0 ? (
        <p className="muted">{c.noCards}</p>
      ) : (
        <div className={`card-row ${big ? "big" : ""}`}>
          {player.hand.map((h, i) => (
            <CardThumb key={`${h}-${i}`} card={h} selected={selected === i} onClick={() => setSelected(selected === i ? null : i)} />
          ))}
        </div>
      )}
      {card && selected !== null && (
        <PlayCard
          key={`${card}-${selected}`}
          state={state}
          player={player}
          index={selected}
          act={(a) => {
            act(a);
            setSelected(null);
          }}
          context={context}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}

function PlayCard({
  state,
  player,
  index,
  act,
  context,
  onClose,
}: {
  state: AdventureState;
  player: Player;
  index: number;
  act: (a: AdventureAction) => void;
  context: HandContext;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const c = t.cards;
  const ref = player.hand[index]!;
  const info = cardInfo(ref);
  const [empower, setEmpower] = useState<number[]>([]);
  const [target, setTarget] = useState<string>("");
  const [school, setSchool] = useState<string>("fire");
  const [more, setMore] = useState<string[]>([]);
  const [spaces, setSpaces] = useState<string[]>([]);
  const [stat, setStat] = useState<"attack" | "defense" | "initiative">("attack");
  const [hex, setHex] = useState<string>("");
  const spec = info.kind === "spell" ? SPELL_TARGETING[info.id] : undefined;
  const needs = info.options.map((o) => cardNeeds(o.effects));
  const unitCount = Math.max(spec?.units ?? 0, ...needs.map((n) => n.units));
  const spaceCount = Math.max(spec?.spaces ?? 0, ...needs.map((n) => n.spaces));
  const wantsDiscard = needs.some((n) => n.discard !== undefined);
  const wantsArmy = needs.some((n) => n.army);
  const [discard, setDiscard] = useState<number[]>([]);
  const [armyIndex, setArmyIndex] = useState<string>("");
  const [brimstone, setBrimstone] = useState(false);
  const cubes = player.faction === "inferno" && player.town.buildings.includes("special_2") ? (player.town.cubes ?? 0) : 0;
  const needsTarget = (o: (typeof info.options)[number]) =>
    !!context.combat && (spec ? spec.units > 0 : unitCount > 0 || !!o.effects?.some((e) => e.kind === "damage" || e.kind === "heal" || e.kind === "buff"));
  const hexMode = info.kind === "spell" && ["dimension_door", "town_portal", "view_earth"].includes(info.id) ? info.id : needs.some((n) => n.hex) ? "logistics" : null;
  const mapHexes = hexMode ? spellHexes(state, player, hexMode) : [];
  const cells = Array.from({ length: 20 }, (_, i) => ({ col: i % 4, row: Math.floor(i / 4) }));
  // Cards that can pay for a Spell's Power: other Spells (+1) and cards with a +Power effect.
  const powerCards = player.hand
    .map((card, i) => ({ card, i }))
    .filter(({ i }) => i !== index)
    .map(({ card, i }) => {
      const ci = cardInfo(card);
      const spellSchool = (info.school ?? school) as "fire";
      // The option giving the most Power to this Spell (Orbs and School cards give theirs on the Expert side).
      const best = ci.options
        .map((o, option) => ({ option, n: ci.kind === "spell" ? 1 : cardPower(o.effects, spellSchool, 0) }))
        .sort((x, y) => y.n - x.n)[0] ?? { option: 0, n: 0 };
      return { card, i, n: best.n, option: best.option };
    })
    .filter((x) => x.n > 0);
  const power = powerCards.filter((x) => empower.includes(x.i)).reduce((s, x) => s + x.n, 0);
  const units = context.combat?.units ?? [];

  return (
    <div className="play-card">
      <div className="play-card-art">
        {cardArt(ref) && <img src={cardArt(ref)!} alt={info.name} />}
        <div>
          <strong>{info.name}</strong>
          <div className="muted small">{c.kinds[info.kind]}</div>
        </div>
      </div>
      {info.kind === "spell" && powerCards.length > 0 && (
        <div className="empower">
          <span className="muted small">{c.empowerWith}</span>
          {powerCards.map((x) => (
            <label key={x.i} className="chk">
              <input
                type="checkbox"
                checked={empower.includes(x.i)}
                onChange={() => setEmpower(empower.includes(x.i) ? empower.filter((i) => i !== x.i) : [...empower, x.i])}
              />
              {cardInfo(x.card).name} ({c.empowerAs(x.n)})
            </label>
          ))}
        </div>
      )}
      {info.kind === "spell" && info.school === null && (
        <label className="small">
          {c.school}{" "}
          <select value={school} onChange={(e) => setSchool(e.target.value)}>
            {Object.entries(c.schools).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      )}
      {info.options.some(needsTarget) &&
        Array.from({ length: Math.max(1, unitCount) }, (_, k) => (
          <label key={`u${k}`} className="small">
            {c.target}
            {k > 0 ? ` ${k + 1}` : ""}{" "}
            <select
              value={k === 0 ? target : (more[k - 1] ?? "")}
              onChange={(e) => (k === 0 ? setTarget(e.target.value) : setMore(Object.assign([...more], { [k - 1]: e.target.value })))}
            >
              <option value="">{c.chooseTarget}</option>
              {units.map((u) => (
                <option key={u.uid} value={u.uid}>
                  {context.unitNames.get(u.uid) ?? u.uid} ({u.side === context.side ? "✓" : "✗"})
                </option>
              ))}
            </select>
          </label>
        ))}
      {context.combat &&
        Array.from({ length: spaceCount }, (_, k) => (
          <label key={`s${k}`} className="small">
            {c.space(k + 1)}{" "}
            <select value={spaces[k] ?? ""} onChange={(e) => setSpaces(Object.assign([...spaces], { [k]: e.target.value }))}>
              <option value="">{c.chooseSpace}</option>
              {cells.map((p) => (
                <option key={`${p.col},${p.row}`} value={`${p.col},${p.row}`}>
                  {c.cell(p.col, p.row)}
                </option>
              ))}
            </select>
          </label>
        ))}
      {spec?.stat && (
        <label className="small">
          {c.stat}{" "}
          <select value={stat} onChange={(e) => setStat(e.target.value as typeof stat)}>
            {spec.stat.map((k) => (
              <option key={k} value={k}>
                {c.stats[k]}
              </option>
            ))}
          </select>
        </label>
      )}
      {mapHexes.length > 0 && (
        <label className="small">
          {c.field}{" "}
          <select value={hex} onChange={(e) => setHex(e.target.value)}>
            <option value="">{c.chooseField}</option>
            {mapHexes.map((h) => (
              <option key={hexKey(h.hex)} value={hexKey(h.hex)}>
                {h.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {spec?.answer && <p className="muted small">{c.answerHint}</p>}
      {wantsDiscard && (
        <div className="empower">
          <span className="muted small">{c.discardCost}</span>
          {player.hand.map((h, i) =>
            i === index ? null : (
              <label key={i} className="chk">
                <input type="checkbox" checked={discard.includes(i)} onChange={() => setDiscard(discard.includes(i) ? discard.filter((x) => x !== i) : [...discard, i])} />
                {cardInfo(h).name}
              </label>
            ),
          )}
        </div>
      )}
      {info.kind === "spell" && cubes > 0 && context.combat && (
        <label className="chk small">
          <input type="checkbox" checked={brimstone} onChange={() => setBrimstone(!brimstone)} />
          {c.brimstone(cubes)}
        </label>
      )}
      {wantsArmy && (
        <label className="small">
          {c.armyUnit}{" "}
          <select value={armyIndex} onChange={(e) => setArmyIndex(e.target.value)}>
            <option value="">{c.chooseTarget}</option>
            {player.army.map((u, i) =>
              u.variant === "few" ? (
                <option key={i} value={i}>
                  {unitName(u.unitId)}
                </option>
              ) : null,
            )}
          </select>
        </label>
      )}
      <ol className="options">
        {info.options.map((o, i) => (
          <li key={i} className={o.effects ? "auto" : "manual"}>
            <CardText text={o.text} />
            <div className="option-foot">
              {o.expert && <span className="badge">👑 {c.expert}</span>}
              {info.kind === "spell" && <span className={`badge ${power >= o.power ? "" : "warn"}`}>{c.powerNeeded(o.power)}</span>}
              <span className="muted small">{o.effects ? c.automated : c.manual}</span>
              <button
                className="btn small primary"
                onClick={() =>
                  act({
                    type: "play-card",
                    player: player.id,
                    handIndex: index,
                    option: i,
                    target: target || undefined,
                    targets: spec || unitCount > 1 ? [target, ...more].filter(Boolean) : undefined,
                    discard: wantsDiscard ? discard : undefined,
                    armyIndex: armyIndex ? Number(armyIndex) : undefined,
                    brimstone: brimstone || undefined,
                    spaces: spaces.filter(Boolean).map((k) => ({ col: Number(k.split(",")[0]), row: Number(k.split(",")[1]) })),
                    stat: spec?.stat ? stat : undefined,
                    hex: hex ? { q: Number(hex.split(",")[0]), r: Number(hex.split(",")[1]) } : undefined,
                    empower: empower.map((handIndex) => ({ handIndex, option: powerCards.find((x) => x.i === handIndex)?.option ?? 0 })),
                    school: info.school === null && info.kind === "spell" ? (school as "fire") : undefined,
                  })
                }
              >
                {c.play}
              </button>
            </div>
          </li>
        ))}
      </ol>
      <div className="buttons">
        <button className="btn small" onClick={() => act({ type: "discard-card", player: player.id, handIndex: index })}>
          {c.discard}
        </button>
        <button className="btn small ghost" onClick={onClose}>
          {c.close}
        </button>
      </div>
    </div>
  );
}

/** Special buildings used during a Combat: Cage of Warlords, Hall of Valhalla, Cover of Darkness. */
export function CombatBuildings({ state, player, act }: { state: AdventureState; player: Player; act: (a: AdventureAction) => void }) {
  const { t } = useI18n();
  const c = t.cards;
  const town = getTown(player.faction);
  const uses: { slot: "special_1" | "special_2"; option: number; label: string }[] = [];
  const built = (slot: "special_1" | "special_2") => player.town.buildings.includes(slot);
  const name = (slot: string) => town.buildings.find((b) => b.slot === slot)?.name ?? slot;
  if (player.faction === "fortress" && built("special_2") && (player.town.cubes ?? 0) > 0) {
    uses.push({ slot: "special_2", option: 0, label: `${name("special_2")} : +1 ${t.statAttack}` });
    uses.push({ slot: "special_2", option: 1, label: `${name("special_2")} : +1 ${t.statDefense}` });
  }
  if (player.faction === "stronghold" && built("special_1")) uses.push({ slot: "special_1", option: 0, label: `${name("special_1")} : +1 ${t.statAttack}` });
  if (player.faction === "necropolis" && built("special_2")) uses.push({ slot: "special_2", option: 1, label: name("special_2") });
  if (uses.length === 0) return null;
  return (
    <div className="buttons combat-buildings">
      {uses.map((u) => (
        <button key={`${u.slot}${u.option}`} className="btn small" onClick={() => act({ type: "town-special", player: player.id, slot: u.slot, option: u.option })}>
          🏰 {u.label}
        </button>
      ))}
      <span className="muted small">{c.buildingsInCombat}</span>
    </div>
  );
}

/** Fields a Map Spell can be cast on: nearby Fields, your Towns, enemy Mines. */
export function spellHexes(state: AdventureState, player: Player, spell: string): { hex: Hex; label: string }[] {
  const hero = mainHero(state, player.id);
  if (!hero) return [];
  const out: { hex: Hex; label: string }[] = [];
  const seen = new Set<string>();
  for (const tile of state.tiles) {
    if (!tile.faceUp) continue;
    for (const h of tileHexes(tile)) {
      const k = hexKey(h);
      if (seen.has(k)) continue;
      seen.add(k);
      const f = fieldAt(state, h);
      if (!f) continue;
      const loc = f.field.location;
      const d = hexDistance(hero.pos, h);
      const flag = marksAt(state, h).flag;
      const ok =
        spell === "logistics"
          ? d === 1 && f.field.location === "empty_field" && !state.heroes.some((x) => hexKey(x.pos) === k)
          : spell === "dimension_door"
          ? d > 0 && d <= 3
          : spell === "town_portal"
            ? (loc === "town" || loc === "settlement" || loc === "random_town") && flag === player.id
            : loc === "mine" && !!flag && flag !== player.id && d <= 3;
      if (ok) out.push({ hex: h, label: `${loc} (${k}) · ${d}` });
    }
  }
  return out.sort((a, b) => hexDistance(hero.pos, a.hex) - hexDistance(hero.pos, b.hex));
}

// ---------------------------------------------------------------------------
// Phases: hand refresh, Search, option lists

export function RefreshBox({ state, act }: { state: AdventureState; act: (a: AdventureAction) => void }) {
  const { t } = useI18n();
  const ph = state.phase;
  const [discard, setDiscard] = useState<number[]>([]);
  if (ph.type !== "refresh") return null;
  const p = state.players.find((x) => x.id === ph.player)!;
  const limit = astroHandLimit(state, handLimit(playerLevel(state, p.id)));
  const tooMany = p.hand.length - discard.length > limit;
  return (
    <div className="panel phase">
      <h3>{t.cards.handOf(p.name)}</h3>
      <p className="muted">{t.cards.refreshTitle}</p>
      <p className="small">{t.cards.handLimit(limit)}</p>
      <div className="card-row">
        {p.hand.map((card, i) => (
          <CardThumb
            key={`${card}-${i}`}
            card={card}
            dim={discard.includes(i)}
            onClick={() => setDiscard(discard.includes(i) ? discard.filter((x) => x !== i) : [...discard, i])}
          />
        ))}
      </div>
      {tooMany && <p className="warn small">{t.cards.refreshTooMany(p.hand.length - discard.length - limit)}</p>}
      <button className="btn primary" disabled={tooMany} onClick={() => act({ type: "refresh", discard })}>
        {t.cards.refreshDo(discard.length)}
      </button>
    </div>
  );
}

export function SearchBox({ state, act }: { state: AdventureState; act: (a: AdventureAction) => void }) {
  const { t } = useI18n();
  const c = t.cards;
  const ph = state.phase;
  if (ph.type !== "search") return null;
  const p = state.players.find((x) => x.id === ph.player)!;
  const top = state.decks[ph.deck].discard.at(-1);
  return (
    <div className="panel phase">
      <h3>
        {p.name} · {c.searchTitle(c.decks[ph.deck] ?? ph.deck, ph.n)}
      </h3>
      <p className="muted small">{c.sources[ph.source] ?? ph.source}</p>
      {ph.revealed ? (
        <>
          <p>{c.searchPick}</p>
          <CardRow cards={ph.revealed} onPick={(index) => act({ type: "search-pick", index })} />
        </>
      ) : (
        <div className="search-choice">
          <button className="btn primary" onClick={() => act({ type: "search", mode: "look" })}>
            {c.searchLook(ph.n)}
          </button>
          {!ph.fromDiscard && top && (
            <div className="discard-top">
              <CardThumb card={top} onClick={() => act({ type: "search", mode: "discard-pile" })} />
              <button className="btn" onClick={() => act({ type: "search", mode: "discard-pile" })}>
                {c.searchTakeDiscard}
              </button>
            </div>
          )}
          {p.hand.some((h) => cardInfo(h).options.some((o) => o.effects?.some((e) => e.kind === "search-size"))) && (
            <HandPanel state={state} player={p} act={act} context={{ combat: null, side: null, unitNames: new Map() }} />
          )}
        </div>
      )}
    </div>
  );
}

export function describeOp(op: Op, player: Player, t: Messages): ReactNode {
  const c = t.cards;
  const deck = (d: string) => c.decks[d] ?? d;
  const gold = (n?: number) => (n ? `${n} ${RES_ICON.gold}` : "");
  switch (op.op) {
    case "none":
      return c.opNone;
    case "gain":
      return c.opGain(resText(op.resources));
    case "mp":
      return c.opMp(op.n);
    case "draw":
      return c.opDraw(op.n);
    case "morale":
      return c.opMorale;
    case "experience":
      return c.opXp(op.n);
    case "search":
      return c.opSearch(deck(op.deck), op.n, gold(op.cost), op.times ?? 1);
    case "search-discard":
      return c.opSearchDiscard(deck(op.deck), op.n, gold(op.cost));
    case "resource-dice":
      return c.opDice(op.n, op.chooseOne);
    case "minor-artifact":
      return c.opMinor;
    case "trade":
      return c.opTrade;
    case "reinforce": {
      const u = player.army[op.armyIndex];
      return c.opReinforce(u ? unitName(u.unitId) : "?", op.price ? resText(op.price) : gold(op.cost));
    }
    case "take":
      return (
        <span className="op-card">
          {cardArt(op.card) && <img src={cardArt(op.card)!} alt="" />}
          {c.opTake(cardInfo(op.card).name, gold(op.cost))}
        </span>
      );
    case "discard-top":
      return c.opDiscardTop(deck(op.deck));
    case "remove": {
      const card = player.hand[op.handIndex];
      const then =
        op.then === "gold"
          ? c.opRemoveGold
          : op.then === "experience"
            ? c.opRemoveXp
            : op.then === "search-own-deck"
              ? c.opRemoveSearch
              : op.then === "market"
                ? c.opRemoveMarket
                : op.then && op.then.op !== "none"
                  ? String(describeOp(op.then, player, t))
                  : "";
      return c.opRemove(card ? cardInfo(card).name : "?", then);
    }
    case "stat": {
      const name = `${op.empowered ? "★ " : ""}${cardInfo(`stat:${op.stat}`).name}`;
      const replaced =
        op.replaceHandIndex !== undefined ? player.hand[op.replaceHandIndex] : op.replaceDiscardIndex !== undefined ? player.discard[op.replaceDiscardIndex] : undefined;
      return c.opStat(name, replaced ? cardInfo(replaced).name : "", gold(op.cost));
    }
    case "seq":
      return op.ops.map((o) => String(describeOp(o, player, t))).join(" + ");
    case "enemy-discard":
      return c.opEnemyDiscard(op.player.replace(/^p/, ""));
    case "discard-card":
      return c.opDiscardCard(player.hand[op.handIndex] ? cardInfo(player.hand[op.handIndex]!).name : "?");
    case "thieves":
      return c.opThieves(op.fromTop + 1);
    case "to-bottom":
      return c.opToBottom;
    case "remove-discard":
      return c.opRemoveDiscard(player.discard[op.index] ? cardInfo(player.discard[op.index]!).name : "?");
    case "flip-few": {
      const u = player.army[op.armyIndex];
      return c.opFlipFew(u ? unitName(u.unitId) : "?");
    }
  }
}

// ---------------------------------------------------------------------------
// Town

export function TownPanel({ state, player, act }: { state: AdventureState; player: Player; act: (a: AdventureAction) => void }) {
  const { t } = useI18n();
  const c = t.cards;
  const town = getTown(player.faction);
  const canBuild = buildable(player);
  const [open, setOpen] = useState(false);
  const [screen, setScreen] = useState(false);
  const tok = (used: boolean) => (used ? c.used : c.available);
  return (
    <div className="panel town">
      <h3 onClick={() => setOpen(!open)} className="clickable">
        {open ? "▾" : "▸"} {c.townOf(player.name)} <span className="muted small">· {town.name}</span>
      </h3>
      <button className="btn small primary" onClick={() => setScreen(true)}>
        🏰 {t.town.manage}
      </button>
      {screen && <TownScreen state={state} player={player} act={act} onClose={() => setScreen(false)} />}
      <p className="small">
        {c.tokens} : {c.tokenBuild} <em>{tok(player.town.used.build)}</em> · {c.tokenPopulation}{" "}
        <em>{tok(player.town.used.population)}</em> · {c.tokenSpellBook} <em>{tok(player.town.used.spellBook)}</em>
      </p>
      {open && (
        <>
          <ul className="buildings">
            {town.buildings.map((b) => {
              const built = player.town.buildings.includes(b.slot);
              const can = canBuild.includes(b.slot) && canAfford(player, b.cost);
              return (
                <li key={b.slot} className={built ? "built" : ""}>
                  <div className="building-head">
                    <strong>{b.name}</strong> <span className="muted small">({c.buildings[b.slot as BuildingSlot]})</span>
                    {built ? (
                      <span className="badge">✓ {c.built}</span>
                    ) : (
                      <button className="btn small" disabled={!can} onClick={() => act({ type: "build", slot: b.slot })}>
                        {c.build} · {resText(b.cost)}
                      </button>
                    )}
                  </div>
                  <CardText text={b.effect} className="small muted" />
                </li>
              );
            })}
          </ul>
          <TownActions state={state} player={player} act={act} />
        </>
      )}
    </div>
  );
}

/** Recruiting, Reinforcing, hiring a Secondary Hero and the Spell Book: the Town's other actions. */
export function TownActions({ state, player, act }: { state: AdventureState; player: Player; act: (a: AdventureAction) => void }) {
  const { t } = useI18n();
  const c = t.cards;
  const town = getTown(player.faction);
  const [recruits, setRecruits] = useState<string[]>([]);
  const [reinforce, setReinforce] = useState<number[]>([]);
  const spots = hireSpots(state, player.id);
  const hasSecondary = state.heroes.some((h) => h.owner === player.id && h.kind === "secondary");
  const recruitList = recruitable(player);
  const reinforceList = player.army.map((_, i) => i).filter((i) => canReinforce(player, i));
  const cost = (id: string, v: string) => getVariant(id, v).cost;
  const total: Record<Resource, number> = { gold: 0, buildingMaterials: 0, valuables: 0 };
  for (const id of recruits) for (const r of RESOURCES) total[r] += cost(id, "few")?.[r] ?? 0;
  for (const i of reinforce) for (const r of RESOURCES) total[r] += cost(player.army[i]!.unitId, "pack")?.[r] ?? 0;
  return (
    <>
          {!player.town.used.population && (
        <div className="recruit">
          <h4>{c.recruitTitle}</h4>
          {recruitList.length + reinforceList.length === 0 && <p className="muted small">{c.nothingToRecruit}</p>}
          {recruitList.map((id) => (
            <label key={id} className="chk">
              <input
                type="checkbox"
                checked={recruits.includes(id)}
                onChange={() => setRecruits(recruits.includes(id) ? recruits.filter((x) => x !== id) : [...recruits, id])}
              />
              {c.recruit} {unitName(id)} · {resText(cost(id, "few") ?? {})}
            </label>
          ))}
          {reinforceList.map((i) => (
            <label key={i} className="chk">
              <input
                type="checkbox"
                checked={reinforce.includes(i)}
                onChange={() => setReinforce(reinforce.includes(i) ? reinforce.filter((x) => x !== i) : [...reinforce, i])}
              />
              {c.reinforce} {unitName(player.army[i]!.unitId)} · {resText(cost(player.army[i]!.unitId, "pack") ?? {})}
            </label>
          ))}
          {recruits.length + reinforce.length > 0 && (
            <button
              className="btn primary small"
              disabled={!canAfford(player, total)}
              onClick={() => {
                act({ type: "recruit", recruit: recruits, reinforce });
                setRecruits([]);
                setReinforce([]);
              }}
            >
              {c.recruitDo} · {resText(total)}
            </button>
          )}
          {!hasSecondary && spots.length > 0 && (
            <div className="buttons">
              {spots.map((h: Hex, i) => (
                <button
                  key={i}
                  className="btn small"
                  disabled={player.resources.gold < HIRE_COST}
                  onClick={() => act({ type: "hire-hero", at: h })}
                >
                  {c.hire(HIRE_COST)}
                  {spots.length > 1 ? ` #${i + 1}` : ""}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {canUseSpellBook(state, player) && (
        <button
          className="btn small"
          disabled={player.resources.gold < town.spellBookCost}
          onClick={() => act({ type: "spell-book" })}
        >
          {c.spellBook(town.spellBookCost)}
        </button>
      )}
    </>
  );
}

export function TradePanel({ player, act }: { player: Player; act: (a: AdventureAction) => void }) {
  const { t } = useI18n();
  const c = t.cards;
  const [sell, setSell] = useState<Resource>("gold");
  const [buy, setBuy] = useState<Resource>("buildingMaterials");
  const [times, setTimes] = useState(1);
  if (!player.trading) return null;
  const rate = TRADE_RATES[sell][buy];
  return (
    <div className="panel trade">
      <h3>{c.tradeTitle}</h3>
      <div className="row-gap small">
        <label>
          {c.sell}{" "}
          <select value={sell} onChange={(e) => setSell(e.target.value as Resource)}>
            {RESOURCES.map((r) => (
              <option key={r} value={r}>
                {RES_ICON[r]} {t.adv[r]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {c.buy}{" "}
          <select value={buy} onChange={(e) => setBuy(e.target.value as Resource)}>
            {RESOURCES.filter((r) => r !== sell).map((r) => (
              <option key={r} value={r}>
                {RES_ICON[r]} {t.adv[r]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {c.times} <input type="number" min={1} max={20} value={times} onChange={(e) => setTimes(Math.max(1, Number(e.target.value)))} />
        </label>
      </div>
      {rate && (
        <p className="small">
          {rate.give * times} {RES_ICON[sell]} → {rate.get * times} {RES_ICON[buy]}
        </p>
      )}
      <button className="btn primary small" disabled={!rate || player.resources[sell] < (rate?.give ?? 0) * times} onClick={() => act({ type: "trade", sell, buy, times })}>
        {c.tradeDo}
      </button>
    </div>
  );
}

export function ManualPanel({ player, act }: { player: Player; act: (a: AdventureAction) => void }) {
  const { t } = useI18n();
  const c = t.cards;
  const [open, setOpen] = useState(false);
  const adj = (a: Omit<Extract<AdventureAction, { type: "adjust" }>, "type" | "player">) => act({ type: "adjust", player: player.id, ...a });
  return (
    <div className="panel manual">
      <h3 onClick={() => setOpen(!open)} className="clickable">
        {open ? "▾" : "▸"} {c.manualTitle}
      </h3>
      {open && (
        <>
          <p className="muted small">{c.manualHint}</p>
          <div className="manual-grid">
            {RESOURCES.map((r) => (
              <span key={r} className="buttons">
                <button className="btn small" onClick={() => adj({ resources: { [r]: -1 } })}>
                  −1 {RES_ICON[r]}
                </button>
                <button className="btn small" onClick={() => adj({ resources: { [r]: 1 } })}>
                  +1 {RES_ICON[r]}
                </button>
              </span>
            ))}
            <span className="buttons">
              <button className="btn small" onClick={() => adj({ mp: -1 })}>
                {c.mpDown}
              </button>
              <button className="btn small" onClick={() => adj({ mp: 1 })}>
                {c.mpUp}
              </button>
            </span>
            <span className="buttons">
              <button className="btn small" onClick={() => adj({ morale: -1 })}>
                {c.moraleDown}
              </button>
              <button className="btn small" onClick={() => adj({ morale: 1 })}>
                {c.moraleUp}
              </button>
            </span>
            <button className="btn small" onClick={() => adj({ draw: 1 })}>
              {c.drawOne}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export { assetImage };
