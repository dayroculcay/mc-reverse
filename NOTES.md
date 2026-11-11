# Notes on the Minecraft 26.3 client (decompiled)

Source: `26.3.jar`, decompiled with Vineflower 1.12.0 into `decompiled/`.
This build keeps readable class names, so every name below matches a real file.
Paths are relative to `decompiled/net/minecraft/`.

The game runs a fixed **20 ticks per second**. All speeds below are **blocks per tick**
unless stated otherwise. Multiply by 20 to get blocks per second.

---

## 1. Terrain generation

### 1.1 The chunk pipeline

A chunk is a 16 × 16 column. In the Overworld it runs from Y = −64 up to Y = 320 (height 384,
see `NoiseSettings.OVERWORLD_NOISE_SETTINGS = create(-64, 384)`). It is stored as a stack of
16 × 16 × 16 `LevelChunkSection`s.

Chunks are generated in stages, listed in order in `world/level/chunk/status/ChunkStatus.java`:

| Status | What happens |
|---|---|
| `STRUCTURE_STARTS`, `STRUCTURE_REFERENCES` | Pick villages, strongholds and other structures that start in or overlap the chunk |
| `BIOMES` | Sample climate noise and choose a biome every 4 blocks |
| `TERRAIN` | `NoiseBasedChunkGenerator.buildTerrain`: fill stone, water and air, then the surface, then the carvers |
| `FEATURES` | Ores, trees, flowers and other decorations (`world/level/levelgen/feature/`) |
| `INITIALIZE_LIGHT`, `LIGHT` | Sky light and block light |
| `SPAWN` | Initial mobs |
| `FULL` | The chunk becomes a live `LevelChunk` |

A chunk at one stage may need its neighbours at an earlier stage (`ChunkPyramid`,
`ChunkDependencies`). This is why trees can hang over chunk borders.

### 1.2 `TERRAIN`: density decides solid vs air

`NoiseBasedChunkGenerator.buildTerrain` runs three steps.

1. **`doFill`** samples the router's `finalDensity` function over the chunk's volume, a
   `DensityVolume(16, height, 16, …)`. For each block, from the top down:
   - **density > 0** → solid: `NoiseGeneratorSettings.defaultBlock`, which is stone.
   - **density ≤ 0** → `Aquifer.computeSubstance` decides between air, water and lava.
   - It also updates the `OCEAN_FLOOR_WG` and `WORLD_SURFACE_WG` heightmaps.
2. **`buildSurface`** runs `material/MaterialSystem.buildSurface`, the rule system that used
   to be called "surface rules". It swaps the top few blocks of stone for biome-specific
   materials: grass over dirt, sand on beaches and deserts, terracotta bands in badlands,
   snow and ice in cold biomes.
3. **`generateCarvers`** cuts the older-style "canyon" and "cave" carvers into the terrain
   (`levelgen/carver/`). The top 7 blocks of the world are protected.

### 1.3 The density function graph (new in this version)

Terrain shape is a tree of `DensityFunction`s. It is built in `NoiseRouterData` and
compiled to fast samplers by the new `levelgen/densityfunction/` package
(`DensityFunctionCompiler`, `DensitySamplerSet`, `DensityBufferPool`, `CachingDensitySampler`).
Older versions evaluated this tree cell by cell in `NoiseChunk`. In 26.3, `NoiseChunk` is
a thin holder of 66 lines that asks the compiled samplers to fill whole buffers at once
(`sampleVolume`).

`NoiseRouter` exposes eight outputs:

- **Climate (used for biomes):** `temperature`, `vegetation`, `continents`, `erosion`,
  `depth`, `ridges`.
- **Shape:** `chunkSurfaceLevel` and `finalDensity`.

How the Overworld `finalDensity` is built (`NoiseRouterData`, around lines 190–240):

1. **Climate → terrain parameters.** `TerrainProvider.overworldOffset / overworldFactor /
   overworldJaggedness` are cubic splines (`op/SplineFunction`) driven by continentalness,
   erosion and "ridges" (a folded form of weirdness).
   - **offset:** how high the ground sits.
   - **factor:** how sharply density drops off above the surface. High factor gives flat
     land; low factor gives tall, overhanging terrain.
   - **jaggedness:** extra peaks for mountains.
2. **depth** = `yClampedGradient(-64 → 320, 1.5 → -1.5)` + offset. This is a straight
   vertical slope, positive low down and negative high up, moved by offset.
3. **initialDensity** = (depth + jaggedness) × factor. Negative values are quartered, then
   everything is ×4 (`noiseGradientDensity`).
4. **slopedCheese** = initialDensity + `BlendedNoise(0.25, 0.125, 80, 160, 8)`, a 3D
   multi-octave Perlin noise. This is what makes overhangs and rough hillsides.
5. **Caves.** Where slopedCheese < 1.5625 (near or above the surface) the game takes
   min(slopedCheese, 5 × `entrances`). Deeper down, `underground(...)` combines:
   - **"cheese" caves:** big blobs, `CHEESE_NOISE_TARGET = -0.703125`
   - **spaghetti caves:** long thin tunnels, `SPAGHETTI_2D`, `SPAGHETTI_3D_*`
   - **pillars:** `PILLARS`
6. **Slide.** `slideOverworld` blends density toward a negative target near the top of the
   world, so it fades to air. It blends toward a positive target near the bottom, so it
   becomes solid. This is why the world never has floating ceilings at Y = 320 or holes
   at Y = −64.
7. **Post-process.** `postProcess(…, 4, 8)` multiplies by 0.64 and runs
   `op/InterpolatedFunction` with cells 4 blocks wide and 8 blocks tall. The noise is only
   truly sampled at cell corners and trilinearly interpolated in between. This keeps
   generation fast and gives terrain its smooth, slightly blocky look. `.squeeze()` then
   compresses large values.
8. **Last steps.** The result is combined with `min(…, NOODLE)` for noodle caves, then
   `+ beardifier()`. `Beardifier` flattens or fills terrain around structures so villages
   sit on level ground.

### 1.4 Noise primitives (`levelgen/synth/`)

- **`PerlinNoise` (extends `GradientNoise`):** classic 3D gradient noise. It uses a shuffled
  permutation table seeded per world, smooth fade curves and `gradDot` gradients. The old
  `ImprovedNoise` class has been folded into this.
- **`NoiseStack`:** sums several octaves of Perlin noise at doubling frequency and halving
  amplitude (fractal Brownian motion).
- **`NormalNoise`:** two `NoiseStack`s, each sampled at a slightly different scale and added
  together. Every named noise in `Noises` (temperature, erosion, caves, …) is a `NormalNoise`.
- **`BlendedNoise`:** the main 3D terrain noise. It mixes a "min" and a "max" noise stack
  using a third "main" stack as the selector.
- **Seeds:** `RandomState` derives one independent seed per named noise from the world seed,
  using `XoroshiroRandomSource` and `PositionalRandomFactory`. Changing one noise therefore
  never shifts the others.

### 1.5 Water: aquifers and sea level

- **Sea level** is 63 (`NoiseGeneratorSettings`, `seaLevel`). Above the "skip sampling" height,
  every empty block below sea level becomes water. This comes from `Aquifer.FluidPicker`, the
  global fluid picker.
- **Below that height**, `Aquifer.NoiseBasedAquifer` splits space into a grid of cells. Each
  cell has its own fluid level and fluid type. Water pockets underground can therefore sit at
  different heights than the ocean, and lava fills the deepest caves.
- For each block, the aquifer finds the closest grid points and puts a solid barrier where two
  fluid bodies of different levels meet.

### 1.6 Features (`FEATURES` stage)

Placed in fixed `GenerationStep.Decoration` order: lakes, underground structures, ores, …,
vegetation. Ores use `OreFeature`, which places blobs of ore replacing stone along a random
line segment. Trees use `TreeFeature`, made of a trunk placer, a foliage placer and
decorators. Each feature gets its own random seed derived from the chunk position and the
feature's index, so results are deterministic per seed.

