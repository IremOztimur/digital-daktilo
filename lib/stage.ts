import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { KEY_ROWS, keyFor } from './keys';
import { impactSeconds, LEVER_SECONDS, type MachineId } from './sound';

/*
 * The strike point is the origin: x right, y up, z towards the typist. One unit is about
 * a centimetre. The sheet leans back by TILT and the camera looks straight at it, so the
 * sheet stays parallel to the screen and the real, selectable text can lie exactly on it.
 */
const TILT = THREE.MathUtils.degToRad(36);
const UP = new THREE.Vector3(0, Math.cos(TILT), -Math.sin(TILT));
const OUT = new THREE.Vector3(0, Math.sin(TILT), Math.cos(TILT));
const PAPER_WIDTH = 21;
const ROLLER = 1.25;
const KEY_TRAVEL = 0.42;

const PAINT: Record<MachineId, { body: string; key: string; legend: string }> = {
  pistachio: { body: '#7f9f8b', key: '#1d3029', legend: '#eef0dc' },
  brick: { body: '#96291c', key: '#1d1917', legend: '#f3e9da' },
  midnight: { body: '#24324f', key: '#e2dcc8', legend: '#28324a' },
};

export type Move = 'step' | 'slide' | 'return';

interface Key {
  group: THREE.Group;
  rest: number;
  depth: number;
  speed: number;
  down: boolean;
  bar: number;
  /** When it may come back up; Infinity while a finger is on it. */
  until: number;
}

interface Swing {
  bar: number;
  start: number;
  impact: number;
  /** When the finger left the key. Until then the bar hangs just off the paper. */
  freed: number;
}

/**
 * One letter of carriage travel. The escapement lets go in two bites: a slip as the type
 * reaches the paper, and the rest of the space only when the key comes back up.
 */
interface Escape {
  base: number;
  slip: number;
  to: number;
}

interface Callbacks {
  onKey(char: string): void;
  onKeyUp(char: string): void;
  onLever(): void;
  /** Carriage offset in CSS pixels, called in the same frame it is drawn. */
  onCarriage(px: number): void;
}

const SPACE = ' ';
const damp = THREE.MathUtils.damp;

export class Stage {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(26, 1, 1, 400);
  private timer = new THREE.Timer();
  private machine = new THREE.Group();
  private carriage = new THREE.Group();
  private roller = new THREE.Group();
  private lever = new THREE.Group();
  private guide = new THREE.Group();
  private vibrator = new THREE.Group();
  private spools: THREE.Object3D[] = [];
  private sheet!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private curl!: THREE.Mesh;
  private bars!: THREE.InstancedMesh;
  private barPose: { at: THREE.Vector3; rest: THREE.Quaternion; hit: THREE.Quaternion }[] = [];
  private keys = new Map<string, Key>();
  private swings: Swing[] = [];
  private bodyPaint = new THREE.MeshPhysicalMaterial({ roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.4, bumpScale: 0.5 });
  private keyPaint = new THREE.MeshPhysicalMaterial({ roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.3 });
  private legends = document.createElement('canvas');
  private legendMap = new THREE.CanvasTexture(this.legends);
  private badge = document.createElement('canvas');
  private badgeMap = new THREE.CanvasTexture(this.badge);
  private sun = new THREE.DirectionalLight('#fff0d2', 3.2);
  private lamp = new THREE.SpotLight('#ffdcb4', 0, 0, 0.62, 0.9, 0);
  private sky = new THREE.HemisphereLight('#dfe9f2', '#8a6a4c', 0.7);
  private casement!: THREE.Group;
  private teaGlow!: THREE.MeshBasicMaterial;
  private environment: THREE.WebGLRenderTarget;
  private ray = new THREE.Raycaster();
  private hot: THREE.Object3D[] = [];
  private pressed: string | null = null;
  private listeners = new AbortController();

  private running = false;
  private now = 0;
  private look: { machine: MachineId; lamp: boolean } = { machine: 'pistachio', lamp: false };
  private size = { width: 1, height: 1, scale: 1, strikeY: 0 };
  private strikeY = 0;
  private shift = { value: 0, from: 0, to: 0, start: 0, time: 0, move: 'step' as Move };
  private point = { value: 0, to: 0 };
  private pull = { start: -10, slide: 0 };
  private escape: Escape | null = null;
  private impactAt = 0;
  private looseAt = 0;
  private struck = '';
  private shifted = { value: 0, to: 0 };
  private lift = 0;
  private spin = 0;
  private rise = 0;
  private calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(
    private canvas: HTMLCanvasElement,
    private on: Callbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    // Seeing the desk through the tea costs a second render of the scene; a small one is plenty.
    this.renderer.transmissionResolutionScale = 0.3;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.timer.connect(document);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const studio = new RoomEnvironment();
    this.environment = pmrem.fromScene(studio, 0.04);
    studio.dispose();
    pmrem.dispose();
    this.scene.environment = this.environment.texture;

    this.camera.up.copy(UP);
    this.buildRoom();
    this.buildCarriage();
    this.buildMachine();
    this.buildKeys();
    this.scene.add(this.machine, this.carriage);
    this.listen();
    void this.drawLettering();
  }

  // ---- What the page tells the machine -------------------------------------------------

  setLook(machine: MachineId, lamp: boolean) {
    this.look = { machine, lamp };
    const paint = PAINT[machine];
    this.bodyPaint.color.set(paint.body);
    this.keyPaint.color.set(paint.key);
    this.sun.intensity = lamp ? 0 : 2.5;
    this.lamp.intensity = lamp ? 3.4 : 0;
    this.sun.castShadow = !lamp;
    this.lamp.castShadow = lamp;
    this.casement.visible = !lamp;
    this.teaGlow.opacity = lamp ? 0.4 : 0.75;
    this.sky.intensity = lamp ? 0.16 : 0.6;
    this.scene.environmentIntensity = lamp ? 0.14 : 0.36;
    this.scene.background = new THREE.Color(lamp ? '#14110f' : '#4a3527');
    void this.drawLettering();
    this.wake();
  }

