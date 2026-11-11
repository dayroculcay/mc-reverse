// Browser entry point: wires the simulation (core/) to the renderer, input,
// HUD, sound and save. The simulation runs at a fixed 20 ticks per second;
// rendering interpolates between ticks at the display's frame rate.
import { Simulation } from './core/simulation.js';
import { TICK_MS } from './core/constants.js';
import { WorldRenderer } from './render/renderer.js';
import { InputController } from './client/input.js';
import { Hud } from './client/hud.js';
import { SoundEngine } from './client/audio.js';
import { loadSave, writeSave, clearSave } from './client/save.js';
import { Chat } from './client/chat.js';
import { InventoryScreen } from './client/inventoryScreen.js';
import { INVENTORY_SIZE } from './core/inventory.js';
import { itemDef } from './core/items.js';
import { connect, RemoteSim } from './client/net.js';
import { skyExposed } from './core/hostiles.js';

const validInventory = (inv) => Array.isArray(inv) && inv.length === INVENTORY_SIZE
  && inv.every((s) => s === null || (itemDef(s?.item) && Number.isInteger(s.count) && s.count > 0));

const params = new URLSearchParams(location.search);
const MAX_TICKS_PER_FRAME = 5;
const SAVE_INTERVAL_MS = 10000;
const loadRadius = Number(params.get('radius') ?? 8);

const NAME_RE = /^[A-Za-z0-9_-]{1,16}$/;
const NAME_KEY = 'voxel-sandbox:name';

/** The name to suggest: ?name=..., else the one remembered in this browser, else a random one. */
function suggestedName() {
  let name = params.get('name');
  try {
    if (!NAME_RE.test(name ?? '')) name = localStorage.getItem(NAME_KEY);
  } catch { /* storage blocked */ }
  return NAME_RE.test(name ?? '') ? name : `Player${Math.floor(Math.random() * 9000 + 1000)}`;
}

/**
 * Start screen: ask for a name before joining. Resolves with the chosen name
 * once the player presses Play (or Enter). ?autostart skips it (tests).
 */
function askForName() {
  const screen = document.getElementById('start');
  const field = document.getElementById('name-input');
  const error = document.getElementById('name-error');
  field.value = suggestedName();
  if (params.has('autostart') || params.has('shot')) return Promise.resolve({ name: field.value, byUser: false });
  screen.hidden = false;
  field.focus();
  field.select();
  return new Promise((resolve) => {
    const go = () => {
      const name = field.value.trim();
      if (!NAME_RE.test(name)) {
        error.textContent = 'Use 1–16 letters, numbers, _ or -';
        field.focus();
        return;
      }
      try {
        localStorage.setItem(NAME_KEY, name);
      } catch { /* storage blocked: still play */ }
      screen.hidden = true;
      resolve({ name, byUser: true });
    };
    document.getElementById('play').addEventListener('click', go);
    field.addEventListener('keydown', (e) => {
      error.textContent = '';
      if (e.key === 'Enter') go();
    });
  });
}

const start = await askForName();

// Join the host that served this page; fall back to single-player if there isn't one.
let sim = null;
let save = null;
let PLAYER_ID = 'local';
const netStatus = document.getElementById('net-status');
if (!params.has('offline') && location.protocol.startsWith('http')) {
  try {
    const { ws, welcome } = await connect(`ws://${location.host}/ws`, start.name);
    sim = new RemoteSim(ws, welcome, { loadRadius });
    PLAYER_ID = welcome.id;
  } catch {
    sim = null; // no host: play offline
  }
}
const networked = Boolean(sim);
let seed;
if (!networked) {
  seed = Number(params.get('seed') ?? 12345);
  if (params.has('fresh')) clearSave(seed);
  save = loadSave(seed);
  sim = new Simulation({ seed, loadRadius, chunksPerTick: 3 });
  if (save) sim.world.importEdits(save.edits); // applied as chunks load
  sim.addPlayer(PLAYER_ID, save ? { spawn: save.player, mode: save.player.mode } : {});
  sim.players.get(PLAYER_ID).name = start.name;
} else seed = sim.world.seed;
const player = sim.players.get(PLAYER_ID);
const updateNetStatus = () => {
  netStatus.textContent = networked
    ? `Multiplayer: playing as ${player.name} on ${location.host} · ${sim.players.size} online`
    : 'Single-player (no host found). Builds are saved in this browser; add ?fresh to start over.';
};
updateNetStatus();

const canvas = document.getElementById('game');
const renderer = new WorldRenderer(canvas, sim, PLAYER_ID);
const input = new InputController(canvas);
const hud = new Hud(renderer.icons, player);
const audio = new SoundEngine();
const chat = new Chat({ sim, playerId: PLAYER_ID, input });
if (networked) {
  sim.onChat = (from, text) => {
    chat.log(from ? `<${from}> ${text}` : text, from ? 'chat' : 'system');
    updateNetStatus();
  };
  sim.onDisconnect = () => {
    chat.log('Disconnected from the host. Reload the page to reconnect.', 'error');
    hud.setHint('Disconnected from the host — reload to reconnect');
  };
}
const inventoryScreen = new InventoryScreen({ sim, playerId: PLAYER_ID, icons: renderer.icons, input });
if (save) {
  if (Number.isFinite(save.dayTime)) sim.dayTime = save.dayTime;
  if (Number.isFinite(save.player.gravity)) player.gravity = save.player.gravity;
  if (validInventory(save.player.inventory)) player.inventory = save.player.inventory;
  for (const k of ['health', 'food', 'saturation']) if (Number.isFinite(save.player[k]) && save.player[k] > 0) player[k] = save.player[k];
  input.yaw = save.player.yaw ?? 0;
  input.pitch = save.player.pitch ?? 0;
  input.slot = save.player.slot ?? 0;
}

