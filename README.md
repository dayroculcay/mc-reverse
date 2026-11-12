# Voxel Sandbox

A small browser voxel game built with Three.js, plus notes from studying how a well-known block
game's mechanics work. Everything you see and hear in the game is original: textures, sounds,
the player character and the mobs are all drawn or synthesized in code.

## What's in it

- **World:** procedural terrain with caves, trees, tall grass and flowers, beaches and rare sandstone wells
- **Movement:** walking, sprinting (double-tap W), jumping, swimming, crouching and creative flight
- **Blocks:** breaking (with tool speeds and drops) and placing; a 36-slot inventory screen
- **Survival:** health and hunger, fall damage, eating, death and respawn
- **Sky:** a day/night cycle with sun, moon phases, stars and clouds, and occasional rain
- **Mobs:** farm animals (pigs, cows, sheep, chickens); hostile mobs at night that chase, shoot and explode
- **Commands:** `/time`, `/weather`, `/tp`, `/gamemode`, `/summon`, `/gravity` and more
- **Multiplayer:** on your local network, with one host running the shared world

## Run it

Requires [Node.js](https://nodejs.org/) 18 or newer. No `npm install` is needed: Three.js is
included in `web/vendor/`.

```
cd web
npm start          # play on this computer: http://localhost:8080/
npm run lan        # let other devices on your network join (the terminal prints the address)
npm test           # run the headless test suite
```

Open the page, type a name and press Play. Press F3 for debug info and `T` or `/` for commands
(try `/help`).

## How it's organised

| Path | What it is |
|---|---|
| `NOTES.md` | Notes on how terrain generation, block breaking and placing, movement and physics, mobs, weather and more work in the original game, with the class names and constants each mechanic is based on |
| `web/src/core/` | The game simulation: world, terrain, physics, mobs, inventory, commands. No rendering; it runs in Node for tests and on the multiplayer host. |
| `web/src/render/` | Three.js rendering: chunk meshes, procedural textures, sky, models, particles |
| `web/src/client/` | Input, HUD, sound, chat, inventory screen and the multiplayer client |
| `web/tools/server.mjs` | The game host: serves the page and runs the shared world over WebSockets |
| `web/test/` | Tests for physics, mobs, multiplayer and the other systems |

## Disclaimer

This is an unofficial, non-commercial learning project. It is not affiliated with or endorsed by
Mojang or Microsoft. No game files are included in this repository: no game jar, no decompiled
source, and no game textures, sounds or models. `NOTES.md` describes mechanics in its own words
and cites class names and numeric constants for reference.
