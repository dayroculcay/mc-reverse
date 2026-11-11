// Shared constants for the simulation. Values marked "MC" come from the
// decompiled 26.3 client; see ../../../NOTES.md for where each one lives.

export const TICKS_PER_SECOND = 20; // MC: fixed 20 Hz game tick
export const TICK_MS = 1000 / TICKS_PER_SECOND;

export const CHUNK_SIZE = 16; // MC: 16x16 columns
export const WORLD_HEIGHT = 128; // simplified (MC overworld: -64..320)
export const SEA_LEVEL = 48; // simplified (MC: 63)

// Terrain density is sampled on a coarse grid and trilinearly interpolated
// between corners, like MC's InterpolatedFunction(cellXZ=4, cellY=8).
export const CELL_XZ = 4;
export const CELL_Y = 8;

export const PHYS = Object.freeze({
  width: 0.6, // MC Avatar.STANDING_DIMENSIONS
  height: 1.8,
  crouchHeight: 1.5, // MC crouching pose
  eyeHeight: 1.62, // MC Avatar.DEFAULT_EYE_HEIGHT
  crouchEyeHeight: 1.27,

  walkSpeed: 0.1, // MC Attributes.MOVEMENT_SPEED for players
  sprintMultiplier: 1.3, // MC SPEED_MODIFIER_SPRINTING (+30% of total)
  inputFriction: 0.98, // MC LivingEntity.INPUT_FRICTION
  sneakInputScale: 0.3, // MC Attributes.SNEAKING_SPEED

  jumpVelocity: 0.42, // MC Attributes.JUMP_STRENGTH
  sprintJumpBoost: 0.2, // MC LivingEntity.jumpFromGround
  jumpDelayTicks: 10, // MC noJumpDelay

  gravity: 0.08, // MC Attributes.GRAVITY
  horizontalDrag: 0.91, // MC BASE_HORIZONTAL_AIR_DRAG
  verticalDrag: 0.98, // MC BASE_VERTICAL_AIR_DRAG
  defaultFriction: 0.6, // MC Block.getFriction default
  airAccel: 0.02, // MC Player.getFlyingSpeed (not flying)
  airAccelSprint: 0.026,
  stepHeight: 0.6, // MC Attributes.STEP_HEIGHT (also edge-guard drop height)
  minVelocity: 0.003, // MC LivingEntity.aiStep snap-to-zero

  // Water (simplified from LivingEntity.travelInFluid)
  waterAccel: 0.02,
  waterDrag: 0.8,
  waterSwimUp: 0.04, // MC jumpInLiquid
  waterClimbOut: 0.3,

  // Creative flight (MC Abilities / Player.travel / LocalPlayer.aiStep)
  flyingSpeed: 0.05, // Abilities.flyingSpeed; doubled while sprinting
  flyVerticalAccel: 3, // jump/sneak add ± flyingSpeed * 3 to vy per tick
  flyVerticalDrag: 0.6, // vy after a flying tick = vy before * 0.6 (no gravity)
});

export const REACH = 4.5; // MC Player.DEFAULT_BLOCK_INTERACTION_RANGE
export const BREAK_COOLDOWN_TICKS = 5; // MC MultiPlayerGameMode.destroyDelay
export const PLACE_REPEAT_TICKS = 4; // MC Minecraft.rightClickDelay
export const BLOCK_HIT_EVENT_INTERVAL = 4; // demo choice: how often to emit hit sounds while mining

export const SPRINT_WINDOW = 7; // MC Options.sprintWindow default (ticks)
export const SWING_DURATION = 6; // MC SwingAnimation.DEFAULT (ticks)
export const FLY_TOGGLE_WINDOW = 7; // MC LocalPlayer jumpTriggerTime (double-tap jump)

export const VOID_Y = -32; // below this the player is respawned