input.handlers.onOpenChat = (prefix) => chat.open(prefix);
input.handlers.onOpenInventory = () => inventoryScreen.open();
input.handlers.onCloseMenu = (byKey) => inventoryScreen.close(byKey);
input.handlers.onMenuNumber = (n) => inventoryScreen.swapHovered(n);
input.handlers.onDrop = (all) => sim.inventoryAction(PLAYER_ID, { type: 'dropHeld', all });
input.handlers.onTogglePerspective = () => {
  hud.toast(renderer.cycleCamera());
  document.getElementById('crosshair').hidden = renderer.cameraMode !== 0; // MC: crosshair only in first person
};
input.handlers.onToggleDebug = () => (hud.showDebug = !hud.showDebug);
input.handlers.onToggleMode = () => {
  sim.setMode(PLAYER_ID, player.mode === 'creative' ? 'survival' : 'creative');
  hud.toast(player.mode === 'creative' ? 'Creative breaking' : 'Survival breaking');
};
input.handlers.onToggleMute = () => {
  audio.setMuted(!audio.muted);
  hud.toast(audio.muted ? 'Sound off' : 'Sound on');
};
input.handlers.onToggleBob = () => {
  renderer.bobbing = !renderer.bobbing;
  hud.toast(renderer.bobbing ? 'View bobbing on' : 'View bobbing off');
};
input.handlers.onActiveChange = (active, mode) => {
  hud.setPaused(!active);
  if (!active) chat.close();
  hud.setHint(mode === 'drag' ? 'Mouse capture unavailable: drag to look around, click to break, Esc to pause' : '');
  if (!active) saveNow();
};
document.getElementById('respawn').addEventListener('click', (e) => {
  e.stopPropagation();
  sim.respawn(PLAYER_ID);
  hud.toast('Respawned');
  if (!input.active) input.start();
});
// The pause overlay covers the canvas, so it must start the game itself.
document.getElementById('pause').addEventListener('click', () => input.start());
// Browsers only allow audio after a user gesture.
for (const type of ['mousedown', 'keydown']) document.addEventListener(type, () => audio.unlock());
hud.setPaused(!params.has('shot')); // ?shot hides the pause screen (headless screenshots)
// The Play click counts as a user gesture, so capture the mouse right away.
if (start.byUser) input.start();
if (params.has('debug')) hud.showDebug = true;

// ---- saving ------------------------------------------------------------------
let dirty = false;
let lastSave = performance.now();
function saveNow() {
  if (!dirty || networked) return; // the host saves multiplayer worlds
  const view = { yaw: input.yaw, pitch: input.pitch };
  if (writeSave(sim, player, view)) dirty = false;
  lastSave = performance.now();
}
document.addEventListener('visibilitychange', () => document.hidden && saveNow());
window.addEventListener('pagehide', saveNow);

// ---- simulation events → sound, particles, save -------------------------------
const eventHandlers = [
  (events) => audio.handleEvents(events, sim.players),
  (events) => renderer.particles.handleEvents(events),
  (events) => {
    if (events.some((e) => e.type === 'blockChanged')) dirty = true;
  },
];
export const onSimEvents = (fn) => eventHandlers.push(fn);

// ---- main loop -----------------------------------------------------------------
let last = performance.now();
let acc = 0;
function frame(now) {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  acc += dt * 1000;
  let ticks = 0;
  while (acc >= TICK_MS && ticks < MAX_TICKS_PER_FRAME) {
    sim.setInput(PLAYER_ID, input.sample());
    sim.step();
    const events = sim.drainEvents();
    for (const fn of eventHandlers) fn(events);
    acc -= TICK_MS;
    ticks++;
  }
  if (ticks === MAX_TICKS_PER_FRAME) acc = 0; // too far behind: drop time rather than spiral
  if (ticks && input.active) dirty = true; // position changed
  if (networked && sim.tick % 20 === 0 && ticks) updateNetStatus(); // keep the online count fresh
  if (now - lastSave > SAVE_INTERVAL_MS) saveNow();

  const view = input.active ? { yaw: input.yaw, pitch: input.pitch } : { yaw: player.yaw, pitch: player.pitch };
  renderer.render(acc / TICK_MS, view, dt);
  const cam = renderer.camera.position;
  audio.setListener(cam.x, cam.y, cam.z, view.yaw);
  audio.setUnderwater(player.eyeInWater);
  if (sim.tick % 5 === 0) audio.setRain(sim.weather?.rainLevel ?? 0, !skyExposed(sim.world, Math.floor(player.x), Math.floor(player.y + 2), Math.floor(player.z)));
  chat.update();
  inventoryScreen.render();
  hud.update(dt, { sim, renderer, audio, loading: !sim.areaReady(player) || renderer.stats().meshes < 9 });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Handy for debugging from the browser console.
window.game = { sim, player, renderer, input, hud, audio, chat, inventoryScreen };
