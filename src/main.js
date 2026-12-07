import { Engine } from '@babylonjs/core/Engines/engine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { BIOMES, DEFAULT_SEED, MAX_SPEED, createRoute } from './route.js';
import { advanceDrive, carHeight, createDrive } from './driving.js';
import { createCar, createWorld } from './world.js';
import './style.css';

const byId = (id) => document.getElementById(id);
const canvas = byId('road-view');
const start = byId('start');
const pause = byId('pause');
const resume = byId('resume');
const speed = byId('speed');
const trip = byId('trip');
const biome = byId('biome');
const speedFill = byId('speed-fill');
const seed = new URLSearchParams(location.search).get('seed')?.trim().slice(0, 48) || DEFAULT_SEED;
const keyboard = new Set();
const pointers = new Map();
const drivingKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown',
  'ArrowLeft', 'ArrowRight', 'Space']);

byId('route-seed').textContent = `Seed · ${seed}`;
byId('new-route').addEventListener('click', () => {
  const url = new URL(location.href);
  const nextSeed = crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
  url.searchParams.set('seed', nextSeed);
  location.assign(url);
});

try {
  initialize();
} catch (error) {
  console.error(error);
  start.textContent = 'Road unavailable';
  const message = byId('error');
  message.textContent = 'The 3D scene could not start. Check that your browser supports WebGL and reload.';
  message.hidden = false;
}

function initialize() {
  const engine = new Engine(canvas, true, { alpha: true, stencil: false, premultipliedAlpha: false });
  const resize = () => {
    engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 1.5));
    engine.resize();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  const scene = new Scene(engine);
  scene.clearColor = new Color4(0, 0, 0, 0);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogColor = Color3.FromHexString('#c4b69c');
  scene.fogDensity = 0.0049;
  scene.skipPointerMovePicking = true;

  const skyLight = new HemisphericLight('sky light', new Vector3(0, 1, 0), scene);
  skyLight.diffuse = Color3.FromHexString('#e1e9da');
  skyLight.groundColor = Color3.FromHexString('#777e75');
  skyLight.intensity = 0.92;
  const sun = new DirectionalLight('evening light', new Vector3(-0.45, -0.42, -0.55), scene);
  sun.diffuse = Color3.FromHexString('#ffd3a9');
  sun.intensity = 0.72;

  const camera = new FreeCamera('chase camera', Vector3.Zero(), scene);
  camera.minZ = 0.21;
  camera.maxZ = 780;
  camera.fov = 0.83;
  camera.inputs.clear();
  scene.activeCamera = camera;

  const car = createCar(scene);
  const route = createRoute(seed);
  const world = createWorld(scene, route, seed);
  const cameraTarget = Vector3.Zero();
  let drive = createDrive();
  let mode = 'loading';
  let hudElapsed = 0;

  function setMode(next) {
    mode = next;
    keyboard.clear();
    pointers.clear();
    byId('landing').hidden = next !== 'ready';
    byId('paused').hidden = next !== 'paused';
    byId('touch-controls').hidden = next !== 'driving';
    canvas.parentElement.classList.toggle('is-driving', next === 'driving');
    pause.disabled = next === 'ready' || next === 'loading';
    pause.textContent = next === 'paused' ? 'Resume' : 'Pause';
    if (next === 'paused') resume.focus({ preventScroll: true });
    if (next === 'driving' && document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  function renderCar(dt, snap = false) {
    const shift = world.stream(drive.distance);
    if (shift) {
      camera.position.addInPlace(shift);
      cameraTarget.addInPlace(shift);
    }

    const pose = route.sample(drive.distance);
    const height = carHeight(drive, route);
    car.position.copyFrom(world.position(pose, drive.offset, height));
    car.rotation.y = pose.heading + drive.angle;

    const wide = canvas.clientWidth >= 720;
    const pace = drive.speed / MAX_SPEED;
    const behind = route.sample(drive.distance - (wide ? 9.6 : 11.8) - pace * 2);
    const ahead = route.sample(drive.distance + 32 + pace * 30);
    const nextEye = world.position(behind, drive.offset * 0.67, (wide ? 4.1 : 4.6) + pace * 0.42);
    const nextTarget = world.position(ahead, drive.offset * 0.46, 1.02);
    const weight = snap ? 1 : 1 - Math.exp(-5 * dt);
    Vector3.LerpToRef(camera.position, nextEye, weight, camera.position);
    Vector3.LerpToRef(cameraTarget, nextTarget, weight, cameraTarget);
    camera.setTarget(cameraTarget);
  }

  function updateInstruments() {
    speed.textContent = String(Math.round(drive.speed * 3.6)).padStart(3, '0');
    trip.textContent = (drive.trip / 1000).toFixed(2);
    biome.textContent = BIOMES[route.biomeAt(drive.distance).key].label;
    speedFill.style.transform = `scaleX(${drive.speed / MAX_SPEED})`;
  }

  function togglePause() {
    if (mode === 'paused') setMode('driving');
    else if (mode === 'driving') setMode('paused');
  }

  const held = (...codes) => codes.some((code) => keyboard.has(code) || [...pointers.values()].includes(code));

  start.addEventListener('click', () => setMode('driving'));
  pause.addEventListener('click', togglePause);
  resume.addEventListener('click', togglePause);
  addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.code === 'Escape' && !event.repeat) togglePause();
    if (mode === 'ready' && event.code === 'Enter' && event.target === document.body) {
      setMode('driving');
      return;
    }
    if (mode !== 'driving' || event.target instanceof HTMLButtonElement) return;
    if (event.code === 'KeyR' && !event.repeat) {
      drive = createDrive();
      renderCar(0, true);
      updateInstruments();
    }
    if (drivingKeys.has(event.code)) {
      event.preventDefault();
      keyboard.add(event.code);
    }
  });
  addEventListener('keyup', (event) => keyboard.delete(event.code));
  addEventListener('blur', () => {
    keyboard.clear();
    pointers.clear();
  });
  for (const button of document.querySelectorAll('[data-key]')) {
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, button.dataset.key);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, (event) => pointers.delete(event.pointerId));
    }
  }

  renderCar(0, true);
  updateInstruments();
  start.innerHTML = 'Start drive <span aria-hidden="true">→</span>';
  scene.executeWhenReady(() => {
    start.disabled = false;
    setMode('ready');
  });

  engine.runRenderLoop(() => {
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.25);
    if (mode === 'driving') {
      const controls = {
        gas: held('KeyW', 'ArrowUp'),
        brake: held('KeyS', 'ArrowDown', 'Space'),
        steer: Number(held('KeyD', 'ArrowRight')) - Number(held('KeyA', 'ArrowLeft')),
      };
      // Keep steering and braking stable when rendering takes longer than one simulation step.
      const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
      for (let step = 0; step < steps; step++) {
        advanceDrive(drive, route, controls, dt / steps);
      }
      renderCar(dt);
      hudElapsed += dt;
      if (hudElapsed >= 0.08) {
        updateInstruments();
        hudElapsed = 0;
      }
    }
    scene.render();
  });
}
