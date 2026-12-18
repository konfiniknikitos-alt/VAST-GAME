// Global tuning constants for VAST.

export const WORLD = {
  SIZE: 240,            // terrain size (meters)
  SEGMENTS: 160,        // terrain resolution
  BOUNDS: 112,          // soft player bounds
  TREE_COUNT_A: 26,     // pine_tree.glb instances
  TREE_COUNT_B: 22,     // pine_tree 2.glb instances
  TREE_MIN_DIST: 8,     // min spacing between trees
  TREE_KEEPOUT: 15,     // clear radius around spawn
  GRASS_PATCHES: 750,   // grass clump instances per material part
  GRASS_RADIUS: 88,
};

export const PLAYER = {
  EYE_HEIGHT: 1.62,
  RADIUS: 0.35,
  WALK_SPEED: 4.3,
  SPRINT_SPEED: 7.6,
  AIM_SPEED_FACTOR: 0.55,
  ACCEL_GROUND: 14,
  ACCEL_AIR: 3.2,
  GRAVITY: 23,
  JUMP_VELOCITY: 7.6,
  MOUSE_SENS: 0.0021,
};

export const CAMERA = {
  WORLD_FOV: 75,
  WORLD_FOV_AIM: 58,
  VM_FOV: 55,           // separate viewmodel FOV (requirement)
  VM_FOV_AIM: 40,
  NEAR: 0.08,
  FAR: 420,
};

export const WEAPON = {
  NAME: 'AK-47',
  RATE: 600 / 60,       // shots per second (600 rpm)
  MAG: 30,
  RESERVE: 90,
  RELOAD_TIME: 2.4,
  EQUIP_TIME: 0.9,
  HOLSTER_TIME: 0.7,
};