### 1.7 Simplification for the web demo

- **Keep:** fixed seed; per-noise derived seeds; 2D "continentalness/erosion" noise mapped
  through a spline to a height offset and squash factor; a 3D density = gradient + 3D Perlin
  fBm, with density > 0 meaning solid.
- **Keep:** trilinear interpolation over 4 × 8 × 4 cells, a slide near the top and bottom,
  sea level water, a surface pass (grass/dirt/sand/stone), and simple cheese and spaghetti caves.
- **Change:** shorter world height, roughly 0–128. Simple trees as the only feature. No
  biomes beyond "beach / plains / hills / snowy peaks" picked from height and noise.

---

## 2. Breaking and placing blocks

### 2.1 Aiming (raycasts)

- **Where it starts:** `Minecraft.pick` (`client/Minecraft.java`) runs every frame. It casts a
  ray from the eyes along the look direction, as far as the block interaction range:
  `Attributes.BLOCK_INTERACTION_RANGE`, default **4.5** (`Player.DEFAULT_BLOCK_INTERACTION_RANGE`).
- **How it walks the grid:** the ray uses `BlockGetter.clip` → `BlockGetter.traverseBlocks`.
  This is a 3D DDA (Amanatides–Woo) walk: it steps from block to block along whichever axis
  boundary is nearest. Each visited block's *outline shape* is tested exactly, so slabs and
  stairs are hit correctly.
- **Result:** a `BlockHitResult` holding the block position, the **face** (`Direction`) that
  was hit, and the exact hit point.

### 2.2 Breaking

**Client side** (`client/multiplayer/MultiPlayerGameMode`):

- `startDestroyBlock(pos, face)` runs on the first click.
  - Creative: breaks instantly, then sets a 5-tick delay (`destroyDelay = 5`).
  - Survival: if one tick of progress is already ≥ 1, the block breaks instantly. Otherwise
    the game remembers the target and starts at `destroyProgress = 0`.
- `continueDestroyBlock(pos, face)` runs every tick while the button is held.
  - Adds `state.getDestroyProgress(player, level, pos)` to `destroyProgress`.
  - At ≥ 1.0 the block is destroyed, progress resets, and there is a **5-tick cooldown**
    before the next block.
  - Changing target block (`sameDestroyTarget` fails) restarts progress.
- The crack overlay stage is `(int)(destroyProgress * 10)`, giving stages 0–9.
- `Minecraft.startAttack` and `continueAttack` call these methods. `missTime = 10` adds a
  short delay after swinging at air.

**How much progress per tick** (`BlockBehaviour.getDestroyProgress`):

```
hardness = state.getDestroySpeed()          // e.g. dirt 0.5, stone 1.5, bedrock -1
if hardness == -1  → 0  (unbreakable)
divisor = player.hasCorrectToolForDrops(state) ? 30 : 100
progress = player.getDestroySpeed(state) / hardness / divisor
```

`Player.getDestroySpeed`:

- starts with the held item's speed: 1 for a bare hand, higher for a matching tool
- adds the mining-efficiency attribute if the tool is effective
- Haste multiplies speed by 1 + 0.2 × level; Mining Fatigue multiplies by 0.3^level
- multiplies by `BLOCK_BREAK_SPEED`
- applies the underwater penalty
- **÷5 if the player is not on the ground**

Worked examples with a bare hand:

| Block | Hardness | Divisor | Ticks | Seconds |
|---|---|---|---|---|
| dirt | 0.5 | 30 | 15 | 0.75 |
| grass | 0.6 | 30 | 18 | 0.9 |
| oak planks | 2.0 | 30 | 60 | 3.0 |
| stone, no pickaxe | 1.5 | 100 (`requiresCorrectToolForDrops`) | 150 | 7.5 |

**Server side** (`server/level/ServerPlayerGameMode`):

- `handleBlockBreakAction` checks distance: `isWithinBlockInteractionRange(pos, 1.0)`, which is
  the reach plus one block of slack. It also checks the build height limit.
- On `START_DESTROY_BLOCK` it records the start tick. On `STOP_DESTROY_BLOCK` it recomputes
  progress from *elapsed ticks* (`incrementDestroyProgress`). It accepts the break if progress
  is **≥ 0.7**, a tolerance for lag.
- `destroyBlock`:
  1. `Block.playerWillDestroy`: particles and sound
  2. `Level.removeBlock`
  3. `Block.destroy`
  4. if the tool is correct: `Block.playerDestroy`, which drops items via the loot table

### 2.3 Placing

1. **Trigger.** `Minecraft.startUseItem` runs on right-click and repeats every **4 ticks**
   (`rightClickDelay = 4`) while the button is held. It calls
   `MultiPlayerGameMode.useItemOn` → `performUseItemOn`. The block's own `useItemOn`/`useWithoutItem`
   runs first (chests, doors). Only if that passes does the held item's `useOn` run.
2. **`BlockItem.useOn` → `BlockItem.place(BlockPlaceContext)`.** The context decides the
   target position: the clicked block itself if it `canBeReplaced` (tall grass, snow layers,
   water), otherwise the neighbour on the clicked face, `hitPos.relative(face)`
   (`BlockPlaceContext.getClickedPos`).
3. **Checks:**
   - `canPlace()`: the target must be replaceable.
   - `getPlacementState`: the block picks its state from the context, e.g. which way it faces
     or which half of a slab.
   - `canSurvive`: torches need a wall behind them.
   - **`CollisionGetter.isUnobstructed`:** the block's collision shape at the target must not
     overlap any entity's bounding box, the player included. This is what stops you placing a
     block inside yourself.
4. **Commit.** `Level.setBlock`, then `Block.setPlacedBy`. Play the block's
   `SoundType.getPlaceSound()` at volume (v+1)/2 and pitch × 0.8. Then `ItemStack.consume(1)`.

The server repeats the same validation. Anything it rejects is rolled back by sending the true
block state back to the client (`ClientboundBlockUpdatePacket`).

### 2.4 Simplification for the web demo

- **Raycast:** DDA voxel raycast (§2.1) over full cubes, reach 4.5, returning the hit block and face.
- **Break:** per-tick progress = speed / hardness / (30 or 100), ÷5 in the air, a 5-tick
  cooldown, and a 10-stage crack overlay. Hardness values come from `Blocks`
  (dirt 0.5, grass 0.6, sand 0.5, stone 1.5, cobble 2.0, planks 2.0, logs 2.0, leaves 0.2,
  bedrock unbreakable).
- **Place:** target = hit block + face normal. Must be air or water. Must not intersect any
  player's AABB. Repeats every 4 ticks while held.
- **Multiplayer:** block changes go through one `world.applyAction(...)` function, playing the
  role of `ServerPlayerGameMode`, that validates reach and overlap. A future host can run the
  same checks.

---

## 3. Player movement and physics

### 3.1 Body and constants

| Thing | Value | Source |
|---|---|---|
| Hitbox (standing) | 0.6 wide × 1.8 tall | `Avatar.STANDING_DIMENSIONS` |
| Hitbox (crouching) | 0.6 × 1.5 | `Avatar` pose table |
| Eye height | 1.62 | `Avatar.DEFAULT_EYE_HEIGHT` |
| Walk speed | 0.1 | `Player.createAttributes`, `MOVEMENT_SPEED` |
| Sprint | +30 % (multiplied on total) | `LivingEntity.SPEED_MODIFIER_SPRINTING` |
| Crouch | input × 0.3 | `Attributes.SNEAKING_SPEED` |
| Jump velocity | 0.42 | `Attributes.JUMP_STRENGTH` |
| Gravity | 0.08 per tick | `Attributes.GRAVITY` |
| Step-up height | 0.6 | `Attributes.STEP_HEIGHT` |
| Air control | 0.02 (0.026 sprinting) | `Player.getFlyingSpeed` |
| Horizontal drag | 0.91 | `LivingEntity.BASE_HORIZONTAL_AIR_DRAG` |
| Vertical drag | 0.98 | `LivingEntity.BASE_VERTICAL_AIR_DRAG` |
| Default block friction | 0.6 (ice 0.98) | `Block.getFriction`, `Blocks.ICE` |
| Tiny-speed snap | \|v\| < 0.003 → 0 | `LivingEntity.aiStep`, `MIN_MOVEMENT_DISTANCE` |

