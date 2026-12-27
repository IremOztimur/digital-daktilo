import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { ARM, BONES, buildHand, GRASP } from './hand';
import { KEY_ROWS, keyFor } from './keys';
import { drawPaper, PAPERS, type PaperId } from './papers';
import type { Desk } from './settings';
import { impactSeconds, LEVER_SECONDS, returnSeconds, type MachineId } from './sound';
import { afterSip, FULL, isEmpty, leanFor, RIM, Tea, WALL, wallAt } from './tea';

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
const DESK = -6.4;
const TEA_SIZE = 1.12;
const SAUCER = 3.36 * TEA_SIZE;

/** One sip, in seconds: when each part of the movement ends. */
const SIP = { reach: 0.65, grip: 0.8, lift: 1.65, tip: 2.1, drain: 3.0, level: 3.4, down: 4.25, open: 4.45, gone: 5.1 };
const POUR_SECONDS = 1.7;

/** Setting up the desk, in seconds: when each part of it starts and ends. */
const OPENING = {
  light: [0.1, 2.8], machine: [1.1, 4], tea: [3.8, 5.7], sheet: [5.3, 7.9], pour: 5.8, carriage: [8.2, 9], end: 9.1,
} as const;
const FEEDS = 6;
export type Cue = 'thud' | 'clink' | 'pour' | 'ratchet' | 'return';
const CUES: [at: number, cue: Cue][] = [
  [3.85, 'thud'], [5.45, 'clink'], [OPENING.pour, 'pour'], [OPENING.carriage[0], 'return'],
  ...Array.from({ length: FEEDS }, (_, i): [number, Cue] => [OPENING.sheet[0] + ((OPENING.sheet[1] - OPENING.sheet[0]) * i) / FEEDS, 'ratchet']),
];
/** Changing the sheet, in seconds: the old one wound out and taken away, the new one wound in. */
const CHANGE = { out: 0.9, kept: [0.85, 2.4], crumple: [0.85, 1.75], thrown: [1.75, 2.65], sheet: [2.1, 3.7], end: 3.8 } as const;
const CHANGE_CLICKS = [0, 0.45, ...Array.from({ length: 5 }, (_, i) => CHANGE.sheet[0] + ((CHANGE.sheet[1] - CHANGE.sheet[0]) * i) / 5)];
/** Paper below the line being written, still around the roller. */
const TAIL = 2.6;
export type Fate = 'kept' | 'thrown';

/** Everything in its place. */
const SET = { light: 1, machine: 1, tea: 1, sheet: 1, carriage: 1, near: 1 };

/** Places for the tea, as shares of the window, in order of preference. */
const TEA_SPOTS = [[0.135, 0.36], [0.865, 0.36], [0.13, 0.86], [0.87, 0.86]];

/** A colour set dresses the whole machine: case, keys and letters, bright metal, and the ribbon's second colour. */
const PAINT: Record<MachineId, { body: string; key: string; legend: string; metal: string; ribbon: string }> = {
  pistachio: { body: '#7f9f8b', key: '#1d3029', legend: '#eef0dc', metal: '#c3c7c8', ribbon: '#8f1d16' },
  brick: { body: '#96291c', key: '#1d1917', legend: '#f3e9da', metal: '#a9a5a0', ribbon: '#d8c9a8' },
  midnight: { body: '#24324f', key: '#e2dcc8', legend: '#28324a', metal: '#cda45a', ribbon: '#2f5a9a' },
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
  /** The roller was turned by hand: lines forward, or back when negative. */
  onKnob(lines: number): void;
  /** Carriage offset in CSS pixels, called in the same frame it is drawn. */
  onCarriage(px: number): void;
  /** How much larger than laid out the text should look while the camera moves, in the same frame it is drawn. */
  onZoom(k: number): void;
  /** The camera has come closer. The text can be laid out at this size now. */
  onCloser(): void;
  /** How far the machine is from its usual place, in CSS pixels, in the same frame it is drawn. */
  onPlace(x: number, y: number): void;
  /** Something was put down somewhere new. */
  onDesk(desk: Desk): void;
  /** Seconds from now until the sip, the swallow, and the glass back on its saucer. */
  onSip(sip: number, swallow: number, down: number): void;
  onPour(seconds: number): void;
  /** Something was put down, turned or poured while the desk is being set up. */
  onCue(cue: Cue): void;
  /** The text has to follow a new sheet in: pixels it is still short of its place, 'out' while there is none, null when it is in. */
  onFeed(short: number | 'out' | null): void;
  /** The desk is ready to write at. */
  onReady(): void;
}

interface Drag {
  what: 'machine' | 'tea' | 'knob';
  x: number;
  y: number;
  from: { x: number; y: number };
  moved: boolean;
}

const SPACE = ' ';
const damp = THREE.MathUtils.damp;

export class Stage {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(26, 1, 1, 400);
  private timer = new THREE.Timer();
  /** The desk and everything on it but the machine. The machine stays at the origin, so the desk slides under it. */
  private room = new THREE.Group();
  private machine = new THREE.Group();
  private carriage = new THREE.Group();
  private roller = new THREE.Group();
  private lever = new THREE.Group();
  private guide = new THREE.Group();
  private vibrator = new THREE.Group();
  private spools: THREE.Object3D[] = [];
  private sheet!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private curl!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  /** The sheet on its way out. */
  private leaving!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private change: { t: number; rate: number; fate: Fate; height: number; carriage: number | null } | null = null;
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
  private glow = 1;
  private tea = new THREE.Group();
  private teaAt = new THREE.Vector2();
  private teaSpeed = new THREE.Vector2();
  /** Where it stood before the camera came so close that it had to move into view. */
  private teaHome: THREE.Vector2 | null = null;
  private opening: { t: number; rate: number } | null = null;
  private levels = { sun: 0, lamp: 0, sky: 0, room: 0, back: new THREE.Color() };
  private cup = new THREE.Group();
  private liquid = new Tea();
  private brew!: THREE.Mesh;
  private stream!: THREE.Mesh;
  private hand: THREE.Group | null = null;
  private level = FULL;
  private sip: { start: number; from: number; to: number; side: number; far: number } | null = null;
  /** When the last pour began, until the glass is full. */
  private refill: number | null = null;
  private teaTo = new THREE.Vector2();
  private teaMoved = false;
  private place = { x: 0, y: 0, share: { x: 0, y: 0 } };
  private drag: Drag | null = null;
  private pen: CanvasRenderingContext2D;
  private environment: THREE.WebGLRenderTarget;
  private ray = new THREE.Raycaster();
  private hot: THREE.Object3D[] = [];
  private pressed: string | null = null;
  private listeners = new AbortController();

