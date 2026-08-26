import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import WebGPU from 'three/addons/capabilities/WebGPU.js';
import './styles.css';

import { createParameters } from './simulation/parameters.js';
import { createSimulation } from './simulation/createSimulation.js';
import { createLabPanel } from './ui/labPanel.js';



/*
2^15: 32768
2^16: 65536
2^17: 131072
2^18: 262144
2^19: 524288
2^20: 1048576
2^21: 2097152
2^22: 4194304
2^23: 8388608
2^24: 16777216
*/

const PARTICLE_COUNT = 131072; //2^17. Increase only after measuring performance.

async function main() {
  const mount = document.querySelector('#app');

  if (!WebGPU.isAvailable()) {
    mount.appendChild(WebGPU.getErrorMessage());
    throw new Error('Este proyecto requiere WebGPU para ejecutar compute shaders.');
  }

  // THREE.JS MENTAL MODEL: scene + camera + renderer ---------------------
  const scene = new THREE.Scene();
  scene.background = null;

  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 100);
  camera.position.set(0, 0, 11);

  const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  mount.appendChild(renderer.domElement);
  await renderer.init();

  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true;
  orbit.target.set(0, 0, 0);

  const params = createParameters();
  const simulation = createSimulation({ renderer, scene, params, count: PARTICLE_COUNT });

  // LAB HELPERS -----------------------------------------------------------
  const attractorHelper = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 16, 12),
    new THREE.MeshBasicMaterial({ color: '#ffffff' })
  );
  scene.add(attractorHelper);
  const axes = new THREE.AxesHelper(1.5);
  scene.add(axes);

  // POINTER -> WORLD POSITION --------------------------------------------
  // This is a useful camera concept: screen coordinates are not world coords.
  const pointerNdc = new THREE.Vector2();
  const raycaster = new THREE.Raycaster();
  const interactionPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const hit = new THREE.Vector3();

  addEventListener('pointermove', (event) => {
    pointerNdc.x = (event.clientX / innerWidth) * 2 - 1;
    pointerNdc.y = -(event.clientY / innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);
    if (raycaster.ray.intersectPlane(interactionPlane, hit)) {
      params.attractor.value.copy(hit);
      attractorHelper.position.copy(hit);
    }
  });

  let paused = true;
  let lHeld = false;
  let lStartedAt = 0;
  let nextMiniExplosionAt = 0;
  let largeExplosionTriggered = false;
  let explosionFrames = 0;
  let mode = 'LAB';
  let panel;
  let savedRadialStrength = params.radialStrength.value;
  let savedRadialEnabled = params.radialEnabled.value;

  const applyPreset = (id) => {
    params.windEnabled.value = 0;
    params.radialEnabled.value = 0;
    params.vortexEnabled.value = 0;
    params.dragEnabled.value = 0;
    params.wind.value.set(0, 0, 0);
    params.initialSpeed.value = 0;

    if (id === 'inertia') {
      params.initialSpeed.value = 0.8;
    } else if (id === 'wind') {
      params.windEnabled.value = 1;
      params.wind.value.set(1.5, 0, 0);
    } else if (id === 'attract') {
      params.radialEnabled.value = 1;
      params.radialStrength.value = 3.0;
    } else if (id === 'repel') {
      params.radialEnabled.value = 1;
      params.radialStrength.value = -3.0;
    } else if (id === 'vortex') {
      params.radialEnabled.value = 1;
      params.radialStrength.value = 1.0;
      params.vortexEnabled.value = 1;
      params.vortexStrength.value = 3.0;
      params.dragEnabled.value = 1;
      params.dragCoefficient.value = 0.08;
    }
    simulation.reset();
    panel?.refresh();
  };

  const setMode = (next) => {
    mode = next;
    const lab = mode === 'LAB';
    panel.setVisible(lab);
    axes.visible = lab;
    attractorHelper.visible = lab;
    //orbit.enabled = lab;
    hud.innerHTML = lab
      ? '<strong>LAB</strong> · P: performance · R: reset · 1–5: pruebas · F: iniciar'
      //: '<strong>PERFORMANCE</strong> · P: lab · espacio: invertir radial · puntero: atractor';
      : '';
  };

  panel = createLabPanel({
    params,
    onReset: () => simulation.reset(),
    onPreset: applyPreset,
    onModeChange: () => setMode(mode === 'LAB' ? 'PERFORMANCE' : 'LAB'),
    onPauseChange: () => paused = !paused
  });

  const hud = document.createElement('div');
  hud.className = 'hud';
  document.body.append(hud);
  setMode('LAB');

  // BASELINE LIVE INSTRUMENT MAPPING -------------------------------------
  // Students are expected to redesign this mapping for their own instrument.
  addEventListener('keydown', (event) => {
  const handledKeys = [
    'KeyP', 'KeyR', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5',
    'Space', 'ArrowUp', 'ArrowDown',
    'KeyA', 'KeyD', 'KeyU', 'KeyI', 'KeyJ', 'KeyK', 'KeyN', 'KeyM',
    'KeyC', 'KeyB', 'KeyL', 'KeyF'
  ];
  const continuousKeys = [
    'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'KeyU', 'KeyI',
    'KeyJ', 'KeyK', 'KeyN', 'KeyM'
  ];

  if (event.repeat && !continuousKeys.includes(event.code)) return;

  // Si la tecla es una de las nuestras, bloqueamos el comportamiento nativo
  // del elemento que tenga el foco (slider, checkbox o botón del panel).
  if (handledKeys.includes(event.code)) {
    event.preventDefault();
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
  }

  if (event.code === 'KeyP') setMode(mode === 'LAB' ? 'PERFORMANCE' : 'LAB');
  if (event.code === 'KeyR') simulation.reset();
  if (event.code === 'Digit1') applyPreset('inertia');
  if (event.code === 'Digit2') applyPreset('wind');
  if (event.code === 'Digit3') applyPreset('attract');
  if (event.code === 'Digit4') applyPreset('repel');
  if (event.code === 'Digit5') applyPreset('vortex');

  if (event.code === 'Space') {
    savedRadialStrength = params.radialStrength.value;
    savedRadialEnabled = params.radialEnabled.value;
    params.radialEnabled.value = 1;
    params.radialStrength.value = -(savedRadialStrength || 2.0);
  }

  if (event.code === 'ArrowUp') params.radialStrength.value += 0.1;
  if (event.code === 'ArrowDown') params.radialStrength.value -= 0.1;

  if (event.code === 'KeyA') params.wind.value.y -= 0.1;
  if (event.code === 'KeyD') params.wind.value.y += 0.1;

  if (event.code === 'KeyU') params.shapeMode.value = 0;
  if (event.code === 'KeyI') params.shapeMode.value = 1;
  if (event.code === 'KeyO') params.shapeMode.value = 2;

  if (event.code === 'KeyJ') params.vortexStrength.value = Math.max(-8, params.vortexStrength.value - 0.1);
  if (event.code === 'KeyK') params.vortexStrength.value = Math.min(8, params.vortexStrength.value + 0.1);

  if (event.code === 'KeyN') params.particleSize.value = Math.max(0.005, params.particleSize.value - 0.002);
  if (event.code === 'KeyM') params.particleSize.value = Math.min(0.1, params.particleSize.value + 0.002);

  if (event.code === 'KeyC') params.radialEnabled.value = params.radialEnabled.value ? 0 : 1;
  if (event.code === 'KeyB') params.vortexEnabled.value = params.vortexEnabled.value ? 0 : 1;

  if (event.code === 'KeyL') {
    lHeld = true;
    lStartedAt = performance.now();
    nextMiniExplosionAt = lStartedAt;
    largeExplosionTriggered = false;
  }
  if (event.code === 'KeyF') paused = !paused;

  panel?.refresh();
});