### 3.2 One tick of movement

`LocalPlayer.aiStep` → `LivingEntity.aiStep` → `LivingEntity.travel` → `travelInAir`
(the normal case; water and lava go to `travelInFluid`).

1. **Input** (`LocalPlayer.modifyInput`). The WASD vector is scaled by 0.98
   (`INPUT_FRICTION`), and by 0.3 when crouching or using an item. Diagonals are clamped so
   they are no faster than straight lines.
2. **Jump** (`LivingEntity.aiStep`). If jump is held, the player is on the ground and
   `noJumpDelay == 0`, then `jumpFromGround` runs:
   - vy = max(0.42, vy)
   - if sprinting, add a 0.2 boost along the facing direction
   - `noJumpDelay = 10`
3. **Accelerate** (`handleRelativeFrictionAndCalculateMovement` → `moveRelative`).
   - The input is rotated by yaw (`Entity.getInputVector`) and scaled by an acceleration:
     - **on ground:** `getSpeed()`, which is 0.1 walking or 0.13 sprinting. On blocks with
       friction > 0.6 it is multiplied by 0.216 / friction³, so ice gives very little grip.
     - **in air:** 0.02, or 0.026 when sprinting.
   - The result is *added* to velocity.
4. **Move with collision.** `Entity.move(SELF, velocity)` (§3.3).
5. **Gravity and drag** (`travelInAir`).
   - vy -= 0.08
   - vx, vz *= blockFriction × 0.91, where blockFriction is 0.6 on the ground and 1.0 in the air
   - vy *= 0.98

What these numbers produce:

| Movement | Result |
|---|---|
| Ground walk | terminal ≈ 0.098 / (1 − 0.546) ≈ 0.216 b/t ≈ **4.3 m/s** |
| Sprint | ≈ **5.6 m/s** |
| Jump apex | ≈ **1.25 blocks** after ~6 ticks |
| Falling | terminal ≈ 0.08 × 0.98 / 0.02 ≈ **3.92 b/t** (78 m/s) |
| Sprint-jumping | carries more speed, because air drag is 0.91 instead of 0.546 |

### 3.3 Collision (`Entity.move`, `Entity.collide`, `phys/shapes/Shapes`)

- **Gather.** Collect the `VoxelShape`s of every block (and entity) in the box swept by the
  move.
- **Resolve one axis at a time** (`collideWithShapes`). The order comes from
  `Direction.axisStepOrder(movement)`: **Y first**, then the horizontal axis with the larger
  movement, then the other one. For each axis, `Shapes.collide` clips the movement to the
  nearest face in that direction. The box is then moved before the next axis is tested.
  Doing axes separately is what lets you slide along walls.
- **Step-up.** If the entity was or is now on the ground and hit something horizontally, it
  retries the move lifted by up to `maxUpStep()` = 0.6 (`collectCandidateStepUpHeights`). It
  keeps the step result only if that goes further horizontally. This is how you walk up slabs
  without jumping. Full blocks still need a jump.
- **Flags afterwards:**
  - `horizontalCollision` is set when an X or Z movement was clipped.
  - `verticalCollisionBelow`, and so `onGround`, is set when a downward Y movement was clipped.
  - A clipped axis has its velocity zeroed.
- **Edge guard.** When crouching, `Player.maybeBackOffFromEdge` shrinks the X and Z movement in
  0.05 steps until the player would no longer fall more than the step height. This stops you
  walking off ledges while sneaking.

### 3.4 Sprinting (`LocalPlayer.aiStep`)

- **Starting a sprint:** double-tap forward within the sprint window (`sprintTriggerTime`),
  or hold the sprint key, while moving forward. `canStartSprinting` also requires enough food
  (`hasEnoughFoodToDoExhaustiveManoeuvres`), not using an item, not moving slowly, and so on.
- **Ending a sprint:** hitting a wall (`horizontalCollision` with little forward movement),
  releasing forward, or crouching.

### 3.5 Simplification for the web demo

- A fixed **20 Hz** simulation tick with interpolation for rendering, using exactly the
  constants above.
- AABB vs full-cube collision, axis by axis, Y first. Step-up isn't needed, since everything is
  a full cube. The edge guard is kept for crouching.
- Walk, sprint (double-tap W or Ctrl), crouch (Shift), and jump with the 10-tick delay. The
  water drag and buoyancy model is simplified.
- **Multiplayer:** player state is a plain object `{pos, vel, yaw, pitch, onGround, input, …}`.
  It is advanced by a pure `stepPlayer(world, player, input)`, so a host could later run the
  same function for each connected player.

---

## Class index

| Area | Classes |
|---|---|
| Generator entry point | `world/level/levelgen/NoiseBasedChunkGenerator` |
| Density graph | `NoiseRouter`, `NoiseRouterData`, `TerrainProvider`, `densityfunction/*` |
| Noise | `synth/PerlinNoise`, `GradientNoise`, `NoiseStack`, `NormalNoise`, `BlendedNoise`, `Noises` |
| Fluids | `Aquifer` |
| Surface | `material/MaterialSystem`, `MaterialRules` |
| Pipeline | `world/level/chunk/status/ChunkStatus`, `ChunkPyramid` |
| Raycast | `client/Minecraft.pick`, `world/level/BlockGetter.clip / traverseBlocks` |
| Breaking (client) | `client/multiplayer/MultiPlayerGameMode` |
| Breaking (server) | `server/level/ServerPlayerGameMode` |
| Break speed | `world/level/block/state/BlockBehaviour.getDestroyProgress`, `Player.getDestroySpeed` |
| Placing | `world/item/BlockItem`, `world/item/context/BlockPlaceContext`, `CollisionGetter.isUnobstructed` |
| Movement | `world/entity/LivingEntity` (`travel`, `travelInAir`, `jumpFromGround`, `aiStep`), `Entity` (`move`, `collide`, `moveRelative`) |
| Player specifics | `world/entity/player/Player`, `world/entity/Avatar`, `client/player/LocalPlayer` |
| Attributes | `world/entity/ai/attributes/Attributes` |
| Block data | `world/level/block/Blocks` (hardness, friction, sound type) |

---

## 4. Stage 6 features (web demo)

Each feature below was checked against the decompiled 26.3 code first. Paths
are relative to `decompiled/net/minecraft/`.

### 4.1 Command line, `/gamemode`, `/tp`, `/time`, `/gravity`

**Opening the command line.** `client/Options` binds two keys: `keyChat` (T) opens an empty chat
line and `keyCommand` (/) opens it with `/` already typed. In the demo, the key that opens the
bar is swallowed so it isn't typed into the field. Up and Down recall earlier lines. Messages fade
after 10 s while the bar is closed.

**Where commands run.** In MC, commands are Brigadier trees registered in `server/commands/*` and
run on the server. In the demo, `src/core/commands.js` runs inside the `Simulation`, so a
multiplayer host can execute them for whichever player typed them.

