import * as THREE from 'three';
import { Terrain } from './Terrain.js';
import { Vegetation } from './Vegetation.js';
import { Environment } from './Environment.js';

/**
 * World — owns terrain, vegetation, environment. Provides ground queries and
 * static colliders used by the player controller.
 */
export class World {
  constructor(scene, renderer, loader) {
    this.scene = scene;
    this.terrain = new Terrain(scene);
    this.environment = new Environment(scene, renderer);
    this.vegetation = new Vegetation(scene, this.terrain, loader);
    this.ready = this.vegetation.init(scene, this.terrain, loader);
  }

  getHeight(x, z) { return this.terrain.getHeight(x, z); }
  getColliders() { return this.vegetation.colliders; }

  update(dt, elapsed, playerPos) {
    this.vegetation.update(elapsed);
    this.environment.update(playerPos);
  }
}