  private running = false;
  private now = 0;
  private look: { machine: MachineId; lamp: boolean } = { machine: 'pistachio', lamp: false };
  /** Lines the roller has been turned in the current drag. */
  private turned = 0;
  /** `scale` is pixels per unit as seen now; `near` is how close the camera is, 1 being the usual seat. */
  private size = { width: 1, height: 1, scale: 1, strikeY: 0, near: 1 };
  /** The same as the text is laid out. While the camera moves the two differ by `zoom`. */
  private laid = { scale: 1, near: 1 };
  private zoom = { value: 1, to: 1, speed: 0, pull: 3 };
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
    /** Lies above the text, for whatever passes in front of the page. */
    private near: HTMLCanvasElement,
    private on: Callbacks,
    desk: Desk,
  ) {
    this.pen = near.getContext('2d')!;
    this.place.share = { ...desk.machine };
    if (desk.tea) {
      this.teaTo.set(desk.tea.x, desk.tea.z);
      this.teaMoved = true;
    }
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
    this.machine.name = this.carriage.name = 'machine';
    this.scene.add(this.room, this.machine, this.carriage);
    this.listen();
    void this.drawLettering();
  }

  /** Skinning the hand takes a moment, so it waits until nothing else is going on. */
  prepareHand() {
    const soon = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 1200));
    soon(() => !this.listeners.signal.aborted && (this.readyHand(), void this.rehearse()), { timeout: 2500 });
  }

  /** Set the desk up from nothing: light, machine, tea, paper. */
  async open() {
    if (this.calm.matches) return this.on.onReady();
    this.clearDesk();
    // Whatever takes a moment (the hand, the shaders) is done while the room is still dark.
    this.readyHand();
    await Promise.race([this.rehearse(), new Promise((done) => setTimeout(done, 2500))]);
    if (this.opening && !this.opening.rate) this.opening.rate = 1;
    this.wake();
  }

  /** A dark room and an empty desk, until open() begins. */
  clearDesk() {
    this.sip = null;
    if (this.hand) this.hand.visible = false;
    this.refill = null;
    this.level = 0.5;
    this.opening = { t: 0, rate: 0 };
    this.light(0);
    this.wake();
  }

  /** Somebody can't wait to write. */
  hurry() {
    const doing = this.opening ?? this.change;
    if (!doing || doing.rate > 1) return;
    doing.rate = 16;
    this.wake();
  }

  /**
   * Take the sheet out and wind in another. `paint` copies the writing onto the one that leaves,
   * given its height above the strike point. False when it should simply be swapped.
   */
  changeSheet(fate: Fate, paint: (g: CanvasRenderingContext2D, above: number) => void): boolean {
    if (this.calm.matches || this.opening) return false;
    if (this.change) this.endChange();
    const { size, sheet, leaving } = this;
    const above = sheet.visible ? sheet.scale.y * size.scale : 0;
    const height = above + TAIL * size.scale;
    const ratio = Math.min(window.devicePixelRatio, 2);
    const grain = sheet.material.map!;
    const old = leaving.material.map;
    leaving.material.map = canvasTexture(Math.round(PAPER_WIDTH * size.scale * ratio), Math.round(height * ratio), (g, _w, h) => {
      // The same grain in the same place, so nothing shows when one sheet stands in for the other
      const tile = 9 * size.scale * ratio;
      const image = grain.image as HTMLCanvasElement;
      const fibre = g.createPattern(image, 'repeat')!;
      fibre.setTransform(new DOMMatrix([tile / image.width, 0, 0, tile / image.height, 0, above * ratio - (1 - grain.offset.y) * tile]));
      g.fillStyle = fibre;
      g.fillRect(0, 0, g.canvas.width, h);
      g.scale(ratio, ratio);
      paint(g, above);
    });
    old?.dispose();
    this.change = { t: 0, rate: 1, fate, height: height / size.scale, carriage: null };
    this.flatten();
    this.on.onFeed('out');
    this.wake();
    return true;
  }

  private endChange() {
    const { change } = this;
    if (!change) return;
    this.change = null;
    this.leaving.visible = false;
    this.on.onFeed(null);
    if (change.carriage === null || change.carriage === this.shift.value) return;
    const travel = change.carriage - this.shift.value;
    // Back to the margin by the lever; towards the end of a line it is just pushed along.
    if (travel > 0 && change.rate === 1) {
      const seconds = returnSeconds(Math.min(1, (travel / this.laid.scale / PAPER_WIDTH) * 1.2));
      this.on.onCue('return');
      this.pullLever(seconds);
      this.moveCarriage(change.carriage, 'return', seconds);
    } else this.moveCarriage(change.carriage, 'slide', change.rate > 1 ? 0.1 : 0.28);
  }

  private advanceChange(dt: number) {
    const { change } = this;
    if (!change) return;
    const before = change.t;
    change.t += dt * change.rate;
    if (change.rate === 1) for (const at of CHANGE_CLICKS) if ((at >= before || before === 0) && at < change.t) this.on.onCue('ratchet');
    if (change.t >= CHANGE.end) this.endChange();
    else this.poseLeaving();
  }

  /** The old sheet: out of the roller, then off to the drawer or crumpled up and thrown. */
  private poseLeaving() {
    const { leaving, size } = this;
    const { t, fate, height } = this.change!;
    const { smootherstep, smoothstep, clamp } = THREE.MathUtils;
    const part = ([from, to]: readonly [number, number]) => clamp((t - from) / (to - from), 0, 1);
    // Two turns of the knob, then it comes free
    const turns = clamp(t / CHANGE.out, 0, 1) * 2;
    const out = (Math.floor(turns) + smootherstep(turns % 1, 0, 0.8)) / 2;
    const above = height - TAIL * (1 - out);
    const map = leaving.material.map!;
    leaving.visible = t < (fate === 'kept' ? CHANGE.kept[1] : CHANGE.thrown[1]);
    leaving.scale.set(1, above, 1);
    map.repeat.y = above / height;
    map.offset.y = 1 - above / height;
    leaving.rotation.set(-TILT, 0, 0);
    leaving.position.copy(UP).multiplyScalar(above / 2).addScaledVector(OUT, 0.02);
    const left = -(size.width / 2 / size.scale) - this.carriage.position.x - this.place.x / size.scale;
    if (fate === 'kept') {
      const p = part(CHANGE.kept);
      const go = p * p * (1.6 - 0.6 * p);
      leaving.position.addScaledVector(UP, go * ((this.strikeY + this.place.y) / size.scale + 4)).addScaledVector(OUT, Math.sin(p * Math.PI) * 2.5);
      leaving.position.x += go * (left + 2) * 0.8;
      leaving.rotateZ(0.32 * go);
      return;
    }
    const crush = part(CHANGE.crumple);
    this.crumple(smoothstep(crush, 0, 1), above);
    const p = part(CHANGE.thrown);
    const wide = size.width / size.scale;
    leaving.position.x += p * (left + wide + 6);
    leaving.position.addScaledVector(UP, Math.sin(p * Math.PI * 0.8) * 3 + smoothstep(crush, 0, 1) * Math.min(0, 6 - above / 2)).addScaledVector(OUT, crush * 2.5 + p * 4);
    leaving.rotateX(p * 5);
    leaving.rotateZ(-p * 6);
  }

  private flatten() {
    this.crumple(0, 1);
  }

  /** Gather a flat sheet into a creased ball: k from 0 to 1, for a sheet drawn `tall` units high. */
  private crumple(k: number, tall: number) {
    const { geometry } = this.leaving;
    const { position, uv } = geometry.attributes;
    const crease = Math.sin(k * Math.PI);
    for (let i = 0; i < position.count; i++) {
      const u = uv.getX(i);
      const v = uv.getY(i);
      // Every corner of the mesh is pushed its own way, the same one every frame: flat facets, sharp creases
      const [a, b, c] = [1, 2, 3].map((n) => { const h = Math.sin(i * 12.9898 * n + n * 78.233) * 43758.5453; return h - Math.floor(h); });
      const r = 1.9 + a * 0.95;
      const round = (u - 0.5 + (b - 0.5) * 0.05) * Math.PI * 2;
      const up = (v - 0.5 + (c - 0.5) * 0.05) * Math.PI;
      const x = THREE.MathUtils.lerp((u - 0.5) * PAPER_WIDTH, Math.sin(round) * Math.cos(up) * r, k);
      const y = THREE.MathUtils.lerp((v - 0.5) * tall, Math.sin(up) * r, k);
      const z = Math.cos(round) * Math.cos(up) * r * k + (a - 0.5) * crease * 2.4;
      position.setXYZ(i, x, y / tall, z);
    }
    position.needsUpdate = true;
    geometry.computeBoundingSphere();
  }

  // ---- What the page tells the machine -------------------------------------------------

  setLook(machine: MachineId, lamp: boolean) {
    const relit = this.look.lamp !== lamp;
    this.look = { machine, lamp };
    const paint = PAINT[machine];
    this.bodyPaint.color.set(paint.body);
    this.keyPaint.color.set(paint.key);
    this.chrome.color.set(paint.metal);
    this.accent.color.set(paint.ribbon);
    this.levels = { sun: 2.5, lamp: 3.4, sky: lamp ? 0.16 : 0.6, room: lamp ? 0.14 : 0.36, back: new THREE.Color(lamp ? '#14110f' : '#4a3527') };
    // A light that is off still costs every pixel, unless it is taken out.
    this.sun.visible = this.sun.castShadow = !lamp;
    this.lamp.visible = this.lamp.castShadow = lamp;
    this.casement.visible = !lamp;
    this.glow = lamp ? 0.4 : 0.75;
    this.light(this.stageOpening().light);
    // The new light has to have been drawn once before shaders can be prepared for it.
    if (relit && this.hand) setTimeout(() => !this.listeners.signal.aborted && void this.rehearse(), 300);
    void this.drawLettering();
    this.wake();
  }

  /** 0 is a dark room, 1 the light it is meant to have. */
  private light(k: number) {
    const { levels } = this;
    this.sun.intensity = levels.sun * k;
    this.lamp.intensity = levels.lamp * k;
    // The room answers a little later than the lamp.
    this.sky.intensity = levels.sky * (0.12 + 0.88 * k * k);
    this.scene.environmentIntensity = levels.room * (0.12 + 0.88 * k * k);
    this.scene.background = levels.back.clone().multiplyScalar(0.12 + 0.88 * k);
  }

  /** How far each part of the desk has come, 0 to 1. */
  private stageOpening() {
    if (!this.opening) return SET;
    const { t } = this.opening;
    const { smootherstep, clamp } = THREE.MathUtils;
    const part = ([from, to]: readonly [number, number]) => clamp((t - from) / (to - from), 0, 1);
    return {
      light: smootherstep(t, ...OPENING.light),
      machine: part(OPENING.machine),
      tea: smootherstep(t, ...OPENING.tea),
      sheet: woundIn(t, OPENING.sheet, FEEDS),
      carriage: smootherstep(t, ...OPENING.carriage),
      near: smootherstep(t, 0, OPENING.end),
    };
  }

  private advanceOpening(dt: number) {
    const { opening } = this;
    if (!opening) return;
    const before = opening.t;
    opening.t += dt * opening.rate;
    const hurried = opening.rate > 1;
    for (const [at, cue] of CUES) {
      if (hurried || at <= before || at > opening.t) continue;
      if (cue === 'pour') this.refill = this.now;
      if (cue === 'return') this.pull = { start: this.now, slide: OPENING.carriage[1] - OPENING.carriage[0] - LEVER_SECONDS };
      this.on.onCue(cue);
    }
    if (opening.t < OPENING.end) return;
    this.opening = null;
    this.refill = null;
    this.level = FULL;
    this.light(1);
    this.on.onReady();
  }

  setPaper(id: PaperId) {
    const { material } = this.sheet;
    if (material.name === id) return;
    material.map?.dispose();
    material.map = canvasTexture(512, 512, (g, w, h) => drawPaper(g, w, h, id));
    material.name = id;
    this.curl.material.color.set(`rgb(${PAPERS[id].tint.join(',')})`);
    this.wake();
  }

  /** `paperPx` is the width of the text sheet; everything else is scaled to match it. */
  layout(width: number, height: number, strikeY: number, paperPx: number, near: number, eased = false) {
    // A hidden page has no size, and nothing should be moved to fit it.
    if (!width || !height) return;
    const first = this.strikeY === 0;
    const { zoom } = this;
    const scale = paperPx / PAPER_WIDTH;
    if (eased && !first) {
      // The text changed size at once; the camera starts from where it was and glides there.
      const ratio = scale / this.laid.scale;
      zoom.value /= ratio;
      zoom.to = 1;
      const { shift, point, escape, change } = this;
      for (const key of ['value', 'from', 'to'] as const) shift[key] *= ratio;
      if (escape) for (const key of ['base', 'slip', 'to'] as const) escape[key] *= ratio;
      if (change?.carriage) change.carriage *= ratio;
      point.value *= ratio;
      point.to *= ratio;
      this.rise *= ratio;
      this.on.onCarriage(shift.value);
    }
    this.laid = { scale, near };
    // Judge what fits by where the camera is going to be.
    const before = this.size.strikeY;
    this.size = { ...this.size, width, height, strikeY };
    const seen = first ? scale : this.size.scale;
    this.see(zoom.to);
    if (first || this.calm.matches) this.strikeY = strikeY;
    const ratio = Math.min(window.devicePixelRatio, 2);
    const drawn = this.renderer.getSize(new THREE.Vector2());
    const resized = first || drawn.x !== width || drawn.y !== height || Math.abs(strikeY - before) > 2;
    if (drawn.x !== width || drawn.y !== height || this.renderer.getPixelRatio() !== ratio) {
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(width, height, false);
    }
    const place = this.placeAt(this.place.share);
    if (first) Object.assign(this.place, place);
    if (!this.drag || this.drag.what === 'knob') {
      // Only another window gives the tea another place. Moving the camera leaves it standing, unless it would be lost.
      if (resized) this.teaHome = null;
      if (this.teaHome && this.teaInView(this.teaHome)) {
        this.teaTo.copy(this.teaHome);
        this.teaHome = null;
      }
      if ((!this.teaMoved && resized) || !this.teaInView()) {
        if (!resized) this.teaHome ??= this.teaTo.clone();
        this.settleTea(resized);
      }
      if (first) this.teaAt.copy(this.teaTo);
    }
    this.see(zoom.value);
    // What stood on the desk stays there, however large it is seen.
    if (!first) this.regard(seen);
    this.wake();
  }

  /** Move the camera until everything looks `k` times as large as the text is laid out. A pinch is followed closely. */
  lean(k: number, pinched: boolean) {
    this.zoom.to = k;
    this.zoom.pull = pinched ? 14 : 3;
    // Nobody sees the camera take its place while the room is still dark.
    if (this.calm.matches || (this.opening && this.opening.t < 0.1)) {
      const before = this.size.scale;
      Object.assign(this.zoom, { value: k, speed: 0 });
      this.see(k);
      this.regard(before);
    }
    this.wake();
  }

  private see(k: number) {
    const { size, laid } = this;
    size.scale = laid.scale * k;
    size.near = laid.near * k;
    // On a phone the sheet may run off the sides, but the keyboard has to fit.
    this.machine.scale.setScalar(Math.min(0.92, size.width / (24.5 * size.scale)));
  }

  /** Follow a change of scale from `before` with everything kept in window pixels. */
  private regard(before: number) {
    this.place.x *= this.size.scale / before;
    this.place.y *= this.size.scale / before;
    this.on.onZoom(this.zoom.value);
  }

  /** Everything back where it belongs. */
  tidy() {
    this.place.share = { x: 0, y: 0 };
    this.teaMoved = false;
    this.teaHome = null;
    this.settleTea(true);
    this.reportDesk();
    this.wake();
  }

  /** Height of the sheet above the strike point, in CSS pixels. */
  setSheet(px: number) {
    this.rise = px;
    this.wake();
  }

  moveCarriage(px: number, move: Move, seconds: number) {
    const { shift } = this;
    if (this.change) {
      this.change.carriage = px;
      return;
    }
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
    if (this.calm.matches || this.change) return this.moveCarriage(px, 'step', 0);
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
    this.advanceOpening(dt);
    this.advanceChange(dt);
    const { change } = this;
    const set = change ? { ...SET, sheet: woundIn(change.t, CHANGE.sheet, 5) } : this.stageOpening();
    let busy = this.opening !== null || change !== null;
    if (this.opening) this.light(set.light);
    const settle = (from: number, to: number, rate: number, close: number) => {
      const next = damp(from, to, rate, dt);
      if (Math.abs(next - to) < close) return to;
      busy = true;
      return next;
    };

    // Camera
    const { zoom } = this;
    if (zoom.value !== zoom.to) {
      const before = size.scale;
      // A soft spring: it sets off gently, settles gently, and can change its mind on the way.
      // Slow frames, while the text is laid out, hold it up instead of making it skip.
      const [left, speed] = spring(Math.log(zoom.value / zoom.to), zoom.speed, zoom.pull, Math.min(dt, 1 / 30));
      zoom.speed = speed;
      busy = true;
      if (Math.abs(left) < 0.0008 && Math.abs(zoom.speed) < 0.004) {
        zoom.value = zoom.to;
        zoom.speed = 0;
      } else zoom.value = zoom.to * Math.exp(left);
      this.see(zoom.value);
      this.regard(before);
    }
    // Almost there: lay the text out at its final size, so the letters are sharp for the last of the way.
    if (zoom.to !== 1 && Math.abs(zoom.value / zoom.to - 1) < 0.015) this.on.onCloser();
    const tall = this.rise * zoom.value;

    // Machine on the desk. Pulling it closer moves the desk away underneath, and the camera
    // keeps its distance to the paper, so the writing stays the same size.
    const { place } = this;
    const goal = this.placeAt(place.share);
    place.x = settle(place.x, goal.x, 16, 0.4);
    place.y = settle(place.y, goal.y, 16, 0.4);
    // Whole pixels, like the text that travels with it
    const offset = { x: Math.round(place.x), y: Math.round(place.y) };
    this.room.position.copy(this.roomAt(offset));
    this.on.onPlace(offset.x, offset.y);
    if (this.drag && this.drag.what !== 'knob') this.keepApart(this.drag.what === 'machine' ? this.room.position : this.roomAt(goal));
    const { teaAt } = this;
    if (this.drag && this.drag.what !== 'knob') {
      // In the hand, or pushed aside by the machine
      teaAt.set(settle(teaAt.x, this.teaTo.x, 18, 0.01), settle(teaAt.y, this.teaTo.y, 18, 0.01));
      this.teaSpeed.set(0, 0);
    } else if (!teaAt.equals(this.teaTo)) {
      busy = true;
      for (const axis of ['x', 'y'] as const) {
        const [off, speed] = spring(teaAt[axis] - this.teaTo[axis], this.teaSpeed[axis], 3.5, dt);
        teaAt[axis] = this.teaTo[axis] + off;
        this.teaSpeed[axis] = speed;
      }
      if (teaAt.distanceTo(this.teaTo) < 0.01 && this.teaSpeed.length() < 0.05) {
        teaAt.copy(this.teaTo);
        this.teaSpeed.set(0, 0);
      }
    }
    // Pushed across the desk from its own side of the machine
    this.tea.position.set(teaAt.x + (1 - set.tea) * 34 * (teaAt.x + this.room.position.x > 0 ? 1 : -1), DESK, teaAt.y);

    // Carried in low over the near edge of the desk, then let down on its feet
    const carry = 1 - THREE.MathUtils.smootherstep(set.machine, 0, 0.8);
    const hold = 1 - THREE.MathUtils.smoothstep(set.machine, 0.62, 0.96);
    this.machine.position.set(0, hold * 3.4, carry * 48);

    // Carriage
    const { escape } = this;
    if (escape) {
      const target = now < this.impactAt ? escape.base : now < this.looseAt ? escape.slip : escape.to;
      shift.value = settle(shift.value, target, target === escape.to ? 85 : 130, 0.15);
      if (now < this.impactAt || (now < this.looseAt && this.looseAt < Infinity)) busy = true;
      if (target === escape.to && shift.value === target) this.escape = null;
      shift.from = shift.to;
      shift.time = 0;
    }
    const t = shift.time ? THREE.MathUtils.clamp((now - shift.start) / shift.time, 0, 1) : 1;
    const eased = shift.move === 'return' ? t * t * (2.2 - 1.2 * t) : 1 - (1 - t) ** 3;
    if (!escape) shift.value = shift.from + (shift.to - shift.from) * eased;
    if (t < 1) busy = true;
    this.carriage.position.copy(this.machine.position).setX((shift.value / this.laid.scale) * set.carriage);
    this.on.onCarriage(shift.value);

    // Roller, lever, guide
    // The sheet can't slip on the rubber, so the roller turns exactly as far as it is fed.
    const full = Math.min(tall, this.strikeY + offset.y + 60);
    const short = full * (1 - set.sheet);
    const rise = tall - short;
    this.curl.visible = full > short || (change !== null && change.t < CHANGE.out);
    if (change && set.sheet > 0) this.on.onFeed(short / zoom.value);
    this.roller.rotation.x = -((rise / size.scale / ROLLER) % (Math.PI * 2));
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
    this.guide.position.x = point.value / this.laid.scale / this.machine.scale.x;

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
    this.strikeY = settle(this.strikeY, size.strikeY, 9, 0.4);
    const strikeY = this.strikeY + offset.y;
    const visible = Math.max(0, Math.min(tall, strikeY + 60) - short) / size.scale;
    this.sheet.visible = visible > 0.01;
    this.sheet.scale.y = Math.max(0.01, visible);
    this.sheet.position.copy(UP).multiplyScalar(visible / 2);
    const grain = this.sheet.material.map!;
    grain.repeat.set(PAPER_WIDTH / 9, visible / 9);
    grain.offset.y = -(rise / size.scale / 9) % 1;
    if (tall > strikeY + 60) grain.offset.y += (rise / size.scale - visible) / 9;

    this.aim(offset.x, strikeY, 1.5 - 0.5 * set.near);
    const drinking = this.moveTea();
    if (drinking) busy = true;

    this.renderer.render(this.scene, this.camera);
    this.drawNear(drinking && this.sip !== null);
    if (!busy) {
      this.running = false;
      this.renderer.setAnimationLoop(null);
    }
  };

  /** Camera: square to the sheet, slid so the strike point lands on its place on screen. */
  private aim(x: number, strikeY: number, back = 1) {
    const { size, camera } = this;
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const distance = size.height / (2 * size.scale * half);
    const centre = UP.clone().multiplyScalar((strikeY - size.height / 2) / size.scale);
    centre.x -= x / size.scale;
    camera.aspect = size.width / size.height;
    camera.position.copy(centre).addScaledVector(OUT, distance * back);
    camera.lookAt(centre);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  // ---- Where things stand --------------------------------------------------------------

  /** Pixels from the usual place for a share of the window, kept where the page can still be read. */
  private placeAt(share: { x: number; y: number }) {
    const { width, height, strikeY, scale, near } = this.size;
    const { clamp } = THREE.MathUtils;
    const top = Math.max(height * 0.2, scale * 4.3);
    return {
      x: clamp(share.x * width * near, -width * 0.42, width * 0.42),
      y: clamp(share.y * height * near, Math.min(0, top - strikeY), Math.max(0, height * 0.9 - strikeY)),
    };
  }

  private roomAt({ x, y }: { x: number; y: number }) {
    return new THREE.Vector3(-x / this.size.scale, 0, -y / (this.size.scale * Math.sin(TILT)));
  }

  /** The spot on the desk under a point of the window, for a camera already aimed. */
  private onDeskAt(x: number, y: number, room: THREE.Vector3) {
    this.ray.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), this.camera);
    const { origin, direction } = this.ray.ray;
    const hit = origin.clone().addScaledVector(direction, (DESK - origin.y) / direction.y).sub(room);
    return new THREE.Vector2(hit.x, hit.z);
  }

  /** Slide the tea out from under the machine, the short way. */
  private clearOf(at: THREE.Vector2, room: THREE.Vector3) {
    const p = at.clone().add(new THREE.Vector2(room.x, room.z));
    const s = this.machine.scale.x;
    // The case, then the wider strip the carriage sweeps
    for (const [half, back, front] of [[12.2 * s, -4, 12.8 * s], [24, -4, 0.6]]) {
      const [x, z0, z1] = [half + SAUCER, back - SAUCER, front + SAUCER];
      if (Math.abs(p.x) >= x || p.y <= z0 || p.y >= z1) continue;
      const side = x - Math.abs(p.x);
      if (side < p.y - z0 && side < z1 - p.y) p.x = Math.sign(p.x || -1) * x;
      else p.y = p.y - z0 < z1 - p.y ? z0 : z1;
    }
    return p.sub(new THREE.Vector2(room.x, room.z));
  }

  private keepApart(room: THREE.Vector3) {
    this.teaTo.copy(this.clearOf(this.teaTo, room));
  }

  /** Find the tea a free place in view, now that the machine is where it is going to be. It keeps to its side unless told it may go `anywhere`. */
  private settleTea(anywhere = false) {
    const goal = this.placeAt(this.place.share);
    const room = this.roomAt(goal);
    this.aim(goal.x, this.size.strikeY + goal.y);
    const spots = TEA_SPOTS.map(([x, y]) => {
      // On a narrow window the whole saucer still has to fit beside the edge.
      const saucer = Math.min(0.5, (SAUCER * this.size.scale) / this.size.width);
      const wish = this.onDeskAt(THREE.MathUtils.clamp(x, saucer, 1 - saucer), y, room);
      const free = this.clearOf(wish, room);
      return { free, off: wish.distanceTo(free) + (this.inView(free, room) ? 0 : 100) + (this.behindSheet(free, room) ? 50 : 0) };
    });
    const side = (at: THREE.Vector2) => Math.sign(at.x + room.x);
    const near = anywhere ? spots : spots.filter((s) => side(s.free) === side(this.teaTo));
    const open = near.length ? near : spots;
    this.teaTo.copy((open.find((s) => s.off < 2) ?? open.reduce((a, b) => (b.off < a.off ? b : a))).free);
  }

  private inView(at: THREE.Vector2, room: THREE.Vector3) {
    const p = new THREE.Vector3(at.x, DESK + 1, at.y).add(room).project(this.camera);
    return Math.abs(p.x) < 0.94 && Math.abs(p.y) < 0.94;
  }

  /** Whether the sheet, where the carriage stands now, hides the glass. The camera has to be aimed. */
  private behindSheet(at: THREE.Vector2, room: THREE.Vector3) {
    const { camera, shift, laid } = this;
    const glass = new THREE.Vector3(at.x, DESK + 3.5, at.y).add(room).project(camera);
    const line = new THREE.Vector3(shift.to / laid.scale, 0, 0).project(camera);
    const edge = new THREE.Vector3(shift.to / laid.scale + PAPER_WIDTH / 2 + 2.5, 0, 0).project(camera).x - line.x;
    return at.y + room.z < 0 && glass.y > line.y && Math.abs(glass.x - line.x) < edge;
  }

  private teaInView(at = this.teaTo) {
    const goal = this.placeAt(this.place.share);
    this.aim(goal.x, this.size.strikeY + goal.y);
    return this.inView(at, this.roomAt(goal));
  }

  private reportDesk() {
    this.on.onDesk({ machine: { ...this.place.share }, tea: this.teaMoved ? { x: this.teaTo.x, z: this.teaTo.y } : null });
  }

  // ---- Tea -----------------------------------------------------------------------------

  private readyHand() {
    if (this.hand) return this.hand;
    this.hand = buildHand();
    this.hand.visible = false;
    this.hand.traverse(untouchable);
    this.cup.add(this.hand);
    return this.hand;
  }

  /**
   * Compile what has not been on stage yet (the hand, the pouring stream) in the background,
   * for the screen and for the view through the tea. Otherwise the first reach freezes on it.
   */
  private async rehearse() {
    const { renderer, scene, camera, listeners } = this;
    await renderer.compileAsync(scene, camera);
    if (listeners.signal.aborted) return;
    const through = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    renderer.setRenderTarget(through);
    const compiled = renderer.compileAsync(scene, camera);
    renderer.setRenderTarget(null);
    await compiled;
    through.dispose();
    const { hand } = this;
    if (listeners.signal.aborted || !hand || this.sip) return;
    // One real drawing, too small to see, puts the model on the graphics card.
    hand.scale.setScalar(1e-4);
    hand.position.set(0, 2, 0);
    hand.visible = true;
    this.wake();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!this.sip) hand.visible = false;
    }));
  }

  /** Which hand takes the glass, and how far back it starts to be just out of the window. */
  private wayIn() {
    const { camera, size, tea } = this;
    const home = tea.localToWorld(new THREE.Vector3(0, 2.8, 0));
    const side = home.clone().project(camera).x > 0 ? -1 : 1;
    const away = ARM.clone().setX(ARM.x * side);
    const reach = 5 * TEA_SIZE * size.scale;
    let far = 8;
    for (; far < 60; far += 2) {
      const p = home.clone().addScaledVector(away, far * TEA_SIZE).project(camera);
      if (Math.abs(p.x) > 1 + (2 * reach) / size.width || p.y < -1 - (2 * reach) / size.height) break;
    }
    return { side, far };
  }

  private drink() {
    const now = this.clock();
    if (this.opening || this.sip || this.refill !== null) return;
    if (isEmpty(this.level)) {
      this.refill = now;
      this.on.onPour(this.calm.matches ? 0.5 : POUR_SECONDS);
    } else if (this.calm.matches) {
      this.level = afterSip(this.level);
      this.on.onSip(0, 1.3, 1.9);
    } else {
      this.readyHand();
      this.sip = { start: now, from: this.level, to: afterSip(this.level), ...this.wayIn() };
      this.on.onSip(SIP.tip - 0.1, SIP.drain + 0.3, SIP.down);
    }
    this.wake();
  }

  /** Returns whether anything is still moving. */
  private moveTea() {
    const { cup, now, sip } = this;
    const ramp = (from: number, to: number, t: number) => THREE.MathUtils.smoothstep(t, from, to);
    const pouring = this.refill === null || this.calm.matches ? POUR_SECONDS : now - this.refill;
    this.stream.visible = pouring < POUR_SECONDS;
    if (this.refill !== null) {
      this.level = THREE.MathUtils.lerp(0.5, FULL, ramp(0.12, POUR_SECONDS, pouring));
      if (pouring >= POUR_SECONDS) this.refill = null;
      // The stream falls from the spout, then its tail falls too.
      const tail = ramp(POUR_SECONDS - 0.2, POUR_SECONDS, pouring);
      const top = THREE.MathUtils.lerp(40, this.level, tail);
      const foot = THREE.MathUtils.lerp(40, this.level, Math.min(1, pouring / 0.14));
      this.stream.scale.y = Math.max(0.01, top - foot);
      this.stream.position.y = foot;
    }

    let lifted = 0;
    if (sip) {
      const t = now - sip.start;
      const hand = this.readyHand();
      // Quick out of the sleeve, gentle at the glass
      const held = (1 - (1 - Math.min(1, t / SIP.reach)) ** 2.4) * (1 - ramp(SIP.open, SIP.gone, t));
      const closed = ramp(SIP.reach * 0.55, SIP.grip, t) * (1 - ramp(SIP.down, SIP.open + 0.15, t));
      lifted = ramp(SIP.grip, SIP.lift, t) * (1 - ramp(SIP.level, SIP.down, t));
      const lean = ramp(SIP.lift - 0.35, SIP.tip, t) * (1 - ramp(SIP.drain, SIP.level + 0.15, t));
      this.level = THREE.MathUtils.lerp(sip.from, sip.to, ramp(SIP.tip - 0.1, SIP.drain, t));

      // Take it with the hand on that side of the machine.
      const { size, camera } = this;
      const home = this.tea.localToWorld(new THREE.Vector3(0, 0.36, 0));
      const { side, far } = sip;
      hand.scale.set(side, 1, 1);
      hand.visible = held > 0;
      hand.position.copy(ARM).multiplyScalar((1 - held) * far).addScaledVector(GRASP, (1 - closed) * 2.6);
      // Over the machine rather than through it, then down onto the glass
      hand.position.y += Math.sin(Math.PI * Math.sqrt(1 - held)) * Math.min(5, far * 0.16);
      hand.position.x *= side;

      // To the mouth: low in view, nearly halfway to the eye
      const mouth = new THREE.Vector3(-0.42 * side, -0.62, 0.5).unproject(camera).sub(camera.position).normalize();
      const reach = (size.height / (2 * size.scale * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))) * 0.62;
      const lips = camera.position.clone().addScaledVector(mouth, reach);
      const path = home.clone().lerp(lips, lifted);
      path.y += Math.sin(lifted * Math.PI) * 1.2;
      cup.position.copy(this.tea.worldToLocal(path));
      cup.rotation.set(lean * leanFor((sip.from + sip.to) / 2), 0, lean * -0.12 * side);
      if (t > SIP.gone) {
        this.sip = null;
        hand.visible = false;
        this.level = sip.to;
      }
    }
    if (!this.sip) {
      cup.position.set(0, 0.36, 0);
      cup.rotation.set(0, 0, 0);
    }
    this.liquid.pour(this.level, new THREE.Vector3(0, 1, 0).applyQuaternion(cup.quaternion.clone().invert()));
    this.brew.visible = !isEmpty(this.level);
    this.teaGlow.opacity = this.glow * (1 - Math.min(1, lifted * 4)) * THREE.MathUtils.smoothstep(this.level, 0.5, 2.5);
    return this.sip !== null || this.refill !== null;
  }

  /**
   * The text is part of the page, above this canvas, so a hand passing in front of the sheet
   * would go behind the words. Its outline is copied from this frame onto a layer above them.
   */
  private drawNear(on: boolean) {
    const { near, pen, canvas, size } = this;
    const shapes = on ? this.outline() : [];
    // Only over the sheet are there any words to pass in front of.
    const middle = size.width / 2 + this.shift.value * this.zoom.value + Math.round(this.place.x);
    const [left, right] = [middle - (PAPER_WIDTH / 2) * size.scale, middle + (PAPER_WIDTH / 2) * size.scale];
    const foot = this.strikeY + Math.round(this.place.y) + size.scale;
    const covers = shapes.some((points) =>
      points.some((p) => p.x > left) && points.some((p) => p.x < right) && points.some((p) => p.y < foot) && points.some((p) => p.y > foot - size.scale - this.rise * this.zoom.value));
    if (!covers) {
      near.hidden = true;
      return;
    }
    if (near.width !== canvas.width || near.height !== canvas.height) {
      near.width = canvas.width;
      near.height = canvas.height;
    }
    near.hidden = false;
    const ratio = canvas.width / size.width;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.globalCompositeOperation = 'source-over';
    pen.clearRect(0, 0, near.width, near.height);
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    for (const points of shapes) {
      pen.beginPath();
      for (const p of points) pen.lineTo(p.x, p.y);
      pen.fill();
    }
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.globalCompositeOperation = 'source-in';
    pen.drawImage(canvas, 0, 0);
  }

  /** Hand and glass as flat shapes in window pixels, without whatever is behind the sheet or the eye. */
  private outline() {
    const { camera, size, hand, cup } = this;
    const lens = size.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const eye = camera.position.dot(OUT);
    // The sheet lies in the plane through the origin that faces the camera.
    const ahead = (p: THREE.Vector3) => p.dot(OUT);
    const put = (p: THREE.Vector3, radius: number) => {
      const depth = eye - ahead(p);
      const v = p.clone().applyMatrix4(camera.matrixWorldInverse);
      return { x: size.width / 2 + (v.x * lens) / depth, y: size.height / 2 - (v.y * lens) / depth, r: (radius * TEA_SIZE * lens) / depth };
    };
    const circle = (p: THREE.Vector3, radius: number) => {
      const c = put(p, radius);
      return Array.from({ length: 20 }, (_, i) => ({ x: c.x + Math.cos(i * 0.31416) * c.r, y: c.y + Math.sin(i * 0.31416) * c.r }));
    };
    const shapes: { x: number; y: number }[][] = [];
    if (hand?.visible) {
      for (const bone of BONES) {
        const [a, b] = [bone.a, bone.b].map((p) => p.clone().applyMatrix4(hand.matrixWorld));
        const [from, to] = [ahead(a), ahead(b)];
        // The part of the bone between the sheet and just short of the eye
        const cut = [0, eye - 3].map((level) => (level - from) / (to - from));
        const [t0, t1] = to > from ? cut : cut.reverse();
        const [start, end] = [Math.max(0, t0), Math.min(1, t1)];
        if (!(start < end)) continue;
        const radius = (t: number) => THREE.MathUtils.lerp(bone.ra, bone.rb, t);
        shapes.push(hull([...circle(a.clone().lerp(b, start), radius(start)), ...circle(a.clone().lerp(b, end), radius(end))]));
      }
    }
    const ring = (y: number) =>
      Array.from({ length: 24 }, (_, i) => new THREE.Vector3(Math.cos(i * 0.2618) * wallAt(y), y, Math.sin(i * 0.2618) * wallAt(y)).applyMatrix4(cup.matrixWorld))
        .filter((p) => ahead(p) > 0)
        .map((p) => put(p, 0));
    for (let i = 0; i < 8; i++) {
      const points = [...ring((RIM * i) / 8), ...ring((RIM * (i + 1)) / 8)];
      if (points.length > 2) shapes.push(hull(points));
    }
    return shapes;
  }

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
  private accent = new THREE.MeshStandardMaterial({ roughness: 0.95 });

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
      // The desk fills the window, so its material sets the price of a frame: no varnish layer.
      new THREE.MeshStandardMaterial({ map: wood, roughness: 0.5 }),
    );
    desk.rotation.x = -Math.PI / 2;
    desk.position.set(0, DESK, -40);
    desk.receiveShadow = true;
    this.room.add(desk);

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
    // The opening looks from far enough back to see the bars themselves, so only their shadow is drawn.
    const timber = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    for (const [x, y, w, h] of [[-15, 0, 2.2, 80], [15.5, 0, 2.2, 80], [0, 13.5, 80, 2.2], [0, -17, 80, 2.2]]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.5), timber);
      bar.position.set(x, y, 0);
      bar.castShadow = true;
      casement.add(bar);
    }
    this.casement = casement;
    this.room.add(casement);
    this.lamp.position.set(25, 36, 24);
    this.lamp.target.position.set(0, -1, -1);
    this.lamp.shadow.mapSize.set(2048, 2048);
    this.lamp.shadow.camera.near = 10;
    this.lamp.shadow.camera.far = 110;
    this.lamp.shadow.radius = 4;
    this.lamp.shadow.normalBias = 0.16;
    this.room.add(this.sun, this.sun.target, this.lamp, this.lamp.target, this.sky);

    this.buildTea();
  }

  /**
   * Çay in an ince belli glass. The tea is a real absorbing volume: light is tinted by how
   * far it travels, amber where it is thin and mahogany through the middle. The glass itself
   * is almost invisible, so only what it reflects is drawn.
   */
  private buildTea() {
    const { tea, cup } = this;
    tea.scale.setScalar(TEA_SIZE);
    const env = this.environment.texture;
    const lathe = (points: readonly (readonly [number, number])[]) => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 72);
    // `edge` holds back the mirror-like outline real glass only has against a bright room.
    const reflection = (strength: number, edge: number, side: THREE.Side) =>
      new THREE.MeshPhysicalMaterial({
        color: '#000000', roughness: 0.03, ior: 1.5, specularIntensity: edge, envMap: env, envMapIntensity: strength,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side,
      });
    const shell = new THREE.Mesh(new THREE.LatheGeometry(WALL.getPoints(60), 72), reflection(1, 0.09, THREE.FrontSide));
    const back = new THREE.Mesh(shell.geometry, reflection(0.8, 0.06, THREE.BackSide));
    const lip = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.032, 12, 72).rotateX(Math.PI / 2).translate(0, RIM, 0), reflection(1, 0.6, THREE.FrontSide));
    shell.renderOrder = 3;
    lip.renderOrder = 4;
    back.renderOrder = 1;

    this.brew = new THREE.Mesh(
      this.liquid.geometry,
      new THREE.MeshPhysicalMaterial({
        color: '#ffffff', roughness: 0.03, ior: 1.33, specularIntensity: 0.8, envMap: env, envMapIntensity: 0.3,
        transmission: 1, thickness: 1.7, attenuationColor: '#dc8420', attenuationDistance: 1.25,
        emissive: '#8a4206', emissiveIntensity: 0.34,
      }),
    );
    this.brew.castShadow = true;
    const foot = new THREE.Mesh(
      lathe([[0, 0], [1.1, 0], [1.28, 0.12], [1.4, 0.42], [0, 0.4]]),
      new THREE.MeshPhysicalMaterial({ color: '#e9ddcf', roughness: 0.08, ior: 1.5, specularIntensity: 0.3, transmission: 1, thickness: 0.5, attenuationColor: '#efdcc2', attenuationDistance: 1.6, envMap: env, envMapIntensity: 0.4 }),
    );
    this.stream = new THREE.Mesh(
      new THREE.CylinderGeometry(0.13, 0.08, 1, 16).translate(0, 0.5, 0),
      new THREE.MeshPhysicalMaterial({ color: '#b5561a', roughness: 0.05, transparent: true, opacity: 0.85 }),
    );
    this.stream.visible = false;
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
    cup.position.y = 0.36;
    cup.add(back, this.brew, foot, shell, lip, this.stream);

    // Saucer: white china with the usual thin red and gold lines
    const china = canvasTexture(8, 512, (g, w, h) => {
      g.fillStyle = '#d9cfbd';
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
    this.solid(dish, new THREE.MeshPhysicalMaterial({ map: china, roughness: 0.38, clearcoat: 0.3, clearcoatRoughness: 0.25, side: THREE.DoubleSide, shadowSide: THREE.BackSide }), tea);

    const sugar = new THREE.MeshStandardMaterial({ color: '#e6dfd0', roughness: 0.95 });
    for (const [x, z, turn] of [[-2.1, 0.9, 0.5], [-1.95, -0.35, -0.25]]) {
      const cube = this.solid(new RoundedBoxGeometry(0.8, 0.52, 0.62, 3, 0.05), sugar, tea);
      cube.position.set(x, 0.79, z);
      cube.rotation.set(0, turn, 0.16);
    }

    // Spoon: brushed steel, solid all through, its bowl on the china and its stem over the rim
    const steel = new THREE.MeshStandardMaterial({ color: '#8d9092', metalness: 0.85, roughness: 0.38 });
    const spoon = new THREE.Group();
    const bowl = this.solid(
      new THREE.LatheGeometry([[0, -0.3], [0.25, -0.26], [0.42, -0.14], [0.5, 0], [0.46, 0.02], [0.38, -0.08], [0.22, -0.18], [0, -0.22]].map(([r, y]) => new THREE.Vector2(r, y)), 40),
      steel, spoon,
    );
    bowl.scale.set(1.4, 0.8, 0.9);
    const spine = new THREE.CatmullRomCurve3([[0.6, 0, 0], [1.1, 0.1, 0], [2.6, 0.2, 0], [4.3, 0.3, 0]].map((p) => new THREE.Vector3(...p)));
    const stem = this.solid(new THREE.TubeGeometry(spine, 32, 0.085, 12), steel, spoon);
    stem.scale.z = 1.5;
    const end = this.solid(new THREE.SphereGeometry(0.17, 20, 12), steel, spoon);
    end.scale.set(1.5, 0.55, 1);
    end.position.set(4.35, 0.3, 0);
    spoon.position.set(-1.05, 0.9, 2.35);
    spoon.rotation.y = -0.12;

    // Unseen, simpler shapes to catch the pointer
    const unseen = new THREE.MeshBasicMaterial({ visible: false });
    const grab = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.7, 5.4, 16).translate(0, 3, 0), unseen);
    const under = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 2.4, 0.9, 24).translate(0, 0.45, 0), unseen);
    tea.name = 'tea';
    tea.add(pool, cup, spoon);
    tea.traverse(untouchable);
    tea.add(grab, under);
    this.hot.push(tea);
    this.room.add(tea);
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
      knob.name = 'knob';
      this.hot.push(knob);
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
    const grip = new THREE.Mesh(new THREE.SphereGeometry(0.62, 12, 8), new THREE.MeshBasicMaterial({ visible: false }));
    grip.position.copy(tip.position);
    this.lever.add(grip);
    this.lever.position.set(-12.1, 0.85, -1.2);
    this.lever.name = 'lever';
    this.carriage.add(this.lever);
    this.hot.push(this.lever);

    // The sheet: flat above the strike point, then around the roller
    const paper = new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.DoubleSide });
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

    // Flat until it is crumpled, and built now so its shader is ready by then
    const old = new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.DoubleSide, flatShading: true, map: canvasTexture(4, 4, (g) => g.fillRect(0, 0, 4, 4)) });
    this.leaving = new THREE.Mesh(new THREE.PlaneGeometry(PAPER_WIDTH, 1, 18, 16), old);
    this.leaving.castShadow = this.leaving.receiveShadow = true;
    this.leaving.visible = false;
    this.carriage.add(this.leaving);
    this.setPaper('cream');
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
    for (const [material, drop] of [[cloth, -0.78], [this.accent, -1.03]] as const) {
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
    let hit: THREE.Object3D | null = this.ray.intersectObjects([this.tea, this.machine, this.carriage], true)[0]?.object ?? null;
    while (hit && !this.hot.includes(hit) && hit !== this.machine && hit !== this.carriage) hit = hit.parent;
    return hit?.name ?? null;
  }

  private point01(e: PointerEvent): [number, number] {
    const box = this.canvas.getBoundingClientRect();
    return [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
  }

  private listen() {
    const { signal } = this.listeners;
    this.canvas.addEventListener('pointerdown', (e) => {
      // Keep the caret where it is.
      e.preventDefault();
      if (e.button !== 0 || this.drag || this.opening) return;
      const hit = this.pick(e);
      if (hit === 'knob') {
        this.turned = 0;
        this.drag = { what: hit, x: e.clientX, y: e.clientY, from: { x: 0, y: 0 }, moved: false };
        this.canvas.setPointerCapture(e.pointerId);
      } else if (hit === 'machine' || hit === 'tea') {
        if (hit === 'tea' && this.sip) return;
        const { place } = this;
        const goal = this.placeAt(place.share);
        // Where on the saucer it was taken hold of
        const grip = this.onDeskAt(...this.point01(e), this.room.position);
        const from = hit === 'machine' ? goal : { x: this.teaTo.x - grip.x, y: this.teaTo.y - grip.y };
        this.drag = { what: hit, x: e.clientX, y: e.clientY, from, moved: false };
        this.canvas.setPointerCapture(e.pointerId);
      } else if (hit === 'lever') this.on.onLever();
      else if (hit !== null) {
        this.pressed = hit;
        this.on.onKey(hit);
      }
    }, { signal });
    this.canvas.addEventListener('mousedown', (e) => e.preventDefault(), { signal });
    this.canvas.addEventListener('pointermove', (e) => {
      const { drag, size } = this;
      if (!drag) {
        const hit = this.pick(e);
        this.canvas.style.cursor = hit === null ? '' : hit === 'machine' ? 'grab' : hit === 'knob' ? 'ns-resize' : 'pointer';
        return;
      }
      const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
      if (!drag.moved && Math.hypot(dx, dy) < 6) return;
      drag.moved = true;
      if (drag.what === 'knob') {
        // The paper goes the way the hand goes: pulled down, it brings back earlier lines.
        const lines = -Math.round(dy / (size.scale * 0.8));
        if (lines !== this.turned) this.on.onKnob(lines - this.turned);
        this.turned = lines;
        return;
      }
      this.canvas.style.cursor = 'grabbing';
      if (drag.what === 'machine') {
        const goal = this.placeAt({ x: (drag.from.x + dx) / size.width / size.near, y: (drag.from.y + dy) / size.height / size.near });
        this.place.share = { x: goal.x / size.width / size.near, y: goal.y / size.height / size.near };
      } else {
        this.teaMoved = true;
        this.teaTo.copy(this.onDeskAt(...this.point01(e), this.room.position)).add(new THREE.Vector2(drag.from.x, drag.from.y));
      }
      this.wake();
    }, { signal });
    const up = (e: PointerEvent) => {
      if (this.pressed !== null) this.on.onKeyUp(this.pressed);
      this.pressed = null;
      const { drag } = this;
      this.drag = null;
      if (!drag) return;
      if (drag.what === 'knob') {
        if (!drag.moved && e.type === 'pointerup') this.on.onKnob(-1);
        return;
      }
      this.canvas.style.cursor = drag.what === 'machine' ? 'grab' : 'pointer';
      if (drag.moved) {
        this.teaHome = null;
        this.keepApart(this.roomAt(this.placeAt(this.place.share)));
        if (!this.teaInView() || (!this.teaMoved && this.behindSheet(this.teaTo, this.roomAt(this.placeAt(this.place.share))))) this.settleTea();
        this.reportDesk();
        this.wake();
      } else if (drag.what === 'tea' && e.type === 'pointerup') this.drink();
    };
    window.addEventListener('pointerup', up, { signal });
    window.addEventListener('pointercancel', up, { signal });
    this.canvas.addEventListener('webglcontextrestored', () => this.wake(), { signal });
  }
}

/** The pointer has its own simple shapes to find; testing thousands of triangles on every move is waste. */
function untouchable(object: THREE.Object3D) {
  object.raycast = () => {};
}

/** The outline around a set of points. */
function hull(points: { x: number; y: number }[]) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (list: typeof sorted) => {
    const out: typeof sorted = [];
    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = out.slice(-2);
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** One step of a critically damped spring: how far off it is now, and how fast it is going. */
function spring(off: number, speed: number, pull: number, dt: number): [off: number, speed: number] {
  const c = (speed + pull * off) * dt;
  const fade = Math.exp(-pull * dt);
  return [(off + c) * fade, (speed - pull * c) * fade];
}

/** Paper goes in by turns of the knob, with a new grip between them. */
function woundIn(t: number, [from, to]: readonly [number, number], grips: number) {
  const turns = THREE.MathUtils.clamp((t - from) / (to - from), 0, 1) * grips;
  const turn = Math.floor(turns);
  return Math.min(1, (turn + THREE.MathUtils.smootherstep(turns - turn, 0, 0.75)) / grips);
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
