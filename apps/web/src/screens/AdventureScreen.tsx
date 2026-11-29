import { useEffect, useState, type ReactNode } from "react";
import "./shell/shell.css";
import { astrologers, getVariant, type Resource } from "@heroes/data";
import {
  actingPlayer,
  playersToAct,
  AUTOMATED_ASTROLOGERS,
  canReinforceAtSettlement,
  canRevisit,
  categoryOf,
  currentPlayer,
  discoverableTiles,
  fieldAt,
  getHero,
  getPlayer,
  heroLevel,
  hexKey,
  legalHeroMoves,
  marksAt,
  placementSlots,
  sameHex,
  sidePlayer,
  tileHexes,
  totalMp,
  buildable,
  handLimit,
  playerLevel,
  type AdventureAction,
  type AdventureEvent,
  type AdventureState,
  type Hex,
  type PlacedTile,
  type Player,
  type PlayerId,
  type Side,
} from "@heroes/engine";
import { ScenarioPanel } from "./ScenarioPanel.tsx";
import { useI18n, type Messages } from "../i18n.tsx";
import { assetImage, cardArt, cardImage, unitName } from "../cards.ts";
import { CombatView } from "./CombatScreen.tsx";
import { CardText, describeOp, HandPanel, ManualPanel, RefreshBox, SearchBox, TownPanel, TradePanel } from "./CardsPanels.tsx";
import { cardInfo, cardSide } from "@heroes/engine";
import { getHero as heroCard, getTile, getTown } from "@heroes/data";
import { Minimap } from "./shell/Minimap.tsx";
import { WorldMap3D, type FieldHighlight, type MapPick } from "./shell/WorldMap3D.tsx";
import { TownScreen } from "./TownScreen.tsx";

const PLAYER_COLORS = ["#d64541", "#3b82d6", "#2fa36b", "#c7a12a", "#9b59b6", "#e67e22"];
const RESOURCES: Resource[] = ["gold", "buildingMaterials", "valuables"];
const RES_ICON: Record<Resource, string> = { gold: "🪙", buildingMaterials: "🪨", valuables: "💎" };

type Pending = { kind: "discover" | "place"; center: Hex; tileId: string; rotation: number; tileIndex?: number };

/**
 * The adventure board. The game itself lives in the session (hotseat, host or guest): `onAction`
 * returns an error message or null, and `local` says which players sit at this screen.
 */