| Command | MC source | What the demo matches |
|---|---|---|
| `/gamemode <mode>` | `GameModeCommand`, `world/level/GameType` | Mode names are `survival`, `creative`, `adventure`, `spectator`. The demo supports the first two and gives a clear error for the others. Success message follows MC's "Set own game mode to …". |
| `/tp <x> <y> <z>`, `/tp <player>` | `TeleportCommand`, `commands/arguments/coordinates/WorldCoordinate` | `~` means relative to the current position (`~` alone = unchanged). A whole number for x or z, written without a decimal point, gets +0.5 so you land in the block's centre; y never does. Teleporting clears velocity and fall distance. |
| `/time set\|add\|query` | `TimeCommand`, `world/clock/ClockTimeMarkers`, `world/timeline/Timelines` | 26.3 replaced the single day counter with "clocks". The Overworld day clock (`Timelines.OVERWORLD_DAY`) has a period of **24000 ticks** and markers **day = 1000, noon = 6000, night = 13000, midnight = 18000**. Time values accept the `TimeArgument` units **d = 24000, s = 20, t = 1**. |
| `/gravity [value\|reset]` | `world/entity/ai/attributes/Attributes.GRAVITY` | In MC, gravity is a per-entity attribute: `RangedAttribute(0.08, -1.0, 1.0)`. The demo stores it per player (`player.gravity`), rejects values outside −1..1, and uses it each tick in `travelInAir`. Water sinking uses gravity ÷ 16, like `LivingEntity.getFluidFallingAdjustedMovement`. In MC you'd write `/attribute @s minecraft:gravity base set <v>`; `/gravity` is a demo shortcut for that. |

**Day/night cycle** (`src/core/daytime.js`). `Timelines.OVERWORLD_DAY` drives the sky through
keyframed tracks; the demo samples two of them, linearly and wrapping around the day:

- **`SKY_LIGHT_FACTOR`:** 1.0 from tick 730 to 11270, ramping to 0.24 by 13140, holding until
  22860, then back up through dawn. The renderer multiplies every block material by this.
- **`SKY_COLOR`:** full from 133 to 11867, fading to black by 13670, holding until 22330. The demo
  fades to a deep blue instead of pure black.

The clock advances one tick per game tick and is saved with the world.

**`/attribute`** (`server/commands/AttributeCommand`). The real command for changing gravity is
`/attribute <target> minecraft:gravity base set <value>`. The demo supports these forms:
`get [scale]`, `base get [scale]`, `base set <value>` and `base reset`. Targets are `@s`, `@p` or a
player name. Unlike `/gravity`, out-of-range values are **clamped, not rejected**: MC's `base set`
takes any double, and `RangedAttribute.sanitizeValue` clamps it to −1..1. Other attributes and the
`modifier` subcommands return an error explaining that the demo only models `minecraft:gravity`.

### 4.2 Creative flight (double-tap Space)

| Behaviour | MC source | Value |
|---|---|---|
| Who can fly | `Abilities.mayfly`, true in creative | Switching to survival (`/gamemode`) ends flight |
| Toggle | `LocalPlayer.aiStep`: a new jump press with `jumpTriggerTime == 0` sets it to **7**; a new press while it's non-zero toggles `abilities.flying` | `FLY_TOGGLE_WINDOW = 7` |
| Window timing | `Player.aiStep` decrements `jumpTriggerTime` *after* the toggle check, on the same tick as the first press | The second press must come ≤ 6 ticks after the first (at most 5 released ticks in between) |
| Taking off | If flight turns on while `onGround`, `jumpFromGround()` runs too | Lifts you 1.25 blocks |
| Vertical control | `LocalPlayer.aiStep`: while flying, jump adds and sneak subtracts `flyingSpeed × 3` to vy each tick | `Abilities.flyingSpeed = 0.05` → ±0.15 |
| No gravity | `Player.travel`: keep vy from before `super.travel`, then set vy = that × **0.6**. Gravity applied inside travel is thrown away. | Hovering holds altitude; holding Space climbs at 0.375 b/t (7.5 m/s) |
| Horizontal | `Player.getFlyingSpeed`: `abilities.getFlyingSpeed()`, **×2 when sprinting**; air drag 0.91 | 0.544 b/t (10.9 m/s); sprinting 1.09 b/t (21.8 m/s) |
| Landing | `LocalPlayer.aiStep`: `onGround && flying` → flying = false (not in spectator) | Touching down ends flight |
| Shift | `Player.getDesiredPose`: no crouching pose while flying; `maybeBackOffFromEdge` is skipped | Shift means "descend" |
| Fall damage | `Player.aiStep`: `resetFallDistance()` every tick while flying | Fall distance stays 0 |
| Camera | `AbstractClientPlayer.getFieldOfViewModifier`: ×1.1 while flying | Combined with the sprint ×1.15 |

Simplification: the demo flies the same way in water. MC routes flying players through
`travelInFluid` when submerged.

### 4.3 Block drops, dropped items and pickup

**When a block drops anything.** `ServerPlayerGameMode.destroyBlock` only calls
`Block.playerDestroy` (which rolls the loot table) in survival and only when
`Player.hasCorrectToolForDrops` passes. That check is `!requiresCorrectToolForDrops ||
tool.isCorrectToolForDrops`. So stone or ore mined by hand breaks but drops nothing, and creative
never drops.

**What drops.** Loot tables are JSON in `data/minecraft/loot_table/blocks/`. Most start with a
silk-touch (or shears) branch that drops the block itself; the demo has no enchantments, so it
uses the other branch with fortune 0:

| Block | Drop (no silk touch, no fortune) |
|---|---|
| stone | cobblestone |
| grass_block | dirt |
| coal_ore / iron_ore | coal / raw_iron |
| snow_block | 4 snowballs |
| gravel | flint at 10% (`table_bonus` chances[0] = 0.1), otherwise gravel |
| oak_leaves | sapling 5%, 1–2 sticks 2%, apple 0.5%; usually nothing |
| glass, ice | nothing (silk-touch-only pool) |
| dirt, cobblestone, planks, sand, log | the block itself |

**Spawning** (`Block.popResource`). The item spawns at the block centre ± 0.25 on each axis
(y lowered by half the item height). The `ItemEntity` constructor gives it a velocity of
(rand −0.1..0.1, **0.2**, rand −0.1..0.1). `popResource` calls `setDefaultPickUpDelay()`, which
sets a **10-tick** pickup delay.

**Item entity** (`world/entity/item/ItemEntity`, size from `EntityTypes`: **0.25 × 0.25**).

| | MC | Demo |
|---|---|---|
| Gravity | `getDefaultGravity()` = **0.04** | same |
| Drag | `getAirDrag()` 0.98 on all axes; on the ground horizontal also × block friction | same |
| Bounce | `tick` multiplies vy by −0.5 when on the ground and vy < 0. But `Entity.restituteMovementAfterCollisions` already zeroed vy on landing (bounciness 0 except special blocks), so items just come to rest. | Items come to rest; no bounce |
| Water | `setUnderwaterMovement`: x and z × 0.99, and vy gets +5e-4 while vy < 0.06 (slowly floats up) | same |
| Stuck in a block | `moveTowardsClosestSpace` | Popped up to the top of the block (simplified) |
| Merging | `mergeWithNeighbours`: every 2 ticks if it moved to a new block, else every 40. Partners are same-item stacks inside its box inflated (0.5, 0, 0.5). The larger stack absorbs the smaller one, up to max stack size. | same |
| Despawn | `LIFETIME` = **6000 ticks** (5 min) | same |

**Pickup** (`Player.aiStep` → `touch` → `ItemEntity.playerTouch`). The player's box is inflated by
**(1.0, 0.5, 1.0)**, and any item inside it with `pickupDelay == 0` is offered to the inventory.
A partial fit leaves the rest on the ground.

**Inventory** (`world/entity/player/Inventory`). 36 slots, 0–8 being the hotbar. `add()` fills slots
in this order:
1. The selected slot, if it holds the same item and has room.
2. Any other stack of that item, in slot order.
3. The first empty slot.

