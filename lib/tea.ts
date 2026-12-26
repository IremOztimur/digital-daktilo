import * as THREE from 'three';

/** Outside of the ince belli glass, foot to rim: round belly, pinched waist, open lip. */
export const WALL = new THREE.SplineCurve(
  [[1.12, 0], [1.3, 0.12], [1.52, 0.7], [1.6, 1.4], [1.45, 2.2], [1.22, 3], [1.2, 3.5], [1.4, 4.3], [1.72, 5.2]].map(([r, y]) => new THREE.Vector2(r, y)),
);
export const RIM = 5.2;
export const FULL = 4.35;
const FLOOR = 0.5;
const BRIM = 5.08;

const STEPS = 256;
/** Radius at evenly spaced heights: this is asked thousands of times a frame while the tea moves. */
const RADII = (() => {
  const line = WALL.getPoints(400);
  return Float32Array.from({ length: STEPS + 1 }, (_, i) => {
    const y = (i / STEPS) * RIM;
    const k = Math.max(1, line.findIndex((p) => p.y >= y - 1e-6));
    const [a, b] = [line[k - 1], line[k]];
    return THREE.MathUtils.lerp(a.x, b.x, THREE.MathUtils.clamp((y - a.y) / (b.y - a.y), 0, 1));
  });
})();

export function wallAt(y: number) {
  const at = THREE.MathUtils.clamp(y / RIM, 0, 1) * STEPS;
  const i = Math.min(STEPS - 1, Math.floor(at));
  return RADII[i] + (RADII[i + 1] - RADII[i]) * (at - i);
}

/** Five sips to a glass; the last one empties it. */
const SIPS = [FULL, 3.6, 2.85, 2.1, 1.35, FLOOR];
export function afterSip(level: number) {
  return SIPS.find((l) => l < level - 0.05) ?? FLOOR;
}
export function isEmpty(level: number) {
  return level < FLOOR + 0.05;
}

/** How far the glass has to lean before tea at this height reaches the lip. */
export function leanFor(level: number) {
  return Math.min(1.12, Math.atan((RIM - level) / 1.55) + 0.06);
}

const COLUMNS = 64;
const ROWS = 22;
const RINGS = 6;

/** The tea itself. Its surface stays level with the world however the glass is held. */
export class Tea {
  readonly geometry = new THREE.BufferGeometry();
  private position = new THREE.BufferAttribute(new Float32Array((1 + COLUMNS * (ROWS + 1 + RINGS + 1)) * 3), 3);
  private last = '';

  constructor() {
    const index: number[] = [];
    const ring = (row: number, c: number) => 1 + row * COLUMNS + (c % COLUMNS);
    for (let c = 0; c < COLUMNS; c++) {
      index.push(0, ring(0, c), ring(0, c + 1));
      for (let row = 0; row <= ROWS + RINGS; row++) {
        // The edge of the surface has its own ring, so wall and surface shade apart.
        if (row === ROWS) continue;
        const [a, b, d, e] = [ring(row, c), ring(row, c + 1), ring(row + 1, c), ring(row + 1, c + 1)];
        index.push(a, d, b, b, d, e);
      }
    }
    this.geometry.setAttribute('position', this.position);
    this.geometry.setIndex(index);
    this.pour(FULL, new THREE.Vector3(0, 1, 0));
  }

  /** `up` is the world's up, seen from inside the glass. */
  pour(level: number, up: THREE.Vector3) {
    const slopeX = up.x / Math.max(0.2, up.y);
    const slopeZ = up.z / Math.max(0.2, up.y);
    const key = `${level.toFixed(3)} ${slopeX.toFixed(3)} ${slopeZ.toFixed(3)}`;
    if (key === this.last) return;
    this.last = key;
    const { position } = this;
    const inner = (y: number) => wallAt(y) - 0.1;
    position.setXYZ(0, 0, FLOOR, 0);
    let middle = 0;
    const edge: [number, number, number][] = [];
    for (let c = 0; c < COLUMNS; c++) {
      const turn = (c / COLUMNS) * Math.PI * 2;
      const [x, z] = [Math.sin(turn), Math.cos(turn)];
      const slope = x * slopeX + z * slopeZ;
      let top = level;
      for (let i = 0; i < 12; i++) top = (top + THREE.MathUtils.clamp(level - inner(top) * slope, FLOOR + 0.01, BRIM)) / 2;
      for (let row = 0; row <= ROWS; row++) {
        const y = FLOOR + ((top - FLOOR) * row) / ROWS;
        position.setXYZ(1 + row * COLUMNS + c, x * inner(y), y, z * inner(y));
      }
      edge.push([x * inner(top), top, z * inner(top)]);
      middle += top / COLUMNS;
    }
    edge.forEach(([x, y, z], c) => {
      for (let i = 0; i <= RINGS; i++) {
        const t = 1 - i / RINGS;
        position.setXYZ(1 + (ROWS + 1 + i) * COLUMNS + c, x * t, middle + (y - middle) * t, z * t);
      }
    });
    position.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
  }
}
