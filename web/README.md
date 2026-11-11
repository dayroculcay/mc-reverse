# Voxel Sandbox (web demo)

A simplified browser voxel game whose mechanics follow `../NOTES.md`.
All textures (`src/render/textures.js`) and sounds (`src/client/audio.js`) are generated in code; no game assets are used.

## Run

```
cd web
npm start          # host on this computer only
npm run lan        # host so other devices on your network can join
```

Then open http://localhost:8080/ and click the page to capture the mouse. With `npm run lan`
the terminal also prints `http://<your-LAN-address>:8080/` for the other players (macOS may ask
to allow incoming connections for `node` the first time).

Everyone who opens the page joins the same world, hosted by the `npm start` process. The host
saves the world and every player (by name) to `web/saves/` every 30 s and when you press Ctrl+C.
Each player types a name on the start screen before joining; it is remembered in the browser
and shown above your head to other players (`?name=Alex` pre-fills it).
Host options: `node tools/server.mjs --lan --port 8080 --seed 12345 --fresh`.
Opening the page without a host (or with `?offline`) plays single-player with browser saves.
URL options: `?seed=123` (world seed), `?radius=6` (view distance in chunks), `?debug` (start with F3 panel open),
`?fresh` (discard this seed's saved builds and start over).

Controls: WASD move, double-tap W or Ctrl sprint, Space jump/swim, double-tap Space to fly (creative), Shift crouch, hold left mouse break,
right mouse place (or eat food), 1–9 / wheel hotbar, E inventory, Q / Ctrl+Q drop, F5 camera view,
G creative/survival breaking, M sound, B view bobbing, F3 debug, Esc pause.
T or / opens the command line: `/help`, `/gamemode <survival|creative>`, `/tp <x y z>` (`~` relative),
`/time set <day|noon|night|midnight|ticks>`, `/time add|query`, `/gravity [value|reset]`,
`/attribute @s minecraft:gravity base set|get|reset`, `/kill`, `/summon <mob> [x y z]`, `/weather clear|rain [duration]`.
If the browser refuses mouse capture, the game still starts: drag to look, click to break.

Broken blocks drop items (survival, right tool) that you collect by walking over them; placing uses them up.
Survival has health and hunger: falls over 3 blocks hurt, sprinting and jumping make you hungry, eat apples to recover.
In single-player, builds, inventory and your position are saved in this browser's localStorage (per seed).

Requires Node.js 18+ (no `npm install` needed; Three.js r170 is vendored in `vendor/`).

## Test

```
npm test                 # headless tests incl. a two-client multiplayer run against a real host
npm run preview -- 7     # ASCII map + cross-section of seed 7
```

## Layout

| Folder | Role | Depends on |
|---|---|---|
| `src/core/` | World, terrain, player physics, breaking/placing, `Simulation` (20 Hz ticks) | nothing (runs in Node) |
| `src/render/` | Three.js chunk meshes, procedural textures, highlight, cracks, particles, view bobbing | core (read-only) |
| `src/client/` | Keyboard/mouse → input snapshots, HUD, synthesized sound, local save | core (read-only) |
| `src/main.js` | Fixed-timestep loop wiring them together; joins a host if there is one | all |
| `tools/server.mjs`, `tools/ws.mjs` | Multiplayer host: static files, WebSocket, authoritative `Simulation`, saves | core |

The renderer and HUD only read simulation state; the only way in is
`sim.setInput(playerId, input)` plus a few requests (commands, inventory actions, respawn).
In multiplayer, `src/client/net.js` (`RemoteSim`) provides the same interface on top of a
WebSocket connection to `tools/server.mjs`, which runs the real `Simulation`.