Stacks hold `Item.DEFAULT_MAX_STACK_SIZE` = **64**; tools hold 1 and snowballs 16
(`stacksTo(16)`). Placing a block consumes one item (`ItemStack.consume`) except in creative.

**Rendering** (`client/renderer/entity/ItemEntityRenderer`, `ItemClusterRenderState`):
- **Bob:** sin(age / 10 + bobOffs) × 0.1 + 0.1, plus a minimum hover of 0.0625.
- **Spin:** `ItemEntity.getSpin` = age / 20 + bobOffs radians, where bobOffs is a random phase per item.
- **Copies:** stacks draw 1 / 2 / 3 / 4 / 5 copies for counts ≤1 / ≤16 / ≤32 / ≤48 / more
  (`getRenderedAmount`).

Block items render as small cubes; other items as flat icons (original pixel art in
`textures.js`).

### 4.4 First-person hand, F5 views, player model

| Behaviour | MC source | Demo |
|---|---|---|
| Camera modes | `client/CameraType`: `FIRST_PERSON`, `THIRD_PERSON_BACK`, `THIRD_PERSON_FRONT`; `Options.keyTogglePerspective` (F5) cycles them | Same three views on F5. The browser's F5 reload is suppressed while playing. |
| Third-person distance | `Camera.DEFAULT_CAMERA_DISTANCE` = **4.0** | 4 blocks |
| Wall clipping | `Camera.getMaxZoom`: 8 rays from the eye offset by ±0.1 on each axis, along the backwards view vector; keep the shortest hit distance | Same 8-ray test against solid blocks. In testing, a wall right behind the player pulled the camera in from 4.00 to 0.58. |
| Crosshair | Drawn only in first person | Hidden in both third-person views |
| Arm swing | `SwingAnimation.DEFAULT` duration **6 ticks**. `LivingEntity.swing` only restarts once the current swing is half done. | `swingArm()` in core: a click always swings (even at air), mining keeps swinging, placing swings |
| Walk cycle | `LivingEntity.calculateEntityAnimation`: target = min(distance × 4, 1). `WalkAnimationState.update`: speed += (target − speed) × **0.4**, position += speed. | Same, stored on the player state, so remote players animate identically |
| Limb angles | `HumanoidModel.setupAnim`: legs `cos(pos × 0.6662) × 1.4 × speed`, arms `cos(pos × 0.6662 + π) × 2.0 × speed × 0.5`, opposite pairs in antiphase | Same constants |
| Hand | `ItemInHandRenderer`: drawn after the world with its own projection, so it never clips into blocks; the empty hand shows the arm, otherwise the held item. It dips when you switch items (`mainHandHeight`). | Separate scene and camera (fixed 70° FOV) rendered after a depth clear. Empty slot shows the sleeve and glove; blocks as a small cube, tools and materials as their icon. Dips on slot change and sways with view bobbing. |

**Player model.** "Rover" (`render/playerModel.js`) is an original design, not the game's
character: a suited explorer with a helmet, visor band, antenna, backpack, belt, gloves and boots,
built from coloured boxes with no textures. Height is 1.8 to match the hitbox. The colour scheme is
a constructor argument, and `ROVER_PALETTES` gives four schemes, assigned to players in join order
for Stage 7. The renderer keeps one model per player in `sim.players`; your own is hidden in
first person.

### 4.5 Health, hunger, fall damage, eating, death

Implemented in `web/src/core/health.js`. Difficulty is fixed at **normal**. Creative players take no
damage and don't get hungry, and their bars are hidden.

| Rule | MC source | Value |
|---|---|---|
| Max health | `Attributes.MAX_HEALTH` | 20 (10 hearts) |
| Fall damage | `LivingEntity.calculateFallDamage` / `calculateFallPower` | floor((fallDistance + 1e-6 − `SAFE_FALL_DISTANCE` **3**) × `FALL_DAMAGE_MULTIPLIER` **1**): 4 blocks → 1, 10 → 7, 23 → 20 (death). The 1e-6 matters: summed movement gives 3.9999999…, and the epsilon makes it round up to 1. |
| Counting the fall | `Entity.checkFallDamage` adds this tick's downward movement *before* checking `onGround`; `LivingEntity.checkFallDamage` refreshes the fluid state first | Fall distance includes the landing step, and landing where there's water is always safe, even when a fast fall crosses a shallow pool within one tick. Flying keeps it at 0 (§4.2). |
| Hurt cooldown | `LivingEntity.hurtServer`: `damageCooldownTime` = **20** after a hit; while it is > **10**, damage ≤ `lastHurt` is ignored and larger damage deals only the difference | Same |
| Hunger | `FoodData`: food 20, saturation 5. When exhaustion > **4** (`EXHAUSTION_DROP`), subtract 4 and take 1 from saturation, or from food if saturation is 0. | Same; exhaustion capped at 40 |
| Exhaustion costs | `FoodConstants` | sprint **0.1**/m, swim **0.01**/m, jump **0.05**, sprint-jump **0.2**, block mined **0.005**, walking 0 |
| Fast regen | `FoodData.tick`: food = 20 and saturation > 0 → every **10** ticks heal min(sat, 6) / 6 and add that much exhaustion | Same |
| Slow regen | food ≥ **18** → every **80** ticks heal 1, add 6 exhaustion (`EXHAUSTION_HEAL`) | Same |
| Starving | food 0 → every **80** ticks 1 damage, but on normal difficulty only while health > 1 | Same |
| Eating | `Consumable.DEFAULT_CONSUME_SECONDS` **1.6 s** (32 ticks); movement × **0.2** while using (`UseEffects.DEFAULT`); only when hungry (`Player.canEat`) | Hold right mouse with food. Holding food never places blocks. |
| Apple | `Foods.APPLE` nutrition 4, saturation modifier 0.3; saturation gained = nutrition × modifier × 2 (`FoodConstants`) | +4 food, +2.4 saturation (capped at the food level) |
| Death | `Player.dropEquipment` → `Inventory.dropAll` unless `keepInventory` | The whole inventory scatters (pickup delay 40). A death screen offers Respawn: full health and food at the spawn point. The scatter velocities are demo values. |

Added `/kill` for testing. Effects are original: a red edge flash and a short camera roll on a hit,
a tilted camera while dead, synthesized hurt, eating and death sounds, and pixel-art heart and
"ration bun" icons.

### 4.6 Inventory screen (E), dropping items (Q)

The screen (`web/src/client/inventoryScreen.js`) holds no game state. Every click becomes an action
applied by `Simulation.inventoryAction` (`web/src/core/inventoryActions.js`), so a multiplayer host
can apply the same actions for each player. The stack carried by the mouse is `player.cursor`.

| Behaviour | MC source | Demo |
|---|---|---|
| Keys | `Options.keyInventory` (E), `keyDrop` (Q; with Ctrl, the whole stack) | E opens and closes; Esc also closes; Q / Ctrl+Q in game |
| Left click (`ClickAction.PRIMARY`) | `AbstractContainerMenu.doClick`, `PICKUP`: empty cursor takes the whole stack; on an empty slot places all; same item merges up to max stack; different item swaps | Same |
| Right click (`SECONDARY`) | Takes `(count + 1) / 2` (half, rounded up); places **one** | Same |
| Shift-click | `QUICK_MOVE` → `InventoryMenu.quickMoveStack`: main inventory (menu slots 9–35) ↔ hotbar (36–44), via `moveItemStackTo`, which merges into matching stacks before using empty slots | Same, with demo slots 9–35 ↔ 0–8 |
| Number key over a slot | `ClickType.SWAP` with that hotbar slot | Same |
| Click outside the window | Slot `SLOT_CLICKED_OUTSIDE` (−999): left throws the carried stack, right throws one | Same |
| Thrown items | `LivingEntity.drop`: spawns at eye height − **0.3**, speed **0.3** along the look direction, `setPickUpDelay(40)` | Same values; the small sideways spread is a demo value |
| Closing with a stack held | `AbstractContainerMenu.removed` → `dropOrPlaceInInventory`: put it back with `placeItemBackInInventory`, drop it if it doesn't fit | Same; dying also drops the held stack |
| Creative | `CreativeModeInventoryScreen` lists every item | Demo version: a palette of all items (left click a full stack, right click one) and a trash slot. Only usable in creative. |
| Mouse | Opening a screen releases the mouse; closing re-captures it | Same. The pause screen doesn't appear while the inventory is open. Closing with E re-captures the mouse straight away; closing with Esc shows click-to-play, because browsers don't treat Esc as a user gesture. |