export function AdventureScreen({
  state,
  onAction,
  local,
  session,
  onExit,
}: {
  state: AdventureState;
  onAction: (action: AdventureAction) => string | null;
  local: (player: PlayerId) => boolean;
  session?: ReactNode;
  onExit?: () => void;
}) {
  const { t, lang, setLang } = useI18n();
  const a = t.adv;
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<Hex | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [placing, setPlacing] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"map" | "town" | "hero">("map");
  const [menu, setMenu] = useState<MapPick | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [legend, setLegend] = useState(false);
  const [hideHand, setHideHand] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const [focusHex, setFocusHex] = useState<Hex | null>(null);
  const recenter = (h: Hex | null = null) => {
    setFocusHex(h);
    setFocusKey((k) => k + 1);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA")) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "m") setTab("map");
      else if (k === "v") setTab("town");
      else if (k === "h") setTab("hero");
      else if (k === "l") setLegend((x) => !x);
      else if (k === "escape") setMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const playerColor = (id: string | null) => PLAYER_COLORS[state.players.findIndex((p) => p.id === id)] ?? "#888";
  const playerName = (id: string | null) => (id ? (state.players.find((p) => p.id === id)?.name ?? id) : a.neutrals);
  const heroName = (id: string) => {
    const h = state.heroes.find((x) => x.id === id);
    // Heroes of eliminated players are gone from the map: their id starts with the player id.
    if (!h) return playerName(id.slice(0, id.indexOf("-")) || id);
    return `${playerName(h.owner)}${h.kind === "secondary" ? ` (${a.secondary})` : ""}`;
  };

  const act = (action: AdventureAction) => {
    const err = onAction(action);
    setError(err);
    if (!err) {
      setPending(null);
      setPlacing(null);
    }
  };
  const myMove = playersToAct(state).some(local);

  const me = currentPlayer(state);
  const myHeroes = state.heroes.filter((h) => h.owner === me.id);
  const hero = myHeroes.find((h) => h.id === selected) ?? myHeroes[0] ?? null;
  const ph = state.phase;
  const inTurn = ph.type === "turn";
  const freeDiscover = ph.type === "choice" && ph.choice.kind === "discover" ? ph.choice : null;
  const moves = hero && inTurn ? legalHeroMoves(state, hero.id) : [];
  const discoverable =
    hero && ((inTurn && totalMp(hero) >= 1) || freeDiscover?.heroId === hero.id) ? discoverableTiles(state, hero.id) : [];
  const slots = hero && placing !== null && inTurn && totalMp(hero) >= 1 ? placementSlots(state, hero.id) : [];

  const startDiscover = (tile: PlacedTile) => {
    if (!hero) return;
    setPending({ kind: "discover", center: tile.center, tileId: tile.tileId, rotation: 0 });
  };

  const onField = (hex: Hex) => {
    if (!hero || pending) return;
    if (slots.length && placing !== null) {
      const slot = slots.find((s) => sameHex(s, hex) || tileHexes({ tileId: "", group: "far", center: s, rotation: 0, faceUp: true }).some((h) => sameHex(h, hex)));
      if (slot) {
        setPending({ kind: "place", center: slot, tileId: me.tileSupply[placing]!, rotation: 0, tileIndex: placing });
        return;
      }
    }
    if (moves.some((m) => sameHex(m, hex))) {
      act({ type: "move", heroId: hero.id, to: hex });
      return;
    }
    const tile = discoverable.find((t) => tileHexes(t).some((h) => sameHex(h, hex)));
    if (tile) startDiscover(tile);
    const clickedHero = state.heroes.find((h) => sameHex(h.pos, hex) && h.owner === me.id);
    if (clickedHero) setSelected(clickedHero.id);
  };

  // The camera follows the active hero when it moves.
  const heroPosKey = hero ? `${hero.id}:${hexKey(hero.pos)}` : "";
  useEffect(() => {
    setFocusHex(null);
    setFocusKey((k) => k + 1);
  }, [heroPosKey]);

  if (ph.type === "combat") {
    return <CombatPanel state={state} act={act} error={error} playerName={playerName} local={local} session={session} />;
  }

  const s = t.shell;
  const acting = actingPlayer(state);
  const hoverInfo = hover ? fieldAt(state, hover) : null;
  const viewer = local(me.id) ? me : (state.players.find((p) => local(p.id)) ?? me);
  const myTurnHere = inTurn && myMove;
  const viewerHero = state.heroes.find((h) => h.owner === viewer.id && h.kind === "main") ?? state.heroes.find((h) => h.owner === viewer.id) ?? null;
  const shownHero = myTurnHere ? hero : viewerHero;

  const highlights = new Map<string, FieldHighlight>();
  if (myMove) {
    for (const m of moves) highlights.set(hexKey(m), "move");
    for (const tile of discoverable) for (const h of tileHexes(tile)) highlights.set(hexKey(h), "discover");
  }

  const pickField = (p: MapPick) => {
    if (!myMove && !p) return;
    setMenu(p);
  };

  const menuView = menu ? buildMenu(menu.hex) : null;
  function buildMenu(hex: Hex) {
    const info = fieldAt(state, hex);
    const marks = marksAt(state, hex);
    const actions: { label: string; cost?: string; primary?: boolean; run: () => void }[] = [];
    const heroesHere = state.heroes.filter((h) => sameHex(h.pos, hex));
    const guarded = !!info?.tile.faceUp && !!info.field.difficulty && !marks.cleared && !marks.everFlagged && !marks.blackCube;
    if (myTurnHere && hero) {
      if (slots.length && placing !== null) {
        const slot = slots.find((sl) => tileHexes({ tileId: "", group: "far", center: sl, rotation: 0, faceUp: true }).some((h) => sameHex(h, hex)));
        if (slot) actions.push({ label: s.placeHere, cost: `1 ${s.mp}`, primary: true, run: () => onField(hex) });
      }
      const own = heroesHere.find((h) => h.owner === me.id && h.id !== hero.id);
      if (own) actions.push({ label: s.selectHero, run: () => setSelected(own.id) });
      if (moves.some((m) => sameHex(m, hex))) {
        const fight = guarded || heroesHere.some((h) => h.owner !== me.id);
        actions.push({ label: fight ? s.moveAttack : s.moveHere, cost: `1 ${s.mp}`, primary: true, run: () => act({ type: "move", heroId: hero.id, to: hex }) });
      }
      if (sameHex(hero.pos, hex) && canRevisit(state, hero.id)) actions.push({ label: s.revisit, run: () => act({ type: "revisit", heroId: hero.id }) });
    }
    if (myMove && hero) {
      const tile = discoverable.find((tl) => tileHexes(tl).some((h) => sameHex(h, hex)));
      if (tile) actions.push({ label: s.discoverTile, cost: freeDiscover ? undefined : `1 ${s.mp}`, primary: true, run: () => startDiscover(tile) });
    }
    if (info?.tile.faceUp && info.field.location === "town" && marks.flag === viewer.id) actions.push({ label: s.openTown, run: () => setTab("town") });
    const why = !actions.length && myTurnHere && hero ? (totalMp(hero) < 1 ? s.noMp : info?.tile.faceUp ? s.tooFar : null) : null;
    const faceUp = !!info?.tile.faceUp;
    const terrain = info && faceUp ? tileTerrain(info.tile.tileId) : null;
    return {
      title: faceUp ? `${a.loc(info!.field.location)}${info!.field.faction ? ` (${a.faction(info!.field.faction)})` : ""}` : s.hiddenTile,
      kind: faceUp ? `${terrain ? `${s.terrain} : ${terrain}` : ""} · ${info!.tile.tileId}` : s.hiddenTileHint,
      lines: [
        ...(guarded ? [s.guarded] : []),
        ...(marks.flag ? [s.owner(playerName(marks.flag))] : []),
        ...(marks.blackCube ? [a.visited] : []),
        ...heroesHere.map((h) => s.heroHere(playerName(h.owner))),
      ],
      actions,
      why,
    };
  }

  const ownTown = state.tiles
    .flatMap((tl) => (tl.faceUp ? tileHexes(tl) : []))
    .find((h) => fieldAt(state, h)?.field.location === "town" && marksAt(state, h).flag === viewer.id);
  const level = playerLevel(state, viewer.id);
  const lastRound = [...state.log].reverse().find((e) => e.type === "round-start");
  const resourceRound = lastRound?.type === "round-start" && lastRound.resourceRound;
  const nextIdx = state.players.findIndex((p) => p.id === me.id);
  const nextPlayer = state.players.slice(nextIdx + 1).find((p) => !p.eliminated);
  const todos: { label: string; go: () => void }[] = [];
  if (myTurnHere && hero) {
    if (moves.length) todos.push({ label: s.todoMove(moves.length), go: () => recenter() });
    if (discoverable.length) todos.push({ label: s.todoDiscover(discoverable.length), go: () => recenter() });
    if (canRevisit(state, hero.id)) todos.push({ label: s.todoRevisit, go: () => act({ type: "revisit", heroId: hero.id }) });
    if (!me.town.used.build && buildable(me).length) todos.push({ label: s.todoBuild, go: () => setTab("town") });
    if (!me.town.used.population) todos.push({ label: s.todoRecruit, go: () => setTab("town") });
    if (me.hand.length) todos.push({ label: s.todoCards(me.hand.length), go: () => setTab("hero") });
    if (me.tileSupply.length && totalMp(hero) >= 1) todos.push({ label: s.todoPlace, go: () => setPlacing(0) });
    todos.push({ label: s.todoEnd, go: () => act({ type: "end-turn" }) });
  }
  const showPhase = ph.type !== "turn";

  return (
    <div className="shell">
      <header className="shell-top">
        <div className="shell-logo">HEROES</div>
        <nav className="shell-tabs" aria-label={s.menuTitle}>
          {(
            [
              ["map", s.tabMap, "M"],
              ["town", s.tabTown, "V"],
              ["hero", s.tabHero, "H"],
            ] as const
          ).map(([k, label, key]) => (
            <button key={k} className={`shell-tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>
              {label} <span className="kbd">{key}</span>
            </button>
          ))}
        </nav>
        <div className="shell-spacer" />
        <div className="shell-res">
          {RESOURCES.map((r) => (
            <span key={r} title={a[r]}>
              <ResIcon r={r} /> {viewer.resources[r]} <small>+{viewer.production[r]}</small>
            </span>
          ))}
        </div>
        <div className="shell-players">
          {state.players.map((p) => (
            <span
              key={p.id}
              className={`shell-player ${p.id === acting ? "acting" : ""} ${p.eliminated ? "out" : ""}`}
              style={{ borderColor: p.id === acting ? playerColor(p.id) : undefined }}
              title={`${p.name} · ${a.faction(p.faction)}`}
            >
              <i style={{ background: playerColor(p.id) }} />
              {p.name}
              {local(p.id) && <em> · {s.you}</em>}
            </span>
          ))}
        </div>
        <div className="shell-menu-wrap">
          <button className="btn small" aria-label={s.menu} onClick={() => setMenuOpen(!menuOpen)}>
            ☰
          </button>
          {menuOpen && (
            <div className="shell-popover">
              <button className="btn" onClick={() => setLang(lang === "fr" ? "en" : "fr")}>
                {t.language}
              </button>
              {onExit && (
                <button className="btn" onClick={onExit}>
                  {s.exit}
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      <div className="shell-round">
        <strong>{s.roundOf(state.round, state.maxRounds)}</strong>
        {resourceRound && <span className="good"> · {s.resourceRound}</span>}
        <span className="sep" />
        <span className="step done">✓ {s.stepRound}</span>
        <span className={`step ${ph.type === "refresh" ? "now" : "done"}`}>{ph.type === "refresh" ? "" : "✓ "}{s.stepRefresh}</span>
        <span className={`step ${ph.type !== "refresh" && ph.type !== "over" ? "now" : ""}`}>{s.stepActions(playerName(acting))}</span>
        <span className="step">{s.stepEnd}</span>
        {nextPlayer && <span className="step muted">› {s.next(nextPlayer.name)}</span>}
        <span className="shell-spacer" />
        <span className="muted">{s.tokens} :</span>
        <span className={`token-chip ${viewer.town.used.build ? "used" : ""}`}>{s.tokenBuild}</span>
        <span className={`token-chip ${viewer.town.used.population ? "used" : ""}`}>{s.tokenPop}</span>
      </div>

      <div className="shell-body">
        {tab === "map" && (
          <>
            <main className="shell-map" onMouseLeave={() => setHover(null)}>
              <WorldMap3D
                state={state}
                playerColor={playerColor}
                highlights={highlights}
                slots={myTurnHere ? slots : []}
                pending={pending ? { kind: pending.kind, center: pending.center, tileId: pending.tileId, rotation: pending.rotation } : null}
                selectedHex={menu?.hex ?? null}
                selectedHeroId={hero?.id ?? null}
                focus={focusHex ?? shownHero?.pos ?? { q: 0, r: 0 }}
                focusKey={focusKey}
                onPick={pickField}
                onHover={setHover}
              />
              {hoverInfo && !menu && (
                <div className="map-hover">
                  <FieldDetails state={state} hex={hover!} t={t} playerName={playerName} />
                </div>
              )}
              {menu && menuView && (
                <div className="map-menu" style={menuPos(menu)} role="dialog" aria-label={menuView.title}>
                  <div className="map-menu-head">
                    <div>
                      <div className="lbl">{menuView.kind}</div>
                      <div className="map-menu-title">{menuView.title}</div>
                    </div>
                    <button className="btn small ghost" aria-label={s.close} onClick={() => setMenu(null)}>
                      ✕
                    </button>
                  </div>
                  {menuView.lines.length > 0 && <div className="map-menu-info">{menuView.lines.join(" · ")}</div>}
                  <div className="map-menu-actions">
                    {menuView.actions.map((x, i) => (
                      <button
                        key={i}
                        className={`btn ${x.primary ? "primary" : ""}`}
                        onClick={() => {
                          x.run();
                          setMenu(null);
                        }}
                      >
                        <span>{x.label}</span>
                        {x.cost && <span className="cost">{x.cost}</span>}
                      </button>
                    ))}
                    {!menuView.actions.length && <p className="muted small">{menuView.why ?? s.noAction}</p>}
                  </div>
                </div>
              )}
              {pending && (
                <div className="map-pending panel">
                  <strong>{pending.kind === "discover" ? a.discoverTitle : a.placeTitle}</strong>
                  <button className="btn" onClick={() => setPending({ ...pending, rotation: (pending.rotation + 5) % 6 })}>
                    ⟲ {a.rotate}
                  </button>
                  <button className="btn" onClick={() => setPending({ ...pending, rotation: (pending.rotation + 1) % 6 })}>
                    ⟳ {a.rotate}
                  </button>
                  <button
                    className="btn primary"
                    onClick={() =>
                      hero &&
                      act(
                        pending.kind === "discover"
                          ? { type: "discover", heroId: hero.id, center: pending.center, rotation: pending.rotation }
                          : { type: "place-tile", heroId: hero.id, tileIndex: pending.tileIndex!, center: pending.center, rotation: pending.rotation },
                      )
                    }
                  >
                    {a.confirm}
                  </button>
                  <button className="btn ghost" onClick={() => setPending(null)}>
                    {a.cancel}
                  </button>
                </div>
              )}
              <div className="map-tools">
                <button className="btn" onClick={() => setLegend(!legend)}>
                  {s.legend} <span className="kbd">L</span>
                </button>
                <button className="btn" onClick={() => recenter()}>
                  {s.recenter}
                </button>
                {myTurnHere &&
                  me.tileSupply.map((id, i) => (
                    <button key={id} className={`btn ${placing === i ? "primary" : ""}`} disabled={!hero || totalMp(hero) < 1} onClick={() => setPlacing(placing === i ? null : i)}>
                      {a.placeTile} ({id})
                    </button>
                  ))}
              </div>
              {legend && (
                <div className="map-legend panel">
                  <h3>{s.legend}</h3>
                  <ul>
                    <li><i className="lg hero" style={{ background: playerColor(viewer.id) }} />{s.legHero}</li>
                    <li><i className="lg hero" style={{ background: state.players.find((p) => p.id !== viewer.id) ? playerColor(state.players.find((p) => p.id !== viewer.id)!.id) : "#888" }} />{s.legEnemy}</li>
                    <li><i className="lg guard" />{s.legGuard}</li>
                    <li><i className="lg flag" style={{ background: playerColor(viewer.id) }} />{s.legFlag}</li>
                    <li><i className="lg hex move" />{s.legMove}</li>
                    <li><i className="lg hex discover" />{s.legDiscover}</li>
                    <li><i className="lg hex hidden" />{s.legHidden}</li>
                    <li><i className="lg cube" />{s.legVisited}</li>
                  </ul>
                  <p className="muted small">{s.mapHelp}</p>
                </div>
              )}
            </main>
            <aside className="shell-rail">
              <div className="panel minimap-panel">
                <Minimap state={state} playerColor={playerColor} onGo={(h) => recenter(h)} label={s.minimap} />
              </div>
              {session}
              {error && <p className="error">{error}</p>}
              {myTurnHere && (
                <div className="panel todo">
                  <h3>{s.todo}</h3>
                  <p className="muted small">{s.todoHint}</p>
                  {todos.map((x, i) => (
                    <button key={i} className="todo-item" onClick={x.go}>
                      {x.label}
                    </button>
                  ))}
                </div>
              )}
              {!myMove && ph.type !== "over" && (
                <div className="panel phase waiting">
                  <p>{t.net.waitingFor(playersToAct(state).map(playerName).join(", "))}</p>
                </div>
              )}
              {myTurnHere && <TradePanel player={me} act={act} />}
              <ScenarioPanel
                state={state}
                player={local(me.id) && !(me.id in state.ai.heroes) ? me.id : (state.players.find((p) => local(p.id))?.id ?? null)}
                onAction={act}
              />
              <AstrologersBox state={state} t={t} />
              {state.players.map((p, i) => (
                <PlayerBox key={p.id} state={state} player={p} color={PLAYER_COLORS[i]!} t={t} />
              ))}
              <AdventureLog state={state} t={t} heroName={heroName} playerName={playerName} />
            </aside>
          </>
        )}
        {tab === "town" && (
          <main className="shell-page">
            {error && <p className="error">{error}</p>}
            <TownScreen state={state} player={viewer} act={act} onClose={() => setTab("map")} inline />
          </main>
        )}
        {tab === "hero" && (
          <main className="shell-page shell-hero">
            <section className="panel hero-sheet">
              {shownHero && (
                <>
                  <img src={assetImage(heroCard(viewer.hero).image) ?? ""} alt={heroCard(viewer.hero).name} />
                  <h2>{heroCard(viewer.hero).name}</h2>
                  <p>
                    {a.level} {heroLevel(state, shownHero)} · {totalMp(shownHero)} {s.mp} · {a.morale} : {a.moraleValue(viewer.morale)}
                  </p>
                </>
              )}
              <h3>{s.army}</h3>
              <div className="army-row">
                {viewer.army.map((u, i) => (
                  <span key={i} className="army-chip" title={`${unitName(u.unitId)} (${getVariant(u.unitId, u.variant).label})`}>
                    {cardImage(u.unitId, u.variant) && <img src={cardImage(u.unitId, u.variant)!} alt="" />}
                    <span>
                      {unitName(u.unitId)} <em>{getVariant(u.unitId, u.variant).label}</em>
                    </span>
                  </span>
                ))}
              </div>
            </section>
            <section className="hero-cards">
              {error && <p className="error">{error}</p>}
              {hideHand ? (
                <div className="panel">
                  <p className="muted">{s.hideHand}</p>
                </div>
              ) : (
                <HandPanel state={state} player={viewer} act={act} context={{ combat: null, side: null, unitNames: new Map() }} />
              )}
              {myTurnHere && <ManualPanel player={me} act={act} />}
            </section>
          </main>
        )}
      </div>

      <footer className="shell-bottom">
        <div className="bb-hero">
          {shownHero && (
            <>
              <button className="bb-portrait" onClick={() => setTab("hero")} title={s.heroSheet}>
                <img src={assetImage(heroCard(viewer.hero).image) ?? ""} alt="" />
              </button>
              <div>
                <strong>{heroCard(viewer.hero).name}</strong> <span className="muted">· {s.level} {heroLevel(state, shownHero)}</span>
                <div className="mp-pips" aria-label={`${totalMp(shownHero)} ${s.mp}`}>
                  {s.mp}
                  {Array.from({ length: Math.max(totalMp(shownHero), 0) }, (_, i) => (
                    <i key={i} />
                  ))}
                  <b>{totalMp(shownHero)}</b>
                </div>
                <div className="bb-army">
                  {viewer.army.slice(0, 7).map((u, i) =>
                    cardImage(u.unitId, u.variant) ? <img key={i} src={cardImage(u.unitId, u.variant)!} alt={unitName(u.unitId)} title={unitName(u.unitId)} /> : null,
                  )}
                </div>
              </div>
            </>
          )}
        </div>
        <div className="bb-hand">
          <div className="bb-hand-head">
            <span className="muted">{s.hand(viewer.hand.length, handLimit(level))}</span>
            <button className="btn small" onClick={() => setHideHand(!hideHand)}>
              {hideHand ? s.showHand : s.hideHand}
            </button>
          </div>
          <div className="bb-fan">
            {viewer.hand.map((c, i) => {
              const n = viewer.hand.length;
              const r = (i - (n - 1) / 2) * 5;
              const art = hideHand ? `${import.meta.env.BASE_URL}cards/adventure-back.webp` : cardArt(c);
              return (
                <button
                  key={`${c}-${i}`}
                  className="fan-card"
                  style={{ transform: `translateY(${Math.abs(i - (n - 1) / 2) * 6}px) rotate(${r}deg)` }}
                  onClick={() => setTab("hero")}
                  aria-label={hideHand ? "?" : cardInfo(c).name}
                >
                  {art ? <img src={art} alt="" /> : <span>{hideHand ? "?" : cardInfo(c).name}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <div className="bb-right">
          <div className="bb-piles">
            <button className="pile" onClick={() => setTab("hero")}>
              <span className="pile-card back">
                <img src={`${import.meta.env.BASE_URL}cards/adventure-back.webp`} alt="" />
              </span>
              {s.deck} <b>{viewer.deck.length}</b>
            </button>
            <button className="pile" onClick={() => setTab("hero")}>
              <span className="pile-card">{viewer.discard.length && !hideHand ? <img src={cardArt(viewer.discard[viewer.discard.length - 1]!) ?? ""} alt="" /> : null}</span>
              {s.discard} <b>{viewer.discard.length}</b>
            </button>
          </div>
          <button className="btn primary end-turn" disabled={!myTurnHere} onClick={() => act({ type: "end-turn" })}>
            {myTurnHere ? s.endTurn : myMove ? s.decision : s.notYourTurn}
          </button>
        </div>
      </footer>

      {showPhase && (myMove || ph.type === "over") && (
        <div className="shell-modal">
          <div className="shell-modal-box">
            <div className="lbl">{s.decision}</div>
            {error && <p className="error">{error}</p>}
            <PhaseBox state={state} act={act} heroName={heroName} playerName={playerName} />
          </div>
        </div>
      )}
    </div>
  );
}

/** Keeps the field menu inside the window, next to the click. */
function menuPos(p: MapPick): React.CSSProperties {
  const w = 300;
  const left = p.x + 24 + w > window.innerWidth ? p.x - w - 24 : p.x + 24;
  const top = Math.min(Math.max(70, p.y - 60), window.innerHeight - 320);
  return { position: "fixed", left, top, width: w };
}

function ResIcon({ r }: { r: Resource }) {
  if (r === "gold")
    return (
      <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
        <circle cx="9" cy="9" r="7.5" fill="#e8b53a" stroke="#7a5a12" />
      </svg>
    );
  if (r === "buildingMaterials")
    return (
      <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
        <path d="M2 14 L6 5 L11 8 L16 14 Z" fill="#9a958c" stroke="#55514b" />
      </svg>
    );
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
      <path d="M9 2 L15 7 L9 16 L3 7 Z" fill="#62b3f0" stroke="#22608f" />
    </svg>
  );
}

const TERRAIN_FR: Record<string, string> = {
  Grass: "prairie",
  Dirt: "terre",
  Snow: "neige",
  Swamp: "marais",
  Rough: "rocailleux",
  Highlands: "hautes terres",
  Subterranean: "souterrain",
  Water: "eau",
  "Elemental Fire": "plan du feu",
  "Elemental Water": "plan de l'eau",
  "Elemental Air": "plan de l'air",
  "Elemental Earth": "plan de la terre",
};
function tileTerrain(tileId: string): string | null {
  try {
    const terrain = getTile(tileId).terrain;
    return TERRAIN_FR[terrain] ?? terrain;
  } catch {
    return null;
  }
}

function FieldDetails({ state, hex, t, playerName }: { state: AdventureState; hex: Hex; t: Messages; playerName: (id: string | null) => string }) {
  const a = t.adv;
  const info = fieldAt(state, hex)!;
  if (!info.tile.faceUp) return <p className="muted">?</p>;
  const m = marksAt(state, hex);
  const f = info.field;
  const roman = ["", "I", "II", "III", "IV", "V", "VI", "VII"];
  return (
    <div>
      <strong>
        {a.loc(f.location)}
        {f.faction && ` (${a.faction(f.faction)})`}
      </strong>{" "}
      <span className="muted">· {info.tile.tileId}</span>
      {f.difficulty && !m.cleared && !m.everFlagged && !m.blackCube && <div className="warn">{a.guarded(roman[f.difficulty]!)}</div>}
      {m.flag && <div>{a.flaggedBy(playerName(m.flag))}</div>}
      {m.blackCube && <div className="muted">{a.visited}</div>}
      {categoryOf(f.location) === "revisitable" && <div className="muted">↻</div>}
    </div>
  );
}

function AstrologersBox({ state, t }: { state: AdventureState; t: Messages }) {
  const id = state.astrologers.current;
  if (!id) return null;
  const card = astrologers.find((c) => c.id === id);
  if (!card) return null;
  return (
    <div className="panel astro">
      <h3>
        {t.adv.astrologers} : {card.name}
      </h3>
      <p lang="en">{card.effect}</p>
      <p className="muted">{AUTOMATED_ASTROLOGERS.has(id) ? t.adv.automated : t.adv.manual}</p>
    </div>
  );
}

function PlayerBox({ state, player, color, t }: { state: AdventureState; player: Player; color: string; t: Messages }) {
  const a = t.adv;
  const heroes = state.heroes.filter((h) => h.owner === player.id);
  return (
    <div className={`panel player-box ${player.eliminated ? "out" : ""}`} style={{ borderLeft: `4px solid ${color}` }}>
      <h3>
        {player.name} <span className="muted">· {a.faction(player.faction)} · {heroCard(player.hero).name}</span>
        {player.eliminated && <span className="error"> · {a.eliminated}</span>}
      </h3>
      <div className="res-row">
        {RESOURCES.map((r) => (
          <span key={r} title={a[r]}>
            {RES_ICON[r]} {player.resources[r]} <span className="muted">(+{player.production[r]})</span>
          </span>
        ))}
      </div>
      <div className="muted small">
        {a.morale} : {a.moraleValue(player.morale)}
        {heroes.map((h) => (
          <span key={h.id}>
            {" "}
            · {h.kind === "main" ? a.main : a.secondary} {a.level} {heroLevel(state, h)}, {totalMp(h)} {a.mp}
          </span>
        ))}
      </div>
      <div className="army-row">
        {player.army.map((u, i) => (
          <span key={i} className="army-chip" title={`${unitName(u.unitId)} (${getVariant(u.unitId, u.variant).label})`}>
            {cardImage(u.unitId, u.variant) && <img src={cardImage(u.unitId, u.variant)!} alt="" />}
            <span>
              {unitName(u.unitId)} <em>{getVariant(u.unitId, u.variant).label}</em>
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

function PhaseBox({
  state,
  act,
  heroName,
  playerName,
}: {
  state: AdventureState;
  act: (a: AdventureAction) => void;
  heroName: (id: string) => string;
  playerName: (id: string | null) => string;
}) {
  const { t } = useI18n();
  const a = t.adv;
  const ph = state.phase;
  if (ph.type === "over") {
    return (
      <div className="panel phase over">
        <h3>{a.gameOver}</h3>
        <p>{ph.winners.length ? a.winners(ph.winners.map(playerName).join(", ")) : a.noWinner}</p>
      </div>
    );
  }
  if (ph.type === "siege-decision") {
    return (
      <div className="panel phase">
        <h3>{a.siegeTitle(heroName(ph.heroId), playerName(ph.defender))}</h3>
        <p className="muted">{a.siegeHint}</p>
        <div className="buttons">
          <button className="btn primary" onClick={() => act({ type: "siege", defend: true })}>
            {a.defend}
          </button>
          <button className="btn" onClick={() => act({ type: "siege", defend: false })}>
            {a.letFall}
          </button>
        </div>
      </div>
    );
  }
  if (ph.type === "combat-setup") return <CombatSetupBox key={ph.side} state={state} act={act} playerName={playerName} />;
  if (ph.type === "refresh") return <RefreshBox key={ph.player} state={state} act={act} />;
  if (ph.type === "search") return <SearchBox state={state} act={act} />;
  if (ph.type !== "choice") return null;
  const c = ph.choice;
  const player = getPlayer(state, getHero(state, c.heroId).owner);
  if (c.kind === "options") {
    return (
      <div className="panel phase choice">
        <h3>
          {player.name} · {t.cards.sources[c.source] ?? a.loc(c.source)}
        </h3>
        <div className="op-list">
          {c.options.map((op, i) => (
            <button key={i} className="btn op" onClick={() => act({ type: "choose", option: i })}>
              {describeOp(op, player, t)}
            </button>
          ))}
        </div>
      </div>
    );
  }
  const dieLabel = (f: string) =>
    ({ experience: a.dieExperience, artifact: a.dieArtifact, resource: a.dieResource, resource2: a.dieResource2 })[f] ?? f;
  return (
    <div className="panel phase choice">
      <h3>{a.choice}</h3>
      {c.kind === "resource-die" && (
        <>
          <p>{a.pickDie}</p>
          <div className="buttons">
            {c.faces.map((f, i) => (
              <button key={i} className="btn" onClick={() => act({ type: "choose", option: i })}>
                {f.amount} {RES_ICON[f.resource]}
              </button>
            ))}
          </div>
        </>
      )}
      {c.kind === "treasure-die" && (
        <>
          <p>{a.pickDie}</p>
          <div className="buttons">
            {c.faces.map((f, i) => (
              <button key={i} className="btn" onClick={() => act({ type: "choose", option: i })}>
                {dieLabel(f)}
              </button>
            ))}
          </div>
        </>
      )}
      {c.kind === "pandora" && (
        <>
          <p>{a.pandora}</p>
          <div className="buttons">
            <button className="btn" onClick={() => act({ type: "choose", option: 0 })}>
              {a.pandoraTreasure}
            </button>
            <button className="btn" onClick={() => act({ type: "choose", option: 1 })}>
              {a.pandoraResource}
            </button>
          </div>
        </>
      )}
      {c.kind === "mystical-garden" && (
        <>
          <p>{a.garden}</p>
          <div className="buttons">
            <button className="btn" onClick={() => act({ type: "choose", option: 0 })}>
              {a.gardenGold}
            </button>
            <button className="btn" onClick={() => act({ type: "choose", option: 1 })}>
              {a.gardenValuables}
            </button>
          </div>
        </>
      )}
      {c.kind === "tree-of-knowledge" && (
        <>
          <p>{a.tree}</p>
          <div className="buttons">
            <button className="btn" disabled={player.resources.valuables < 3} onClick={() => act({ type: "choose", option: 0 })}>
              {a.treeValuables}
            </button>
            <button className="btn" disabled={player.resources.gold < 10} onClick={() => act({ type: "choose", option: 1 })}>
              {a.treeGold}
            </button>
            <button className="btn ghost" onClick={() => act({ type: "choose", option: 2 })}>
              {a.decline}
            </button>
          </div>
        </>
      )}
      {c.kind === "settlement" && (
        <>
          <p>{a.settlementTitle}</p>
          {c.free && <p className="muted">{a.settlementFree}</p>}
          <div className="buttons">
            {RESOURCES.map((r) => (
              <button key={r} className="btn" onClick={() => act({ type: "settlement", resource: r })}>
                {RES_ICON[r]} {a[r]}
              </button>
            ))}
            {player.army.map((u, i) =>
              canReinforceAtSettlement(u) ? (
                <button key={i} className="btn" onClick={() => act({ type: "settlement-reinforce", armyIndex: i })}>
                  {a.reinforce(unitName(u.unitId))}
                  {!c.free && ` (${Math.ceil((getVariant(u.unitId, "pack").cost?.gold ?? 0) / 2)} ${RES_ICON.gold})`}
                </button>
              ) : null,
            )}
          </div>
        </>
      )}
      {c.kind === "discover" && <p>{a.discoverChoice}</p>}
    </div>
  );
}

function CombatSetupBox({
  state,
  act,
  playerName,
}: {
  state: AdventureState;
  act: (a: AdventureAction) => void;
  playerName: (id: string | null) => string;
}) {
  const { t } = useI18n();
  const a = t.adv;
  const ph = state.phase;
  if (ph.type !== "combat-setup") throw new Error("not in combat setup");
  const owner = sidePlayer(state, ph.context, ph.side)!;
  const army = getPlayer(state, owner).army;
  const [picks, setPicks] = useState<{ armyIndex: number; line: "back" | "front" }[]>(() =>
    army.slice(0, 5).map((u, i) => ({ armyIndex: i, line: getVariant(u.unitId, u.variant).type === "ranged" ? "back" : "front" })),
  );
  const foe = ph.context.foe;
  const toggle = (i: number) => {
    const has = picks.find((p) => p.armyIndex === i);
    if (has) setPicks(picks.filter((p) => p.armyIndex !== i));
    else if (picks.length < 5) {
      const u = army[i]!;
      setPicks([...picks, { armyIndex: i, line: getVariant(u.unitId, u.variant).type === "ranged" ? "back" : "front" }]);
    }
  };
  return (
    <div className="panel phase combat-setup" key={`${ph.side}-${owner}`}>
      <h3>{a.combatSetup(playerName(owner))}</h3>
      {foe.kind === "neutral" && (
        <>
          <p className="muted">{a.foes}</p>
          <div className="army-row">
            {foe.units.map((u, i) => (
              <span key={i} className="army-chip">
                {cardImage(u.unitId, u.variant) && <img src={cardImage(u.unitId, u.variant)!} alt="" />}
                <span>{unitName(u.unitId)}</span>
              </span>
            ))}
          </div>
        </>
      )}
      <ol className="picks">
        {army.map((u, i) => {
          const pick = picks.find((p) => p.armyIndex === i);
          return (
            <li key={i} className={`pick ${pick ? "" : "off"}`}>
              <input type="checkbox" checked={!!pick} onChange={() => toggle(i)} />
              <span className="pick-name">
                {unitName(u.unitId)} <em className="muted">{getVariant(u.unitId, u.variant).label}</em>
              </span>
              {pick && (
                <div className="segmented small">
                  {(["back", "front"] as const).map((l) => (
                    <button
                      key={l}
                      className={pick.line === l ? "on" : ""}
                      onClick={() => setPicks(picks.map((p) => (p.armyIndex === i ? { ...p, line: l } : p)))}
                    >
                      {l === "back" ? t.backline : t.frontline}
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <button className="btn primary" disabled={picks.length === 0} onClick={() => act({ type: "combat-setup", picks })}>
        {a.startFight}
      </button>
    </div>
  );
}

function CombatPanel({
  state,
  act,
  error,
  playerName,
  local,
  session,
}: {
  state: AdventureState;
  act: (a: AdventureAction) => void;
  error: string | null;
  playerName: (id: string | null) => string;
  local: (player: PlayerId) => boolean;
  session?: ReactNode;
}) {
  const { t } = useI18n();
  const a = t.adv;
  const ph = state.phase;
  if (ph.type !== "combat") throw new Error("not in combat");
  const combat = ph.combat;
  const names = new Map<string, string>();
  const addUid = (uid: string) => names.set(uid, unitName(uid.slice(uid.indexOf("-") + 1)));
  for (const u of combat.units) addUid(u.uid);
  for (const e of combat.log) {
    if ("uid" in e) addUid(e.uid);
    if (e.type === "attack") {
      addUid(e.attackerUid);
      addUid(e.targetUid);
    }
  }
  const sideNames: Record<Side, string> = {
    attacker: playerName(sidePlayer(state, ph.context, "attacker")),
    defender: playerName(sidePlayer(state, ph.context, "defender")),
  };
  const hero = getHero(state, ph.context.attackerHero);
  const cph = combat.phase;
  const activeSide = cph.type === "activation" ? combat.units.find((u) => u.uid === cph.uid)?.side : undefined;
  const canSurrender = ph.context.foe.kind !== "neutral" && activeSide !== undefined;
  return (
    <div className="adventure-combat">
      <h2>
        {sideNames.attacker} {a.vs} {sideNames.defender}
      </h2>
      {session}
      {error && <p className="error">{error}</p>}
      {!playersToAct(state).some(local) && <p className="muted">{t.net.waitingFor(playersToAct(state).map(playerName).join(", "))}</p>}
      <CombatView
        state={combat}
        onAction={(action) => act({ type: "combat", action })}
        cards={null}
        names={names}
        sideNames={sideNames}
        canContinue={totalMp(hero) >= 1}
        extra={
          <>
            {cph.type === "round-end" && totalMp(hero) < 1 && <p className="warn">{a.noMpToContinue}</p>}
            {canSurrender && (
              <button className="btn" onClick={() => act({ type: "surrender", side: activeSide! })}>
                {a.surrender} · {sideNames[activeSide!]}
              </button>
            )}
            {(["attacker", "defender"] as const).map((side) => {
              const owner = sidePlayer(state, ph.context, side);
              if (!owner || !local(owner) || cardSide(state, ph.context, owner) !== side) return null;
              return (
                <HandPanel
                  key={side}
                  state={state}
                  player={getPlayer(state, owner)}
                  act={act}
                  context={{ combat, side, unitNames: names }}
                />
              );
            })}
          </>
        }
      />
    </div>
  );
}

function AdventureLog({
  state,
  t,
  heroName,
  playerName,
}: {
  state: AdventureState;
  t: Messages;
  heroName: (id: string) => string;
  playerName: (id: string | null) => string;
}) {
  const a = t.adv;
  const res = (r: Partial<Record<Resource, number>>) =>
    Object.entries(r)
      .filter(([, n]) => n)
      .map(([k, n]) => `${n} ${RES_ICON[k as Resource]}`)
      .join(", ") || "0";
  const describe = (e: AdventureEvent): string | null => {
    switch (e.type) {
      case "round-start":
        return a.ev.roundStart(e.round, e.resourceRound);
      case "income":
        return a.ev.income(playerName(e.player), res(e.gained));
      case "astrologers":
        return a.ev.astrologers(astrologers.find((c) => c.id === e.card)?.name ?? e.card);
      case "turn-start":
        return a.ev.turnStart(playerName(e.player));
      case "move":
        return null;
      case "discover":
        return a.ev.discover(heroName(e.heroId), e.tileId);
      case "place-tile":
        return a.ev.placeTile(heroName(e.heroId), e.tileId);
      case "visit": {
        const f = fieldAt(state, e.hex)?.field;
        return a.ev.visit(heroName(e.heroId), a.loc(f?.location ?? e.location));
      }
      case "gain":
        return a.ev.gain(playerName(e.player), res(e.resources));
      case "pay":
        return a.ev.pay(playerName(e.player), res(e.resources));
      case "production":
        return a.ev.production(playerName(e.player), RES_ICON[e.resource], e.delta);
      case "flag":
        return a.ev.flag(playerName(e.player), a.loc(e.location));
      case "experience":
        return a.ev.experience(heroName(e.heroId), e.amount, e.level);
      case "morale":
        return a.ev.morale(playerName(e.player), a.moraleValue(e.morale));
      case "mp":
        return a.ev.mp(heroName(e.heroId), e.amount);
      case "dice":
        return a.ev.dice(
          e.faces
            .map((f) => (typeof f === "string" ? f : `${f.amount} ${RES_ICON[f.resource]}`))
            .join(" / "),
        );
      case "not-automated":
        return a.ev.notAutomated(a.loc(e.location));
      case "quick-combat":
        return a.ev.quickCombat(heroName(e.heroId));
      case "combat-start":
        return a.ev.combatStart(heroName(e.heroId));
      case "combat-end":
        return a.ev.combatEnd(heroName(e.heroId), a.ev.outcomes[e.outcome] ?? e.outcome);
      case "hero-defeated":
        return a.ev.heroDefeated(heroName(e.heroId));
      case "army-reset":
        return a.ev.armyReset(playerName(e.player));
      case "eliminated":
        return a.ev.eliminated(playerName(e.player));
      case "victory-condition":
        return a.ev.victoryCondition(playerName(e.player));
      case "game-over":
        return a.ev.gameOver;
      case "ai-card":
        return t.ai.cardEv(
          playerName(e.player),
          e.card,
          e.spell ? t.ai.spellEv(cardInfo(e.spell).name) : e.skill ? t.ai.skillEv(cardInfo(e.skill.includes(":") ? e.skill : `ability:${e.skill}`).name) : "",
        );
      case "level-up":
        return t.cards.ev.levelUp(playerName(e.player), e.level);
      case "draw":
        return t.cards.ev.draw(playerName(e.player), e.n);
      case "gain-card":
        return t.cards.ev.gainCard(playerName(e.player), cardInfo(e.card).name);
      case "remove-card":
        return t.cards.ev.removeCard(playerName(e.player), cardInfo(e.card).name);
      case "play-card":
        return t.cards.ev.playCard(playerName(e.player), cardInfo(e.card).name, e.automated);
      case "build": {
        const p = state.players.find((x) => x.id === e.player);
        const b = p ? getTown(p.faction).buildings.find((x) => x.slot === e.slot)?.name : e.slot;
        return t.cards.ev.build(playerName(e.player), b ?? e.slot);
      }
      case "recruit":
        return t.cards.ev.recruit(playerName(e.player), unitName(e.unitId), e.variant === "pack");
      case "hire-hero":
        return t.cards.ev.hire(playerName(e.player));
      case "trade":
        return t.cards.ev.trade(playerName(e.player), RES_ICON[e.sell], RES_ICON[e.buy], e.times);
      case "building-effect": {
        const p = state.players.find((x) => x.id === e.player);
        const b = p ? getTown(p.faction).buildings.find((x) => x.slot === e.slot)?.name : e.slot;
        return t.cards.ev.buildingEffect(playerName(e.player), b ?? e.slot);
      }
    }
  };
  const lines = state.log
    .map((e, i) => ({ i, e, text: describe(e) }))
    .filter((l) => l.text)
    .slice(-60)
    .reverse();
  return (
    <div className="panel log">
      <h3>{a.log}</h3>
      <ol>
        {lines.map((l) => (
          <li key={l.i} className={`ev-${l.e.type}`}>
            {l.text}
          </li>
        ))}
      </ol>
    </div>
  );
}
