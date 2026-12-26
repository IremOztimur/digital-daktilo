import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';

/*
 * A left hand already closed around the glass, in the glass's own space (foot at the origin).
 * It is described as rounded bones and skinned by meshing the smooth distance to them, so
 * the joints and the web of the thumb flow into each other the way flesh does.
 */

export interface Bone {
  a: THREE.Vector3;
  b: THREE.Vector3;
  ra: number;
  rb: number;
}

/** From the glass towards the palm, and towards the thumb. The palm sits to the left. */
const PALM = new THREE.Vector3(-0.86, 0, 0.51);
const THUMB = new THREE.Vector3(0.51, 0, 0.86);
const at = (palm: number, y: number, thumb: number) =>
  new THREE.Vector3(0, y, 0).addScaledVector(PALM, palm).addScaledVector(THUMB, thumb);
const chain = (points: THREE.Vector3[], radii: number[]): Bone[] =>
  points.slice(1).map((b, i) => ({ a: points[i], b, ra: radii[i], rb: radii[i + 1] }));

const WRIST = at(5.5, 2.35, 2.7);
/** The way the forearm leaves the glass: back past the typist's shoulder. */
export const ARM = at(0.74, 0.2, 0.6).normalize();
/** The side the open grip closes from. */
export const GRASP = PALM;

const FINGERS: Bone[][] = [
  { y: 4.02, r: 0.45, reach: 1, far: 0 },
  { y: 3.08, r: 0.46, reach: 1.06, far: 0 },
  { y: 2.16, r: 0.43, reach: 1.04, far: 0.2 },
  { y: 1.32, r: 0.37, reach: 0.9, far: 0.2 },
].map(({ y, r, reach, far }) =>
  chain(
    [at(3, y - 0.05, -0.35), at(1.35, y + 0.08, -1.92 - far), at(-0.35 * reach, y, -1.83 - far), at(-1.35 * reach, y - 0.06, -1.05 - far)],
    [r * 1.16, r * 1.05, r * 0.96, r * 0.82],
  ),
);
const THUMB_BONES = chain([at(4.8, 2.7, 2.5), at(3, 3.55, 2.7), at(1.15, 3.82, 2.08), at(-0.35, 3.74, 1.72)], [0.86, 0.6, 0.53, 0.42]);
const PALM_BONES: Bone[] = [
  ...FINGERS.map((f, i) => ({ a: f[0].a, b: WRIST.clone().add(new THREE.Vector3(0, 0.45 - i * 0.3, 0)), ra: 0.56, rb: 0.78 })),
  { a: at(4.7, 2.3, 2.2), b: at(3.5, 2.6, 1.0), ra: 0.85, rb: 0.6 },
  { a: WRIST, b: WRIST.clone().addScaledVector(ARM, 5), ra: 0.92, rb: 1.1 },
];
const SLEEVE = { a: WRIST.clone().addScaledVector(ARM, 1.9), b: WRIST.clone().addScaledVector(ARM, 46), ra: 1.42, rb: 3 };

/** Everything the hand covers, for drawing its outline over the page. */
export const BONES: Bone[] = [...FINGERS.flat(), ...THUMB_BONES, ...PALM_BONES, SLEEVE];

const melt = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

function toBone(x: number, y: number, z: number, { a, b, ra, rb }: Bone) {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const px = x - a.x, py = y - a.y, pz = z - a.z;
  const t = Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz)));
  return Math.hypot(px - dx * t, py - dy * t, pz - dz * t) - (ra + (rb - ra) * t);
}

function flesh(x: number, y: number, z: number) {
  const nearest = (bones: Bone[], k: number) => bones.reduce((d, bone) => melt(d, toBone(x, y, z, bone), k), 99);
  const palm = nearest(PALM_BONES, 0.7);
  let d = palm;
  // Each finger grows out of the palm, but never out of its neighbour.
  for (const finger of FINGERS) d = Math.min(d, melt(palm, nearest(finger, 0.16), 0.5));
  return Math.min(d, melt(palm, nearest(THUMB_BONES, 0.2), 0.8));
}