The screen's look (dark rounded panel, tooltips) is the demo's own design.

### 4.7 Sun, moon and stars

All of the motion comes from MC's `world/timeline/Timelines.OVERWORLD_DAY` and the `MOON` timeline
(`web/src/core/daytime.js`). The artwork is original and drawn in code (`web/src/render/sky.js`).

| Behaviour | MC source | Value |
|---|---|---|
| Sun path | `SUN_ANGLE` track: one turn per 24000-tick day, keyframed 360° → 0° at tick **6000** (noon), eased with `EasingType.symmetricCubicBezier(0.362, 0.241)` (control points (0.362, 0.241) and (0.638, 0.759)) | Overhead at noon. Rises in the east (+X) and sets in the west (−X). Because the easing lingers near the top, the sun crosses the horizon at tick **≈12782** and comes back up at **≈23219**, not 12000 / 24000. `MOON_ANGLE` is the same plus 180°, so the moon sits opposite the sun. |
| Stars | `STAR_BRIGHTNESS` keyframes: 0 from 627 to 11373, rising through 0.016 / 0.044 / 0.143 / 0.258 to **0.5** at 13228, holding until 22772, then fading by 23758 (0.037 at tick 92) | Same keyframes. The star field turns with the sun angle (`STAR_ANGLE` matches `SUN_ANGLE`). |
| Moon phases | `world/level/MoonPhase`: 8 phases (full, waning gibbous, third quarter, waning crescent, new, waxing crescent, first quarter, waxing gibbous); the `MOON` timeline has a period of 8 × 24000, so each phase lasts one day | Phase = day number mod 8, starting at full on day 0 |
| Sky colour | `SKY_COLOR` (§4.1) | Fades the zenith from day blue to night |

**Demo choices, not from MC:**
- The sky is a gradient dome: the horizon is paler than the zenith.
- A warm orange glow appears toward the sun only while it is within about 20° of the horizon, and the
  fog picks up a little of it. MC uses a separate `SUNRISE_SUNSET_COLOR` track for a similar effect;
  its colours aren't copied.
- Night fades to deep blue instead of black.
- The sun is drawn in warm yellows with normal (not additive) blending, so it stays yellow
  instead of washing out to white against a bright sky.
- The F3 panel shows the time of day, day number and moon phase.

### 4.9 Pigs: spawning and wandering

`web/src/core/mobs.js`, drawn by `web/src/render/mobs.js`. The model is an original boxy design:
pink body, square head with snout and nostrils, ears, curled tail.

| Behaviour | MC source | Demo |
|---|---|---|
| Stats | `world/entity/animal/pig/Pig.createAttributes`: max health 10, movement speed **0.25**; the pig registers `WaterAvoidingRandomStrollGoal(this, 1.0)` | Same stats; 0.9 × 0.9 hitbox |
| When to wander | `world/entity/ai/goal/RandomStrollGoal`: `DEFAULT_INTERVAL` = **120**, i.e. on average one new stroll every 120 ticks while idle | Same chance per tick |
| Where to wander | `WaterAvoidingRandomStrollGoal.getPosition` → `world/entity/ai/util/LandRandomPos.getPos(mob, 15, 7)`: a land position up to **15** blocks away horizontally and **7** vertically, scored by `getWalkTargetValue` (animals prefer grass) | Up to 10 random tries in that box; standable, not water, grass preferred |
| No cliffs | MC pathfinding refuses steps that drop more than `Mob.getMaxFallDistance()`; with no target that is the comfortable (safe) fall distance of **3** | Before each step the pig checks the column ahead; if the drop is > 3 blocks or into water, it gives up that walk. It hops onto 1-block steps (like `JumpControl`). In tests, pigs on a plateau with a 10-block drop never fell over 4,000 ticks. |
| Spawning | `Animal.checkAnimalSpawnRules`: on a grass block with room above | When a chunk loads on the authoritative side, sometimes (12 %) a group of 2–3 spawns on grass. At most 30 are loaded; these limits are demo values. |
| Movement and animation | `MoveControl` turns at most 90°/tick toward the target; legs use the quadruped walk cycle `cos(pos × 0.6662) × 1.4 × speed` | Same turn limit and leg cycle; the same physics as players (gravity 0.08, drag 0.91/0.98) |

**Multiplayer:** only the host simulates pigs. Each `state` message lists them (id, position,
yaw, walk animation); clients interpolate and draw them, so every player sees the same pigs.

**Not included:** no combat, sounds, breeding, following players with carrots, or saving pigs (new
ones spawn when the host restarts).

### 4.10 Tall grass and flowers

| Behaviour | MC source | Demo |
|---|---|---|
| Block properties | `world/level/block/Blocks`: `SHORT_GRASS` is `noCollision`, `instabreak`, `replaceable`, `SoundType.GRASS`, `offsetType(XYZ)`; `DANDELION` / `POPPY` / `CORNFLOWER` are `noCollision`, `instabreak`, `SoundType.GRASS`, `offsetType(XZ)` (not replaceable) | Same flags: walk through them, break on the first tick (hardness 0), grass sounds. Placing a block into tall grass replaces it. Drawn as two crossed planes, each nudged by a fixed per-position offset. |
| Where they grow | Bush-type blocks survive only on dirt-like blocks; when the block below goes, `updateShape` breaks them | Plants need grass or dirt below. Breaking that block pops the plant off (with its drop); flowers can only be placed on grass or dirt. |
| Drops | Loot tables: flowers drop themselves; `short_grass` drops wheat seeds 12.5 % of the time (shears give the grass) | Flowers drop themselves; tall grass drops nothing (the demo has no seeds) |
| Grass density | `data/worldgen/placement/VegetationPlacements.PATCH_GRASS_PLAIN`: `NoiseThresholdCountPlacement.of(-0.8, 5, 10)` (5 or 10 patches per chunk depending on noise), each patch 32 tries spread ±7 (`OffsetPlacement.ofTriangle(7, 3)`), only into air | Simplified per column: each grass block with air above gets tall grass with probability 0.28 where a patch noise is high, 0.10 elsewhere |
| Flowers | `FLOWER_DEFAULT`: `RarityFilter.onAverageOnceEvery(32)`, i.e. a flower patch in about one chunk in 32 | Rare single-colour clumps where a separate noise is high; the flower type comes from a third noise, so clumps are one colour |

Generation runs per column from seeded noise, so every client and the host produce identical
plants (tested: same block data in any chunk load order, same plant count on two clients).
Textures (grass blades, dandelion, poppy, cornflower) are original pixel art. New block ids were
appended to the registry, so existing saves keep their meaning.

### 4.11 Cows, sheep and chickens

They reuse the pig's wander and cliff code (§4.9). The models are original boxy designs: a brown
cow with cream patches and short horns, a cream woolly sheep with a dark face, and a white chicken
with an orange beak and feet and a red comb.