addEventListener('keyup', (event) => {
  if (event.code === 'KeyL') lHeld = false;
  if (event.code === 'Space') {
    params.radialEnabled.value = savedRadialEnabled;
    params.radialStrength.value = savedRadialStrength;
  }
});

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  simulation.reset();

  // FRAME LOOP ------------------------------------------------------------
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    params.astralTime.value = now * 0.001;
    if (lHeld) {
      const heldMilliseconds = now - lStartedAt;
      if (heldMilliseconds >= 3000 && !largeExplosionTriggered) {
        params.explosionRadius.value = 4.5;
        params.explosionStrength.value = 28;
        params.explosionActive.value = 1;
        explosionFrames = 24;
        largeExplosionTriggered = true;
      } else if (heldMilliseconds < 3000 && now >= nextMiniExplosionAt) {
        params.explosionRadius.value = 0.7;
        params.explosionStrength.value = 16;
        params.explosionActive.value = 1;
        explosionFrames = 10;
        nextMiniExplosionAt = now + 320;
      }
    }
    if (explosionFrames > 0) {
      explosionFrames -= 1;
      if (explosionFrames === 0) params.explosionActive.value = 0;
    }
    if (!paused || params.motionBlend.value > 0 || explosionFrames > 0) {
      params.motionBlend.value = paused
        ? Math.max(0, params.motionBlend.value - 0.012)
        : Math.min(1, params.motionBlend.value + 0.012);
      simulation.stepSimulation();
    }
    orbit.update();
    renderer.render(scene, camera);
  });
}

main().catch((error) => {
  console.error(error);
  const pre = document.createElement('pre');
  pre.style.cssText = 'position:fixed;inset:16px;white-space:pre-wrap;color:#fff;z-index:50';
  pre.textContent = String(error?.stack || error);
  document.body.append(pre);
});