/** Surface nets: one vertex in every cell the surface crosses, a quad for every edge it cuts. */
function skin(cell: number) {
  const box = new THREE.Box3();
  for (const { a, b } of [...FINGERS.flat(), ...THUMB_BONES, ...PALM_BONES]) box.expandByPoint(a).expandByPoint(b);
  box.expandByScalar(1.4);
  const n = box.getSize(new THREE.Vector3()).divideScalar(cell).ceil();
  const [nx, ny, nz] = [n.x + 1, n.y + 1, n.z + 1];
  const { min } = box;
  const field = new Float32Array(nx * ny * nz);
  // Most of the box is far from the skin. One look at the middle of a block settles all of it.
  const block = 5;
  const far = (block / 2) * cell * Math.sqrt(3) + 0.3;
  for (let k0 = 0; k0 < nz; k0 += block)
    for (let j0 = 0; j0 < ny; j0 += block)
      for (let h0 = 0; h0 < nx; h0 += block) {
        const middle = flesh(min.x + (h0 + 2) * cell, min.y + (j0 + 2) * cell, min.z + (k0 + 2) * cell);
        for (let k = k0; k < Math.min(nz, k0 + block); k++)
          for (let j = j0; j < Math.min(ny, j0 + block); j++)
            for (let h = h0; h < Math.min(nx, h0 + block); h++)
              field[h + j * nx + k * nx * ny] = Math.abs(middle) > far ? middle : flesh(min.x + h * cell, min.y + j * cell, min.z + k * cell);
      }

  const stride = [1, nx, nx * ny];
  const vertex = new Int32Array(field.length).fill(-1);
  const positions: number[] = [];
  const index: number[] = [];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let h = 0; h < nx - 1; h++) {
        const at = h + j * stride[1] + k * stride[2];
        let crossings = 0;
        const sum = [0, 0, 0];
        for (let axis = 0; axis < 3; axis++) {
          const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
          for (let c = 0; c < 4; c++) {
            const corner = [0, 0, 0];
            corner[u] = c & 1;
            corner[v] = c >> 1;
            const from = at + corner[0] + corner[1] * stride[1] + corner[2] * stride[2];
            const a = field[from], b = field[from + stride[axis]];
            if (a < 0 === b < 0) continue;
            corner[axis] = a / (a - b);
            crossings++;
            for (let i = 0; i < 3; i++) sum[i] += corner[i];
          }
        }
        if (!crossings) continue;
        vertex[at] = positions.length / 3;
        positions.push(min.x + (h + sum[0] / crossings) * cell, min.y + (j + sum[1] / crossings) * cell, min.z + (k + sum[2] / crossings) * cell);
        for (let axis = 0; axis < 3; axis++) {
          const [u, v] = [stride[(axis + 1) % 3], stride[(axis + 2) % 3]];
          const inside = field[at] < 0;
          if (inside === field[at + stride[axis]] < 0) continue;
          const quad = [vertex[at], vertex[at - u], vertex[at - u - v], vertex[at - v]];
          if (quad.some((i) => i === undefined || i < 0)) continue;
          if (!inside) quad.reverse();
          index.push(quad[0], quad[1], quad[2], quad[0], quad[2], quad[3]);
        }
      }

  const normals: number[] = [];
  const colours: number[] = [];
  const base = new THREE.Color('#c58a68');
  const warm = new THREE.Color('#b5614a');
  const mix = new THREE.Color();
  const knuckles = [...FINGERS.flatMap((f) => [f[0].b, f[1].b, f[2].b]), THUMB_BONES[1].b, THUMB_BONES[2].b];
  const normal = new THREE.Vector3();
  const p = new THREE.Vector3();
  const e = 0.03;
  for (let i = 0; i < positions.length; i += 3) {
    p.fromArray(positions, i);
    normal.set(
      flesh(p.x + e, p.y, p.z) - flesh(p.x - e, p.y, p.z),
      flesh(p.x, p.y + e, p.z) - flesh(p.x, p.y - e, p.z),
      flesh(p.x, p.y, p.z + e) - flesh(p.x, p.y, p.z - e),
    ).normalize();
    normals.push(normal.x, normal.y, normal.z);
    // Blood sits near the surface at the joints and fingertips.
    const near = Math.min(...knuckles.map((q) => q.distanceTo(p)));
    mix.copy(base).lerp(warm, 0.5 * Math.max(0, 1 - near / 0.95));
    colours.push(mix.r, mix.g, mix.b);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geometry.setIndex(index);
  return geometry;
}

export function buildHand(): THREE.Group {
  const hand = new THREE.Group();
  // Everything is coloured by vertex, so skin, nails and wool share one shader. The first reach
  // for the glass must not have to wait for three.
  const add = (geometry: THREE.BufferGeometry, roughness: number, colour?: string) => {
    if (colour) {
      const { r, g, b } = new THREE.Color(colour);
      const count = geometry.attributes.position.count;
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3));
    }
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness }));
    mesh.castShadow = mesh.receiveShadow = true;
    hand.add(mesh);
    return mesh;
  };
  add(skin(0.15), 0.6);

  const nails = [...FINGERS, THUMB_BONES].map((bones) => {
    const { a, b, rb } = bones[bones.length - 1];
    const along = b.clone().sub(a).normalize();
    const out = new THREE.Vector3(b.x, 0, b.z).normalize();
    out.addScaledVector(along, -out.dot(along)).normalize();
    const turn = new THREE.Matrix4().makeBasis(along, out, along.clone().cross(out));
    turn.setPosition(b.clone().addScaledVector(along, rb * 0.2).addScaledVector(out, rb * 0.86));
    return new THREE.SphereGeometry(1, 20, 12).scale(rb * 0.72, rb * 0.16, rb * 0.6).applyMatrix4(turn);
  });
  add(BufferGeometryUtils.mergeGeometries(nails), 0.3, '#d9a58d');
  nails.forEach((g) => g.dispose());

  // A wool jumper, with a ribbed cuff
  const wool = '#3f4a4c';
  const length = SLEEVE.a.distanceTo(SLEEVE.b);
  const upright = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), ARM);
  const arm = add(new THREE.CylinderGeometry(SLEEVE.rb, SLEEVE.ra, length, 40, 1, true).translate(0, length / 2 + 0.9, 0), 1, wool);
  const ribs: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(1.36, 1.3, 1.5, 48, 1, true).translate(0, 0.6, 0), new THREE.TorusGeometry(1.24, 0.12, 10, 48).rotateX(Math.PI / 2).translate(0, -0.12, 0)];
  for (let i = 0; i < 26; i++) {
    const turn = (i / 26) * Math.PI * 2;
    ribs.push(new THREE.CapsuleGeometry(0.1, 1.3, 4, 8).translate(Math.cos(turn) * 1.33, 0.55, Math.sin(turn) * 1.33));
  }
  const cuff = add(BufferGeometryUtils.mergeGeometries(ribs), 1, wool);
  ribs.forEach((g) => g.dispose());
  for (const part of [arm, cuff]) {
    part.position.copy(SLEEVE.a);
    part.quaternion.copy(upright);
  }
  return hand;
}