| Animal | Size (`EntityTypes`) | Health / speed (`createAttributes`) | Spawn weight (`BiomeDefaultFeatures.farmAnimals`) |
|---|---|---|---|
| Sheep | 0.9 × 1.3 | 8 / 0.23 (`Sheep`) | 12 |
| Pig | 0.9 × 0.9 | 10 / 0.25 (`Pig`) | 10 |
| Chicken | 0.4 × 0.7 | 4 / 0.25 (`Chicken`) | 10 |
| Cow | 0.9 × 1.4 | 10 / 0.2 (`AbstractCow`) | 8 |

- **Spawning:** `farmAnimals` registers each with group size 4. The demo picks one type per group
  by these weights (tested: frequencies within 1 % of 12:10:10:8), at most 4 per group, 40 loaded.
- **Chicken slow fall:** `Chicken.aiStep` multiplies vertical speed by **0.6** each tick while
  airborne and falling. The demo does the same (tested: a chicken takes more than twice as long
  as a pig to fall the same height); its wings flap while falling.
- **Not included:** sheep eating grass and shearing, cows giving milk, eggs, breeding.

### 4.12 Hostile mobs

`web/src/core/hostiles.js`, with stats in `mobs.js` and models in `render/mobs.js`. The
behaviour follows the decompiled code. The models are original designs that fill the four roles,
not the game's characters:

| Role | Model |
|---|---|
| Zombie | Hunched slate-skinned "shambler" in a ragged cloak with glowing eyes |
| Skeleton | Chalk-white "archer" with violet eye sockets and a bow |
| Spider | Plum eight-legged "crawler" with yellow eyes |
| Creeper | Rock-shelled "fuse beetle" whose orange crack pulses and swells before it blows |

**Stats:**

| Mob | Size (`EntityTypes`) | Health | Speed | Attack | Chase range |
|---|---|---|---|---|---|
| Zombie (`monster/zombie/Zombie`) | 0.6 × 1.95 | 20 (attribute default) | 0.23 | melee **3** | **35** (`FOLLOW_RANGE`) |
| Skeleton (`monster/skeleton/AbstractSkeleton`) | 0.6 × 1.99 | 20 | 0.25 | arrows | 16 (`Mob.createMobAttributes`) |
| Spider (`monster/spider/Spider`) | 1.4 × 0.9 | **16** | **0.3** | melee 2 (`Monster` `ATTACK_DAMAGE` default) | 16 |
| Creeper (`monster/Creeper`) | 0.6 × 1.7 | 20 | 0.25 | explosion, `explosionRadius` **3** | 16 |

**Behaviour:**

