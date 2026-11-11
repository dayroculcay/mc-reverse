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

const validInventory = (inv) => Array.isArray(inv) && inv.length === INVENTORY_SIZE
  && inv.every((s) => s === null || (itemDef(s?.item) && Number.isInteger(s.count) && s.count > 0));

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') ?? 12345);
const PLAYER_ID = 'local';
const MAX_TICKS_PER_FRAME = 5;
const SAVE_INTERVAL_MS = 10000;

if (params.has('fresh')) clearSave(seed);
const save = loadSave(seed);

const sim = new Simulation({ seed, loadRadius: Number(params.get('radius') ?? 8), chunksPerTick: 3 });
if (save) sim.world.importEdits(save.edits); // applied as chunks load
const player = sim.addPlayer(PLAYER_ID, save ? { spawn: save.player, mode: save.player.mode } : {});

const canvas = document.getElementById('game');
const renderer = new WorldRenderer(canvas, sim, PLAYER_ID);
const input = new InputController(canvas);
const hud = new Hud(renderer.icons, player);
const audio = new SoundEngine();
const chat = new Chat({ sim, playerId: PLAYER_ID, input });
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
if (params.has('debug')) hud.showDebug = true;

// ---- saving ------------------------------------------------------------------
let dirty = false;
let lastSave = performance.now();
function saveNow() {
  if (!dirty) return;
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
  if (now - lastSave > SAVE_INTERVAL_MS) saveNow();

  const view = input.active ? { yaw: input.yaw, pitch: input.pitch } : { yaw: player.yaw, pitch: player.pitch };
  renderer.render(acc / TICK_MS, view, dt);
  const cam = renderer.camera.position;
  audio.setListener(cam.x, cam.y, cam.z, view.yaw);
  audio.setUnderwater(player.eyeInWater);
  chat.update();
  inventoryScreen.render();
  hud.update(dt, { sim, renderer, audio, loading: !sim.areaReady(player) || renderer.stats().meshes < 9 });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Handy for debugging from the browser console.
window.game = { sim, player, renderer, input, hud, audio, chat, inventoryScreen };