  /** `paperPx` is the width of the text sheet; everything else is scaled to match it. */
  layout(width: number, height: number, strikeY: number, paperPx: number) {
    const first = this.strikeY === 0;
    this.size = { width, height, scale: paperPx / PAPER_WIDTH, strikeY };
    if (first || this.calm.matches) this.strikeY = strikeY;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height, false);
    // On a phone the sheet may run off the sides, but the keyboard has to fit.
    this.machine.scale.setScalar(Math.min(0.92, width / (24.5 * this.size.scale)));
    this.wake();
  }

  /** Height of the sheet above the strike point, in CSS pixels. */
  setSheet(px: number) {
    this.rise = px;
    this.wake();
  }

  moveCarriage(px: number, move: Move, seconds: number) {
    const { shift } = this;
    this.escape = null;
    shift.from = shift.value;
    shift.to = px;
    shift.move = move;
    shift.start = this.clock() + (move === 'return' ? LEVER_SECONDS : 0);
    shift.time = this.calm.matches ? 0 : seconds;
    this.wake();
  }

  /** Advance one space the way the escapement does, timed by the last key struck. */
  advance(px: number) {
    if (this.calm.matches) return this.moveCarriage(px, 'step', 0);
    const base = this.escape?.to ?? this.shift.to;
    this.escape = { base, slip: base + (px - base) * 0.22, to: px };
    this.shift.to = px;
    this.wake();
  }

  /** Where along the line the type lands when the carriage is told to stay still. */
  setPoint(px: number) {
    this.point.to = px;
    this.wake();
  }

  /** The hand pushes the lever, and keeps pushing until the carriage meets its stop. */
  pullLever(slide: number) {
    this.pull = { start: this.clock(), slide };
    this.wake();
  }

  /** Capitals: the whole basket of type drops, so the other face of each slug lands. */
  setShift(on: boolean, side: 'shiftL' | 'shiftR' = 'shiftL') {
    this.shifted.to = on ? 1 : 0;
    for (const name of ['shiftL', 'shiftR']) {
      const key = this.keys.get(name)!;
      key.down = on && name === side;
      key.speed = 40;
      key.until = key.down ? Infinity : 0;
    }
    this.wake();
  }

  /** The key stays down until release(). */
  strike(char: string, velocity: number) {
    const key = this.keys.get(keyFor(char));
    if (!key) return;
    const now = this.clock();
    key.down = true;
    key.speed = 55 + velocity * 70;
    key.until = Infinity;
    this.struck = keyFor(char);
    this.looseAt = Infinity;
    // The space bar trips the escapement directly: no typebar, no ribbon, nothing to wait for.
    const space = this.struck === SPACE;
    const impact = space ? 0.012 : impactSeconds(velocity);
    this.impactAt = now + impact;
    if (!space) this.spin += 0.09;
    if (!space && !this.calm.matches) {
      // A bar struck again starts over; every other one finishes its own way back.
      this.swings = this.swings.filter((s) => s.bar !== key.bar);
      for (const s of this.swings) s.freed = Math.min(s.freed, now);
      this.swings.push({ bar: key.bar, start: now, impact, freed: Infinity });
    }
    this.wake();
  }

  release(char: string) {
    const key = this.keys.get(char);
    if (!key) return;
    // Even the quickest tap reaches the bottom, and the type always reaches the paper.
    const now = this.clock();
    key.until = now + 0.03;
    for (const s of this.swings) if (s.bar === key.bar && char !== SPACE) s.freed = Math.min(s.freed, now);
    if (char === this.struck) this.looseAt = Math.max(now, this.impactAt + 0.012);
    this.wake();
  }

  dispose() {
    this.listeners.abort();
    this.renderer.setAnimationLoop(null);
    this.timer.dispose();
    const seen = new Set<{ dispose(): void }>();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Light) o.dispose();
      if (!(o instanceof THREE.Mesh)) return;
      if (o instanceof THREE.InstancedMesh) o.dispose();
      seen.add(o.geometry);
      for (const material of [o.material].flat() as THREE.Material[]) {
        seen.add(material);
        for (const value of Object.values(material)) if (value instanceof THREE.Texture) seen.add(value);
      }
    });
    seen.forEach((thing) => thing.dispose());
    this.environment.dispose();
    this.renderer.dispose();
  }

  // ---- Every frame ---------------------------------------------------------------------

  private clock() {
    return performance.now() / 1000;
  }

  /** Nothing is drawn while nothing moves. */
  private wake() {
    if (this.running) return;
    this.running = true;
    this.timer.update();
    this.renderer.setAnimationLoop(this.frame);
  }

  private frame = () => {
    this.timer.update();
    const dt = Math.min(0.05, this.timer.getDelta());
    this.now = this.clock();
    const { now, size, shift, point } = this;
    let busy = false;
    const settle = (from: number, to: number, rate: number, close: number) => {
      const next = damp(from, to, rate, dt);
      if (Math.abs(next - to) < close) return to;
      busy = true;
      return next;
    };

    // Carriage
    const { escape } = this;
    if (escape) {
      const goal = now < this.impactAt ? escape.base : now < this.looseAt ? escape.slip : escape.to;
      shift.value = settle(shift.value, goal, goal === escape.to ? 85 : 130, 0.15);
      if (now < this.impactAt || (now < this.looseAt && this.looseAt < Infinity)) busy = true;
      if (goal === escape.to && shift.value === goal) this.escape = null;
      shift.from = shift.to;
      shift.time = 0;
    }
    const t = shift.time ? THREE.MathUtils.clamp((now - shift.start) / shift.time, 0, 1) : 1;
    const eased = shift.move === 'return' ? t * t * (2.2 - 1.2 * t) : 1 - (1 - t) ** 3;
    if (!escape) shift.value = shift.from + (shift.to - shift.from) * eased;
    if (t < 1) busy = true;
    this.carriage.position.x = shift.value / size.scale;
    this.on.onCarriage(shift.value);

    // Roller, lever, guide
    // The sheet can't slip on the rubber, so the roller turns exactly as far as it is fed.
    this.roller.rotation.x = -((this.rise / size.scale / ROLLER) % (Math.PI * 2));
    const pulled = now - this.pull.start;
    const stop = LEVER_SECONDS + this.pull.slide;
    const swing = pulled < stop
      ? Math.min(1, pulled / LEVER_SECONDS) ** 0.7
      : Math.max(0, 1 - (pulled - stop) / 0.16) ** 2;
    if (pulled < stop + 0.16) busy = true;
    this.shifted.value = settle(this.shifted.value, this.shifted.to, 38, 0.005);
    this.bars.position.copy(UP).multiplyScalar(-0.24 * this.shifted.value);
    this.lever.rotation.y = 0.35 + swing * 0.75;
    point.value = settle(point.value, point.to, 30, 0.3);
    this.guide.position.x = point.value / size.scale / this.machine.scale.x;

    // Keys
    for (const key of this.keys.values()) {
      if (key.down && now >= key.until && key.depth > 0.9) key.down = false;
      const target = key.down ? 1 : 0;
      if (key.depth === target && !(key.down && key.until < Infinity)) continue;
      key.depth = settle(key.depth, target, key.down ? key.speed : 24, 0.004);
      if (key.down && key.until < Infinity) busy = true;
      key.group.position.y = key.rest - key.depth * KEY_TRAVEL;
    }

    // Typebars: thrown at the roller, they rebound and hang near it until the key is let go
    let near = 0;
    this.swings = this.swings.filter((s) => {
      const since = now - s.start - s.impact;
      const falling = now - Math.max(s.freed, s.start + s.impact);
      let reach: number;
      if (since < 0) reach = (1 + since / s.impact) ** 2.2;
      else reach = 0.84 + 0.16 * Math.exp(-since * 70);
      if (falling > 0) reach *= Math.max(0, 1 - (falling / 0.1) ** 1.5);
      this.poseBar(s.bar, reach);
      near = Math.max(near, reach);
      if (since < 0.09 || falling > 0) busy = true;
      return falling < 0.1;
    });
    this.lift = settle(this.lift, near > 0.25 ? 1 : 0, 45, 0.01);
    this.vibrator.position.copy(UP).multiplyScalar(this.lift * 0.62);
    const spun = settle(this.spools[0].rotation.y, this.spin, 14, 0.002);
    // One spool winds the ribbon the other gives up; the fuller one turns more slowly.
    this.spools[0].rotation.y = spun;
    this.spools[1].rotation.y = spun * 0.72;

    // Sheet
    const visible = Math.min(this.rise, this.strikeY + 60) / size.scale;
    this.sheet.visible = visible > 0.01;
    this.sheet.scale.y = Math.max(0.01, visible);
    this.sheet.position.copy(UP).multiplyScalar(visible / 2);
    const grain = this.sheet.material.map!;
    grain.repeat.set(PAPER_WIDTH / 9, visible / 9);
    grain.offset.y = -(this.rise / size.scale / 9) % 1;
    if (this.rise > this.strikeY + 60) grain.offset.y += (this.rise / size.scale - visible) / 9;

    // Camera: square to the sheet, slid so the strike point lands on its place on screen
    this.strikeY = settle(this.strikeY, size.strikeY, 9, 0.4);
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const distance = size.height / (2 * size.scale * half);
    const centre = UP.clone().multiplyScalar((this.strikeY - size.height / 2) / size.scale);
    this.camera.aspect = size.width / size.height;
    this.camera.position.copy(centre).addScaledVector(OUT, distance);
    this.camera.lookAt(centre);
    this.camera.updateProjectionMatrix();

    this.renderer.render(this.scene, this.camera);
    if (!busy) {
      this.running = false;
      this.renderer.setAnimationLoop(null);
    }
  };

  private poseBar(index: number, reach: number) {
    const pose = this.barPose[index];
    const turn = pose.rest.clone().slerp(pose.hit, reach);
    const at = pose.at.clone();
    at.x += this.guide.position.x * reach;
    this.bars.setMatrixAt(index, new THREE.Matrix4().compose(at, turn, new THREE.Vector3(1, 1, 1)));
    this.bars.instanceMatrix.needsUpdate = true;
  }

  // ---- Building ------------------------------------------------------------------------

  private solid(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private chrome = new THREE.MeshStandardMaterial({ color: '#c3c7c8', metalness: 1, roughness: 0.24 });
  private steel = new THREE.MeshStandardMaterial({ color: '#858b8e', metalness: 1, roughness: 0.42 });
  private rubber = new THREE.MeshStandardMaterial({ color: '#17181a', roughness: 0.72 });
  private dark = new THREE.MeshStandardMaterial({ color: '#0c0d0e', roughness: 0.9 });

  private buildRoom() {
    const wood = canvasTexture(1024, 1024, (g, w, h) => {
      g.fillStyle = '#5f4331';
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 900; i++) {
        const y = Math.random() * h;
        const dark = Math.random() < 0.6;
        g.strokeStyle = dark ? `rgba(34,20,12,${Math.random() * 0.22})` : `rgba(170,128,92,${Math.random() * 0.12})`;
        g.lineWidth = 0.5 + Math.random() * 2.2;
        const bend = Math.random() * 14 - 7;
        g.beginPath();
        g.moveTo(0, y);
        g.bezierCurveTo(w * 0.3, y + bend, w * 0.7, y - bend, w, y);
        g.stroke();
      }
    });
    wood.repeat.set(2.4, 3.4);
    const desk = new THREE.Mesh(
      new THREE.PlaneGeometry(260, 260),
      new THREE.MeshPhysicalMaterial({ map: wood, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5 }),
    );
    desk.rotation.x = -Math.PI / 2;
    desk.position.set(0, -6.4, -40);
    desk.receiveShadow = true;
    this.scene.add(desk);

    // Sunlight comes through a window we never see, only its bars on the desk.
    this.sun.position.set(-34, 46, 6);
    this.sun.target.position.set(0, -3, 0);
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera = new THREE.OrthographicCamera(-34, 34, 34, -34, 1, 130);
    this.sun.shadow.radius = 3;
    this.sun.shadow.normalBias = 0.14;
    const casement = new THREE.Group();
    casement.position.copy(this.sun.position).multiplyScalar(0.55);
    casement.lookAt(this.sun.position);
    const timber = new THREE.MeshBasicMaterial();
    for (const [x, y, w, h] of [[-15, 0, 2.2, 80], [15.5, 0, 2.2, 80], [0, 13.5, 80, 2.2], [0, -17, 80, 2.2]]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.5), timber);
      bar.position.set(x, y, 0);
      bar.castShadow = true;
      casement.add(bar);
    }
    this.casement = casement;
    this.scene.add(casement);
    this.lamp.position.set(25, 36, 24);
    this.lamp.target.position.set(0, -1, -1);
    this.lamp.shadow.mapSize.set(2048, 2048);
    this.lamp.shadow.camera.near = 10;
    this.lamp.shadow.camera.far = 110;
    this.lamp.shadow.radius = 4;
    this.lamp.shadow.normalBias = 0.16;
    this.scene.add(this.sun, this.sun.target, this.lamp, this.lamp.target, this.sky);

    this.buildTea();
  }

  /**
   * Çay in an ince belli glass. The tea is a real absorbing volume: light is tinted by how
   * far it travels, amber where it is thin and mahogany through the middle. The glass itself
   * is almost invisible, so only what it reflects is drawn.
   */
  private buildTea() {
    const tea = new THREE.Group();
    tea.position.set(-15, -6.4, -10.5);
    tea.rotation.y = -0.5;
    tea.scale.setScalar(1.12);
    const env = this.environment.texture;
    const lathe = (points: readonly (readonly [number, number])[], smooth = 0) => {
      const line = points.map(([r, y]) => new THREE.Vector2(r, y));
      return new THREE.LatheGeometry(smooth ? new THREE.SplineCurve(line).getPoints(smooth) : line, 72);
    };

    // Outside of the glass, foot to rim: round belly, pinched waist, open lip
    const outside = [[1.12, 0], [1.3, 0.12], [1.52, 0.7], [1.6, 1.4], [1.45, 2.2], [1.22, 3], [1.2, 3.5], [1.4, 4.3], [1.72, 5.2]] as const;
    const wall = new THREE.SplineCurve(outside.map(([r, y]) => new THREE.Vector2(r, y)));
    const reflection = (strength: number, side: THREE.Side) =>
      new THREE.MeshPhysicalMaterial({
        color: '#000000', roughness: 0.02, ior: 1.5, envMap: env, envMapIntensity: strength,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side,
      });
    const lift = 0.36;
    const shell = new THREE.Mesh(new THREE.LatheGeometry(wall.getPoints(60), 72), reflection(0.95, THREE.FrontSide));
    const back = new THREE.Mesh(shell.geometry, reflection(0.7, THREE.BackSide));
    const lip = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.035, 12, 72).rotateX(Math.PI / 2).translate(0, 5.2, 0), reflection(1.8, THREE.FrontSide));
    shell.renderOrder = 3;
    lip.renderOrder = 4;
    back.renderOrder = 1;

    // Tea: a thick glass foot below it, a finger of empty glass above
    const level = 4.35;
    const inner = wall.getPoints(80).filter((p) => p.y > 0.55 && p.y < level).map((p) => new THREE.Vector2(p.x - 0.1, p.y));
    const bottom = inner[0];
    const surface = inner[inner.length - 1];
    const liquid = new THREE.Mesh(
      new THREE.LatheGeometry([new THREE.Vector2(0, bottom.y - 0.1), new THREE.Vector2(bottom.x * 0.8, bottom.y - 0.06), ...inner, new THREE.Vector2(surface.x - 0.06, level - 0.05), new THREE.Vector2(0, level - 0.05)], 72),
      new THREE.MeshPhysicalMaterial({
        color: '#ffffff', roughness: 0.03, ior: 1.33, envMap: env, envMapIntensity: 0.12,
        transmission: 1, thickness: 1.7, attenuationColor: '#d4781c', attenuationDistance: 1.1,
        emissive: '#7a3204', emissiveIntensity: 0.32,
      }),
    );
    liquid.castShadow = true;
    const foot = new THREE.Mesh(
      lathe([[0, 0], [1.1, 0], [1.28, 0.12], [1.42, 0.5], [0, 0.5]]),
      new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.05, ior: 1.5, transmission: 1, thickness: 0.5, attenuationColor: '#e2a067', attenuationDistance: 1.4, envMap: env, envMapIntensity: 1 }),
    );
    this.teaGlow = new THREE.MeshBasicMaterial({
      map: canvasTexture(128, 128, (g) => {
        const fade = g.createRadialGradient(64, 64, 6, 64, 64, 62);
        fade.addColorStop(0, 'rgba(214,112,32,.85)');
        fade.addColorStop(0.55, 'rgba(196,88,18,.3)');
        fade.addColorStop(1, 'rgba(180,80,10,0)');
        g.fillStyle = fade;
        g.fillRect(0, 0, 128, 128);
      }),
      transparent: true, depthWrite: false,
    });
    // Light that has been through the tea, pooled on the china
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.8).rotateX(-Math.PI / 2), this.teaGlow);
    pool.position.set(0.5, 0.365, 0.35);
    const glass = new THREE.Group();
    glass.position.y = lift;
    glass.add(back, liquid, foot, shell, lip);

    // Saucer: white china with the usual thin red and gold lines
    const china = canvasTexture(8, 512, (g, w, h) => {
      g.fillStyle = '#f4f1ea';
      g.fillRect(0, 0, w, h);
      g.fillStyle = '#a3261c';
      g.fillRect(0, h * 0.13, w, h * 0.035);
      g.fillStyle = '#b98d3c';
      g.fillRect(0, h * 0.185, w, h * 0.012);
    });
    const dish = lathe([[0, 0.34], [1.5, 0.34], [1.62, 0.42], [1.8, 0.42], [2.6, 0.56], [3.25, 0.86], [3.34, 0.88], [3.36, 0.82], [2.7, 0.44], [1.9, 0.2], [1.8, 0], [0, 0]]);
    // Paint by distance from the middle rather than along the outline.
    const at = dish.attributes.position;
    const uv = dish.attributes.uv;
    for (let i = 0; i < at.count; i++) uv.setXY(i, 0.5, 0.02 + (Math.hypot(at.getX(i), at.getZ(i)) / 3.4) * 0.96);
    this.solid(dish, new THREE.MeshPhysicalMaterial({ map: china, roughness: 0.22, clearcoat: 0.6, clearcoatRoughness: 0.1, side: THREE.DoubleSide, shadowSide: THREE.BackSide }), tea);

    const sugar = new THREE.MeshStandardMaterial({ color: '#f7f5ef', roughness: 0.95 });
    for (const [x, z, turn] of [[-2.1, 0.9, 0.5], [-1.95, -0.35, -0.25]]) {
      const cube = this.solid(new RoundedBoxGeometry(0.8, 0.52, 0.62, 3, 0.05), sugar, tea);
      cube.position.set(x, 0.79, z);
      cube.rotation.set(0, turn, 0.16);
    }

    const spoon = new THREE.Group();
    const stem = this.solid(new THREE.CapsuleGeometry(0.075, 3.4, 6, 12).rotateZ(Math.PI / 2), this.chrome, spoon);
    stem.scale.z = 1.5;
    const bowl = this.solid(new THREE.SphereGeometry(0.5, 28, 14, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), this.chrome.clone(), spoon);
    (bowl.material as THREE.Material).side = THREE.DoubleSide;
    bowl.scale.set(1.35, 0.4, 0.85);
    bowl.position.set(-2.25, 0.04, 0);
    spoon.position.set(1.0, 0.92, 2.2);
    spoon.rotation.set(0, 0.22, 0.03);
    tea.add(pool, glass, spoon);
    this.scene.add(tea);
  }

  private buildCarriage() {
    const axle = OUT.clone().multiplyScalar(-ROLLER);
    this.roller.position.copy(axle);
    this.carriage.add(this.roller);
    const along = (g: THREE.BufferGeometry) => g.rotateZ(Math.PI / 2);
    this.solid(along(new THREE.CylinderGeometry(ROLLER - 0.02, ROLLER - 0.02, 23.6, 64)), this.rubber, this.roller);
    for (const side of [-1, 1]) {
      const collar = this.solid(along(new THREE.CylinderGeometry(0.95, 0.95, 0.5, 40)), this.chrome, this.roller);
      collar.position.x = side * 12;
      // Ribbed so you can see it turn.
      const ribs = [new THREE.CylinderGeometry(0.98, 0.98, 1.5, 40)];
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2;
        ribs.push(new THREE.CylinderGeometry(0.09, 0.09, 1.5, 6).translate(Math.cos(a), 0, Math.sin(a)));
      }
      const knob = this.solid(along(BufferGeometryUtils.mergeGeometries(ribs)), this.dark, this.roller);
      knob.position.x = side * 13.1;
      ribs.forEach((r) => r.dispose());
    }

    // The frame that rides behind the roller, and the plate the sheet leans on
    const frame = this.solid(new RoundedBoxGeometry(24.2, 1.1, 2, 4, 0.3), this.bodyPaint, this.carriage);
    frame.position.copy(axle).add(new THREE.Vector3(0, -0.9, -1.7));
    const plate = this.solid(new RoundedBoxGeometry(22.4, 3.4, 0.16, 3, 0.07), this.bodyPaint, this.carriage);
    plate.rotation.x = -TILT;
    plate.position.copy(UP).multiplyScalar(1.6).addScaledVector(OUT, -0.42);
    for (const side of [-1, 1]) {
      const cheek = this.solid(new RoundedBoxGeometry(0.4, 2.3, 2.9, 4, 0.18), this.bodyPaint, this.carriage);
      cheek.position.copy(axle).add(new THREE.Vector3(side * 11.75, -0.55, -0.7));
    }

    // Return lever
    const bend = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0), new THREE.Vector3(-0.7, 0.35, 0.5), new THREE.Vector3(-1.5, 0.7, 2), new THREE.Vector3(-1.7, 0.85, 3.9),
    ]);
    this.solid(new THREE.TubeGeometry(bend, 40, 0.17, 12), this.chrome, this.lever);
    const tip = this.solid(new THREE.SphereGeometry(0.3, 24, 16), this.chrome, this.lever);
    tip.scale.set(1, 0.7, 1.8);
    tip.position.set(-1.7, 0.85, 4);
    // An unseen, larger handle, so it can be caught without aiming.
    const grip = new THREE.Mesh(new THREE.SphereGeometry(1.1, 12, 8), new THREE.MeshBasicMaterial({ visible: false }));
    grip.position.copy(tip.position);
    this.lever.add(grip);
    this.lever.position.set(-12.1, 0.85, -1.2);
    this.lever.name = 'lever';
    this.carriage.add(this.lever);
    this.hot.push(this.lever);

    // The sheet: flat above the strike point, then around the roller
    const grain = canvasTexture(512, 512, (g, w, h) => {
      const image = g.createImageData(w, h);
      for (let i = 0; i < image.data.length; i += 4) {
        const v = 246 + (Math.random() - 0.5) * 11;
        image.data.set([v, v - 1, v - 9, 255], i);
      }
      g.putImageData(image, 0, 0);
      for (let i = 0; i < 260; i++) {
        g.strokeStyle = `rgba(150,125,85,${Math.random() * 0.13})`;
        g.beginPath();
        const x = Math.random() * w, y = Math.random() * h, a = Math.random() * 7;
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9);
        g.stroke();
      }
    });
    const paper = new THREE.MeshStandardMaterial({ map: grain, roughness: 0.95, side: THREE.DoubleSide });
    this.sheet = new THREE.Mesh(new THREE.PlaneGeometry(PAPER_WIDTH, 1), paper);
    this.sheet.rotation.x = -TILT;
    this.sheet.castShadow = this.sheet.receiveShadow = true;
    const strip = new THREE.PlaneGeometry(PAPER_WIDTH, 1, 1, 24);
    const p = strip.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      const a = (0.5 - p.getY(i)) * 2.1;
      v.copy(axle).addScaledVector(OUT, Math.cos(a) * ROLLER).addScaledVector(UP, -Math.sin(a) * ROLLER);
      p.setXYZ(i, p.getX(i), v.y, v.z);
    }
    strip.computeVertexNormals();
    const plain = new THREE.MeshStandardMaterial({ color: '#f5f3e9', roughness: 0.95, side: THREE.DoubleSide });
    this.curl = new THREE.Mesh(strip, plain);
    this.curl.receiveShadow = true;
    this.carriage.add(this.sheet, this.curl);
  }

  private buildMachine() {
    const { machine } = this;
    this.bodyPaint.bumpMap = canvasTexture(256, 256, (g, w, h) => {
      g.fillStyle = '#808080';
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 5200; i++) {
        const v = 100 + Math.random() * 60;
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(Math.random() * w, Math.random() * h, 1.6, 1.6);
      }
    }, false);
    this.bodyPaint.bumpMap.repeat.set(0.35, 0.35);

    // Hood: one pressed plate with an opening for the typebars
    const plate = hoodShape(23.6, 4.2, 1.4, 4.3, 2.75);
    const hood = new THREE.ExtrudeGeometry(plate, { depth: 0.9, bevelEnabled: true, bevelSize: 0.28, bevelThickness: 0.28, bevelSegments: 6, curveSegments: 48 });
    hood.rotateX(-Math.PI / 2);
    const top = this.solid(hood, this.bodyPaint, machine);
    top.position.set(0, -2.1, 2.2);
    top.rotation.x = 0.16;

    // Lower case, open where the keys go down
    const base = this.solid(new RoundedBoxGeometry(24, 3.1, 12.6, 8, 1.1), this.bodyPaint, machine);
    base.position.set(0, -5.35, 6.0);
    base.rotation.x = 0.3;
    const well = this.solid(new RoundedBoxGeometry(21.6, 0.5, 6.1, 4, 0.2), this.dark, machine);
    well.position.set(0, -4.12, 7.25);
    well.rotation.x = 0.3;
    const pit = this.solid(new THREE.CylinderGeometry(4.6, 4.6, 0.3, 48), this.dark, machine);
    pit.position.set(0, -2.95, 1.2);

    // Ribbon spools under their covers
    const disc = new THREE.LatheGeometry(
      [[1.5, 0], [1.5, 0.2], [1.42, 0.32], [1.25, 0.2], [0.3, 0.2], [0.25, 0.5], [0, 0.5]].map(([r, y]) => new THREE.Vector2(r, y)),
      48,
    );
    const spoke = new THREE.BoxGeometry(0.17, 0.06, 0.7);
    for (const side of [-1, 1]) {
      const spool = new THREE.Group();
      spool.position.set(side * 7.9, -0.88, 2.0);
      spool.rotation.set(0.16, 0, 0);
      const turning = new THREE.Group();
      this.solid(disc, this.steel, turning);
      for (let i = 0; i < 5; i++) {
        const s = this.solid(spoke, this.dark, turning);
        s.position.set(Math.sin(i * 1.2566) * 0.75, 0.2, Math.cos(i * 1.2566) * 0.75);
        s.rotation.y = i * 1.2566;
      }
      spool.add(turning);
      this.spools.push(turning);
      machine.add(spool);
    }

    this.buildTypebars();

    // Type guide and ribbon, just under the line being written
    const fork = new THREE.Shape();
    fork.moveTo(-1.05, 0);
    fork.lineTo(-0.42, 0);
    fork.lineTo(0, -0.5);
    fork.lineTo(0.42, 0);
    fork.lineTo(1.05, 0);
    fork.lineTo(0.7, -1.15);
    fork.lineTo(-0.7, -1.15);
    fork.closePath();
    const notch = this.solid(new THREE.ExtrudeGeometry(fork, { depth: 0.08, bevelEnabled: false }), this.steel, this.guide);
    notch.rotation.x = -TILT;
    notch.position.copy(UP).multiplyScalar(-0.5).addScaledVector(OUT, 0.32);
    const cloth = new THREE.MeshStandardMaterial({ color: '#111113', roughness: 0.95 });
    const red = new THREE.MeshStandardMaterial({ color: '#8f1d16', roughness: 0.95 });
    for (const [material, drop] of [[cloth, -0.78], [red, -1.03]] as const) {
      const band = this.solid(new THREE.BoxGeometry(2.7, 0.25, 0.03), material, this.vibrator);
      band.rotation.x = -TILT;
      band.position.copy(UP).multiplyScalar(drop).addScaledVector(OUT, 0.16);
    }
    this.guide.add(this.vibrator);
    machine.add(this.guide);

    this.badge.width = 512;
    this.badge.height = 200;
    this.badgeMap.colorSpace = THREE.SRGBColorSpace;
    const name = new THREE.Mesh(
      new THREE.PlaneGeometry(3.3, 1.29),
      new THREE.MeshStandardMaterial({ map: this.badgeMap, transparent: true, metalness: 0.7, roughness: 0.3 }),
    );
    name.rotation.x = -Math.PI / 2 + 0.16;
    name.position.set(8.9, -1.17, 3.7);
    name.scale.setScalar(0.75);
    name.receiveShadow = true;
    machine.add(name);
  }

  private buildTypebars() {
    // Pivots sit on an arc whose axis passes through the strike point, so every bar,
    // whatever its angle, lands on the same spot. That is how the real ones do it.
    const axis = new THREE.Vector3(0, 0.9, -0.44).normalize();
    const front = new THREE.Vector3(0, 0.44, 0.9).normalize();
    const side = new THREE.Vector3(1, 0, 0);
    const radius = 1.55;
    const hub = axis.clone().multiplyScalar(-2.1);
    const letters = [...KEY_ROWS.flat()];
    const length = Math.hypot(radius, 2.1);

    const shaft = new THREE.BoxGeometry(0.075, length, 0.13).translate(0, length / 2, 0);
    const slug = new THREE.BoxGeometry(0.2, 0.44, 0.3).translate(0, length - 0.2, 0.05);
    const geometry = BufferGeometryUtils.mergeGeometries([shaft, slug]);
    shaft.dispose();
    slug.dispose();
    this.bars = new THREE.InstancedMesh(geometry, this.steel, letters.length);
    this.bars.castShadow = this.bars.receiveShadow = true;
    this.bars.frustumCulled = false;

    const strikeAt = OUT.clone().multiplyScalar(0.14);
    letters.forEach((_, i) => {
      const a = THREE.MathUtils.lerp(-1.32, 1.32, i / (letters.length - 1));
      const spoke = side.clone().multiplyScalar(Math.sin(a)).addScaledVector(front, Math.cos(a));
      const at = hub.clone().addScaledVector(spoke, radius);
      const aim = (direction: THREE.Vector3) => {
        const y = direction.clone().normalize();
        const x = new THREE.Vector3().crossVectors(axis, spoke).normalize();
        return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, x.clone().cross(y)));
      };
      this.barPose.push({ at, rest: aim(spoke.clone().addScaledVector(axis, -0.12)), hit: aim(strikeAt.clone().sub(at)) });
      this.poseBar(i, 0);
    });
    this.machine.add(this.bars);
  }

  private buildKeys() {
    const pitch = 1.56;
    const offsets = [-0.55, 0.15, 0.55, 0.3];
    const cap = new THREE.CylinderGeometry(0.6, 0.6, 0.16, 40);
    const ring = new THREE.TorusGeometry(0.62, 0.055, 12, 48).rotateX(Math.PI / 2).translate(0, 0.07, 0);
    const stem = new THREE.BoxGeometry(0.12, 1.5, 0.22).translate(0, -0.8, 0);
    const metal = BufferGeometryUtils.mergeGeometries([ring.toNonIndexed(), stem.toNonIndexed()]);
    const ink = new THREE.MeshStandardMaterial({ map: this.legendMap, transparent: true, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 });
    this.legends.width = this.legends.height = 1024;
    this.legendMap.colorSpace = THREE.SRGBColorSpace;
    this.legendMap.anisotropy = this.renderer.capabilities.getMaxAnisotropy();

    // Bars fan out by position on the keyboard, so neighbours in the basket belong to one finger.
    const all = KEY_ROWS.flatMap((row, r) => row.map((char, c) => ({ char, x: (c - (row.length - 1) / 2) * pitch + offsets[r] })));
    const fan = [...all].sort((a, b) => a.x - b.x).map((k) => k.char);

    let index = 0;
    KEY_ROWS.forEach((row, r) => {
      row.forEach((char, c) => {
        const group = new THREE.Group();
        const rest = -2.3 - r * 0.42;
        group.position.set((c - (row.length - 1) / 2) * pitch + offsets[r], rest, 5.35 + r * 1.22);
        group.rotation.x = 0.3;
        this.solid(cap, this.keyPaint, group);
        this.solid(metal, this.chrome, group);
        const face = new THREE.PlaneGeometry(1.02, 1.02).rotateX(-Math.PI / 2).translate(0, 0.085, 0);
        const uv = face.attributes.uv;
        const col = index % 8;
        const line = Math.floor(index / 8);
        for (let i = 0; i < uv.count; i++) uv.setXY(i, (col + uv.getX(i)) / 8, 1 - (line + 1 - uv.getY(i)) / 8);
        const legend = new THREE.Mesh(face, ink);
        legend.receiveShadow = true;
        group.add(legend);
        this.addKey(char, group, rest, fan.indexOf(char));
        index++;
      });
    });

    ([['shiftL', -9.1], ['shiftR', 9.45]] as const).forEach(([name, x]) => {
      const group = new THREE.Group();
      const rest = -2.3 - 3 * 0.42;
      group.position.set(x, rest, 5.35 + 3 * 1.22);
      group.rotation.x = 0.3;
      this.solid(cap, this.keyPaint, group);
      this.solid(metal, this.chrome, group);
      const face = new THREE.PlaneGeometry(1.02, 1.02).rotateX(-Math.PI / 2).translate(0, 0.085, 0);
      const uv = face.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (7 + uv.getX(i)) / 8, 1 - (6 - uv.getY(i)) / 8);
      group.add(new THREE.Mesh(face, ink));
      this.addKey(name, group, rest, 0);
    });

    const bar = new THREE.Group();
    const rest = -4.1;
    bar.position.set(0, rest, 10.2);
    bar.rotation.x = 0.3;
    this.solid(new RoundedBoxGeometry(11.4, 0.34, 0.86, 5, 0.16), this.keyPaint, bar);
    this.addKey(SPACE, bar, rest, 0);
  }

  private addKey(char: string, group: THREE.Group, rest: number, bar: number) {
    group.name = char;
    this.machine.add(group);
    this.hot.push(group);
    this.keys.set(char, { group, rest, bar, depth: 0, speed: 60, down: false, until: 0 });
  }

  private async drawLettering() {
    const css = getComputedStyle(document.documentElement);
    const legendFont = css.getPropertyValue('--font-legend') || 'sans-serif';
    const badgeFont = css.getPropertyValue('--font-badge') || 'cursive';
    await Promise.all([document.fonts.load(`500 60px ${legendFont}`, 'AĞŞİ'), document.fonts.load(`120px ${badgeFont}`, 'Daktilo')]).catch(() => {});
    if (this.listeners.signal.aborted) return;

    const cell = 128;
    const g = this.legends.getContext('2d')!;
    g.clearRect(0, 0, 1024, 1024);
    g.fillStyle = PAINT[this.look.machine].legend;
    g.font = `500 66px ${legendFont}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    KEY_ROWS.flat().forEach((char, i) => {
      g.fillText(char.toLocaleUpperCase('tr'), ((i % 8) + 0.5) * cell, (Math.floor(i / 8) + 0.53) * cell);
    });
    // The last cell: an arrow for the two shift keys
    g.save();
    g.translate(7.5 * cell, 5.5 * cell);
    g.beginPath();
    for (const [x, y] of [[0, -30], [28, 0], [12, 0], [12, 26], [-12, 26], [-12, 0], [-28, 0]]) g.lineTo(x, y);
    g.closePath();
    g.lineWidth = 6;
    g.lineJoin = 'round';
    g.strokeStyle = g.fillStyle;
    g.stroke();
    g.restore();
    this.legendMap.needsUpdate = true;

    const b = this.badge.getContext('2d')!;
    b.clearRect(0, 0, 512, 200);
    b.fillStyle = '#f2f3ef';
    b.font = `150px ${badgeFont}`;
    b.textAlign = 'center';
    b.textBaseline = 'middle';
    b.fillText('Daktilo', 256, 105);
    this.badgeMap.needsUpdate = true;
    this.wake();
  }

  // ---- Touching it ---------------------------------------------------------------------

  private pick(e: PointerEvent): string | null {
    const box = this.canvas.getBoundingClientRect();
    const at = new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
    this.ray.setFromCamera(at, this.camera);
    let hit: THREE.Object3D | null = this.ray.intersectObjects(this.hot, true)[0]?.object ?? null;
    while (hit && !this.hot.includes(hit)) hit = hit.parent;
    return hit?.name ?? null;
  }

  private listen() {
    const { signal } = this.listeners;
    this.canvas.addEventListener('pointerdown', (e) => {
      // Keep the caret where it is.
      e.preventDefault();
      const hit = this.pick(e);
      if (hit === 'lever') this.on.onLever();
      else if (hit !== null) {
        this.pressed = hit;
        this.on.onKey(hit);
      }
    }, { signal });
    this.canvas.addEventListener('mousedown', (e) => e.preventDefault(), { signal });
    this.canvas.addEventListener('pointermove', (e) => {
      this.canvas.style.cursor = this.pick(e) === null ? '' : 'pointer';
    }, { signal });
    const up = () => {
      if (this.pressed !== null) this.on.onKeyUp(this.pressed);
      this.pressed = null;
    };
    window.addEventListener('pointerup', up, { signal });
    window.addEventListener('pointercancel', up, { signal });
    this.canvas.addEventListener('webglcontextrestored', () => this.wake(), { signal });
  }
}

function canvasTexture(width: number, height: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, colour = true) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d')!, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  if (colour) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** A rounded plate with a half-moon bitten out of its far edge, where the typebars come up. */
function hoodShape(width: number, height: number, r: number, mouthWidth: number, mouthDepth: number) {
  const x = width / 2;
  const y = height / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-x + r, -y);
  shape.lineTo(x - r, -y);
  shape.quadraticCurveTo(x, -y, x, -y + r);
  shape.lineTo(x, y - r);
  shape.quadraticCurveTo(x, y, x - r, y);
  shape.lineTo(mouthWidth, y);
  shape.absellipse(0, y, mouthWidth, mouthDepth, 0, Math.PI, true);
  shape.lineTo(-x + r, y);
  shape.quadraticCurveTo(-x, y, -x, y - r);
  shape.lineTo(-x, -y + r);
  shape.quadraticCurveTo(-x, -y, -x + r, -y);
  return shape;
}