| Behaviour | MC source | Demo |
|---|---|---|
| Darkness spawn rule | `Monster.isDarkEnoughToSpawn`: reject if raw sky light (15 under open sky, 0 underground) > `random(32)`; then require brightness, with the night sky darkening, ≤ the overworld `monsterSpawnLightTest` (uniform 0–7) | Same two rolls; the night sky gives brightness ≈ 4 (`round(15 × skyLightFactor)`). Tested: 0 % at noon, ~25 % on the open surface at midnight, 100 % under a roof. There is no torch light, so block light is 0. |
| Where | `NaturalSpawner`: no spawns within **24** blocks of a player; solid ground with room | One attempt per player every 10 ticks in a 24–44 block ring, at a random height (so caves too). At most 20 hostiles loaded (MC's monster cap is 70); these are demo values. |
| Which | `BiomeDefaultFeatures.monsters`: spider 100, zombie 95, skeleton 100, creeper 100 | Same weights (the other monsters in that list aren't in the demo) |
| Despawn | `Mob.checkDespawn`: beyond **128** blocks instantly; beyond **32**, 1/800 per tick | Same |
| Melee | `MeleeAttackGoal`: attack when in reach, then `resetAttackCooldown` = **20** ticks; knockback 0.4 (`LivingEntity.knockback`) | Same (tested: zombie hits for 3 every 20 ticks) |
| Skeleton | `RangedBowAttackGoal(this, 1.0, 20, 15.0F)`: fire every **20** ticks within **15** blocks with line of sight. `performRangedAttack` aims at the target's `getY(0.3333)` plus distance × **0.2**, speed **1.6**, inaccuracy 14 − 4 × difficulty. `AbstractArrow`: gravity 0.05, drag 0.99, damage ⌈speed × 2⌉ | Same. The first version aimed at the upper body and every arrow sailed overhead; aiming at a third of the body height like MC fixed it. Skeletons close to ~10 blocks, then stand and shoot. |
| Creeper | `SwellGoal`: start the fuse when the target is within **3** blocks (dist² < 9), stop beyond **7** (dist² > 49); `maxSwell` **30** ticks; then `Explosion` radius 3 | Same (tested: hiss → 30 ticks → explosion; walking 12 blocks away defuses it) |
| Explosion | Damage per entity: impact = (1 − dist / 2r) × exposure, damage = (impact² + impact) / 2 × 7 × 2r + 1; blocks broken by rays limited by blast resistance; broken blocks drop with probability 1/r | The same damage formula (exposure taken as 1), pushing players away. Blocks are broken within a jittered sphere, harder blocks resisting a little (simplified rays); drops with probability 1/r. Plants on broken blocks pop off. |
| Sunlight | Zombies and skeletons catch fire in daylight under open sky | Simplified: 1 damage per second instead of fire |
| Spiders | Neutral in bright light | Don't pick targets during the day |
| Player attacks | Fist damage `ATTACK_DAMAGE` 1; stone pickaxe 3, stone shovel 3.5, stone axe 9 (`Items.STONE_*`); entity reach 3; the same 10-tick hurt grace as players | A fresh left click hits the first mob along your view within 3 blocks (if nearer than the block you're looking at). Mobs flash red, get knocked back, and die with a puff. Tested: an axe kills a zombie in 3 hits. There's no attack-cooldown meter. |
| `/summon` | `SummonCommand` | `/summon <type> [x y z]` (default 3 blocks ahead); host only |

**Multiplayer:**
- Only the host simulates mobs and arrows; clients get them in each `state` (plus hurt flash and
  fuse progress).
- Knockback is sent only to the player who was hit, as a `knockback` event their own physics
  applies, because clients own their movement (§5). Tested with two clients.

**Not included:** armour, difficulty settings, mob drops, burning visuals, zombies breaking doors,
spiders climbing walls, cave spiders.

### 4.13 Weather (rain)

`web/src/core/weather.js` (the cycle, run by the host) and `web/src/render/rain.js`. Rain streaks
and the rain sound (looping filtered noise, muffled under a roof) are original.

| Behaviour | MC source | Demo |
|---|---|---|
| Clear spell length | `ServerLevel.RAIN_DELAY = UniformInt.of(12000, 180000)` | Same (0.5–7.5 in-game days) |
| Rain length | `ServerLevel.RAIN_DURATION = UniformInt.of(12000, 24000)` | Same. Tested over 3 million ticks: every spell within range. |
| Fade in and out | `ServerLevel` moves `rainLevel` by **0.01** per tick toward 0 or 1 | Same (100 ticks = 5 s) |
| Command | `WeatherCommand`: `/weather clear\|rain\|thunder [duration]`; without a duration (`DEFAULT_TIME` −1) a random length is drawn from the ranges above | `/weather clear\|rain [duration]`, with durations in ticks or `s`/`d` units (§4.1). Thunder isn't modelled. |
| Sky colour | `WeatherAttributes.RAIN`: `SKY_COLOR` `BlendToGray(0.6, 0.75)` | Sky and horizon blend toward their luminance × 0.6, by 0.75 × rain level |
| Fog | `FOG_COLOR` multiplied by (0.5, 0.5, 0.6) | Same, scaled by rain level |
| Brightness | `SKY_LIGHT_FACTOR` alpha-blended toward **0.24** with alpha **0.3125** | Same (noon light 1.0 → 0.76 in full rain) |
| Stars and sunset | `STAR_BRIGHTNESS` set to 0; `SUNRISE_SUNSET_COLOR` muted | Stars hidden; sun and moon fade out; the dusk glow is reduced |

- **Where rain falls:** drops stop at the first solid or opaque block (or water) in their column,
  so roofs and caves stay dry.
- **Multiplayer:** the host sends `{raining, rainLevel}` in every state, so everyone gets the same
  weather (tested with two clients). It is saved with the world.
- **Not included:** thunder and lightning, snow in cold biomes, puddle splashes, rain putting out
  burning mobs.

### 4.14 Structure: sandstone well

Based on MC's desert well. The rarity and placement rules come from the code; **the block layout is
the demo's own design** (a sandstone platform, a water basin, a low rim, four pillars and a flat
roof), not a copy of the game's.

| Behaviour | MC source | Demo |
|---|---|---|
| Rarity | `data/worldgen/placement/MiscOverworldPlacements.DESERT_WELL`: `RarityFilter.onAverageOnceEvery(1000)`, about **1 chunk in 1000** | Same seeded roll per chunk (tested: 40,000 chunks gave 1/1000 ± 30 %) |
| Position | `InSquarePlacement.spread()`, then `PlacementUtils.HEIGHTMAP` and `OffsetPlacement.of(Direction.DOWN)`: a random spot in the chunk, on the top surface block | Random spot (kept 2 blocks from the chunk edge so the well never crosses chunks); top solid block, plants ignored |
| Ground check | `BlockPredicate.allOf(matchesBlocks(SAND), volumeMatch(-2,-2,-2 … 2,-1,2, not air))`: the block is sand and the 5 × 5 area 1–2 below has no air | Same check, plus above sea level |
| Biome | Only placed in desert biomes | The demo has no biomes, so any surface sand that passes the check can get one (mostly beaches) |

- **New block:** sandstone (hardness 0.8 like `Blocks.SANDSTONE`, pickaxe needed for drops; original
  texture), appended to the block registry.
- **Nearest well on seed 12345:** x = 197, z = 281, roof at y = 54, about 343 blocks from spawn. Use
  `/tp 197 56 281`.
- **Multiplayer:** generation is chunk-local and seeded, so every client builds the identical well,
  and changes to it sync like any other block edit (tested with two clients).

### 4.15 Clouds

`web/src/render/clouds.js`. The cloud pattern is original: seeded noise thresholded into
8-block square cells, tiling every 1024 blocks.

- **Height:** MC `EnvironmentAttributes.CLOUD_HEIGHT` defaults to **192.33** in a 384-block-tall
  world. The demo world is 128 tall, so clouds sit at y = 118, just above the highest peaks.
- **Drift:** MC `CloudRenderer` offsets clouds along x by **0.03** blocks per tick. The demo uses the
  same speed and drives it from the shared game time, so every player sees the same clouds in the
  same place.
- **Colour:** clouds dim with the night sky light, and turn greyer and heavier in rain (MC blends
  `CLOUD_COLOR` toward grey in rain). Hidden underwater.
- **Simplification:** a single flat translucent layer (MC draws 3D cloud boxes in "fancy" mode).

---

## 5. Stage 7: local-network multiplayer (web demo)

**How MC splits the work.** The client simulates its own player's movement and reports the
result every tick (`ServerboundMovePlayerPacket`). The server is authoritative for everything
else: blocks, items, health, inventory, commands. It accepts movement reports after checks in
`server/network/ServerGamePacketListenerImpl.handleMovePlayer`. The demo uses the same split:
- **Host:** `web/tools/server.mjs` runs the one real `Simulation`.
- **Browsers:** each runs `RemoteSim` (`web/src/client/net.js`), which steps only its own player
  locally and mirrors the rest from the host.

**Movement checks** (`web/src/core/serverMove.js`), each from `handleMovePlayer`:

| MC behaviour | Detail | Demo |
|---|---|---|
| Pending teleport | `awaitingPositionFromClient` / `awaitingTeleport`: after a server teleport (`ClientboundPlayerPositionPacket`), moves are ignored until the client sends `ServerboundAcceptTeleportationPacket` with the matching id | Every report carries `tp` = the last teleport id the client applied; mismatched reports are ignored. `/tp`, respawn and rejected moves all go through `Simulation.teleportPlayer`. |
| "moved too quickly" | (moved distance² − expected distance²) > **100** (300 when gliding), scaled by up to 5 queued packets; the server teleports the player back | > 100 → snap back (expected = last accepted movement) |
| Jump detection | Server-side `onGround && !packet.onGround && dy > 0` → `jumpFromGround()` (exhaustion, statistics) | Same; emits `jump` for hunger and sound |
| "moved wrongly" | The server moves the player's box with collision; if it ends > **0.0625** (squared) from the reported position, it rejects when the move collides with something new. The vertical part of that error is always zeroed (`if (yDist > -0.5 \|\| yDist < 0.5)` is always true), and creative players are exempt. | x/z error > 0.0625 and the target box overlaps a block → snap back; creative exempt |
| Fall damage | `doCheckFallDamage(clientDelta…, packet.onGround)` accumulates fall distance from the *reported* movement; moving upwards resets it | Same, including water landings |
| Hunger from movement | `checkMovementStatistics` → sprint/swim exhaustion | Same rates as §4.5, from the reported movement |

**Protocol** (JSON over a WebSocket at `/ws`, 20 Hz):
- **Client → host:**
  - `hello {name, version}`
  - `tick {tp, x, y, z, yaw, pitch, onGround, sprinting, crouching, flying, horizontalCollision, input}` every client tick
  - `command {req, line}`, `chat {text}`, `inv {action}`, `respawn`
- **Host → client:**
  - `welcome`: seed, time, all block edits, your full state, other players
  - `state`: every tick. Time, public fields of all players, item entities, your private fields
    (inventory, health, food…), and the tick's events (block changes, breaks, hurts, pickups, your teleports)
  - `commandResult {req, ok, message}`, `chat {from, text}`, `left {id}`
- **Block changes** are sent as edits: each browser generates terrain itself from the seed, so only
  changes travel over the network (welcome sends all edits so far; afterwards the per-tick
  `blockChanged` events).
- **Interpolation:** remote players and items are drawn between the last two host states. Each
  browser plays its own footsteps from local physics and skips the host's copies.

**Security and robustness choices (demo):**
- **Listening:** `npm start` listens on 127.0.0.1 only; `npm run lan` opens it to the network.
- **Origin check:** the WebSocket handshake rejects any `Origin` whose host differs from the page's
  own host, so other websites can't connect.
- **Limits:** messages are capped at 1 MiB, text frames only, client masking required (RFC 6455).
  Names must match `[A-Za-z0-9_-]{1,16}`; chat and commands are truncated to 256 characters.
  A client's queued ticks are capped at 20.
- **Saving:** the world (seed, time, edits) and each player by name are written atomically to
  `web/saves/world-<seed>.json` every 30 s and on Ctrl+C. Players resume where they left.

**Known limits:**
- No lag compensation for breaking blocks: the host checks reach against its latest position for you.
- A browser tab in the background stops its game loop (`requestAnimationFrame` pauses), so that
  player freezes in place for others until the tab is shown again.

### 4.8 Empty-hand arm

When the selected slot is empty, MC draws the player's bare arm
(`client/renderer/FirstPersonHandsAndItemsRenderer.renderPlayerArm`; this class was
`ItemInHandRenderer` in older versions). The demo uses the same placement idea (lower right, angled
in toward the centre) and the same swing curves for progress *a*:
- offsets −0.3·sin(√a·π) sideways, 0.4·sin(√a·2π) up and down, −0.4·sin(a·π) forward;
- a turn of sin(√a·π)·70° and a tilt of sin(a²·π)·−20°.

Offsets and angles are scaled to the demo's hand camera. The arm is the demo's own Rover character:
a skin-toned forearm and hand with an orange suit cuff.
