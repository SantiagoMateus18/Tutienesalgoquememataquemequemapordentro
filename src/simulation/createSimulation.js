import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  color,
  cos,
  hash,
  instanceIndex,
  instancedArray,
  max,
  mix,
  mod,
  step,
  sin,
  uint,
  uv,
  vec3,
  vec4
} from 'three/tsl';

export function createSimulation({ renderer, scene, params, count = 131072 }) {
  // STATE -----------------------------------------------------------------
  // Each particle owns position and velocity. The arrays live in GPU storage.
  const positionBuffer = instancedArray(count, 'vec3');
  const velocityBuffer = instancedArray(count, 'vec3');

  // INITIALIZATION --------------------------------------------------------
  // A compute pass writes the initial state for every particle in parallel.
  const initParticles = Fn(() => {
    const i = instanceIndex;
    const p = positionBuffer.element(i);
    const v = velocityBuffer.element(i);

    const r4 = hash(i.add(uint(53)));
    const r5 = hash(i.add(uint(71)));
    const r6 = hash(i.add(uint(89)));

    const r1 = hash(i.add(uint(11)));
    const r2 = hash(i.add(uint(23)));
    const r3 = hash(i.add(uint(37)));

    const arm = r1.mul(10.0).floor();
    const armAngle = arm.mul(0.6283185);
    const radius = r2.sqrt().mul(params.boundsSize.mul(0.46));
    const wave = sin(radius.mul(2.4).add(r3.mul(6.283185))).mul(0.22);
    p.assign(vec3(
      cos(armAngle).mul(radius),
      sin(armAngle).mul(radius),
      wave.add(r3.sub(0.5).mul(0.45))
    ));
    v.assign(vec3(r4, r5, r6).sub(0.5).mul(params.initialSpeed));
  })().compute(count).setName('Initialize Particles');

  // UPDATE / COMPUTE SHADER ----------------------------------------------
  // This is the conceptual heart of the project:
  // state -> forces -> acceleration -> velocity -> position.
  const updateParticles = Fn(() => {
    const p = positionBuffer.element(instanceIndex);
    const v = velocityBuffer.element(instanceIndex);
    const r1 = hash(instanceIndex.add(uint(11)));
    const r2 = hash(instanceIndex.add(uint(23)));
    const r3 = hash(instanceIndex.add(uint(37)));

    const dt = params.dt.mul(params.timeScale).mul(params.motionBlend);
    const force = vec3(0.0).toVar();

    // Smoothly ramp velocity with the global start/stop control.
    v.mulAssign(params.motionBlend);

    // 1) CONSTANT / WIND FORCE
    force.addAssign(params.wind.mul(params.windEnabled));

    // 2) RADIAL FORCE (positive = attraction, negative = repulsion)
    const toAttractor = params.attractor.sub(p);
    const distance = max(toAttractor.length(), params.softening);
    const radialDirection = toAttractor.div(distance);
    const radialForce = radialDirection
      .mul(params.radialStrength)
      .div(distance.pow(2))
      .mul(params.radialEnabled);
    force.addAssign(radialForce);

    // 3) VORTEX FORCE: tangent to the radial direction around Z.
    const zAxis = vec3(0.0, 0.0, 1.0);
    const tangent = zAxis.cross(radialDirection);
    force.addAssign(tangent.mul(params.vortexStrength).mul(params.vortexEnabled));

    // 4) LINEAR DRAG: F = -c v
    force.addAssign(v.mul(params.dragCoefficient).mul(params.dragEnabled).mul(-1.0));

    // L creates a short radial impulse around the cursor attractor.
    const fromExplosion = p.sub(params.attractor);
    const explosionDistance = max(fromExplosion.length(), params.softening);
    const explosionDirection = fromExplosion.div(explosionDistance);
    const explosionSafeRadius = max(params.explosionRadius, params.softening);
    const explosionFalloff = params.explosionRadius
      .sub(explosionDistance)
      .div(explosionSafeRadius)
      .clamp(0.0, 1.0);
    const explosionForce = explosionDirection
      .mul(params.explosionStrength)
      .mul(explosionFalloff)
      .mul(params.explosionActive);
    const arm = r1.mul(10.0).floor();
    const baseAngle = arm.mul(0.6283185).add(r2.mul(0.18));
    const baseRadius = r2.sqrt().mul(params.boundsSize.mul(0.44));
    const rotatingAngle = baseAngle.add(params.astralTime.mul(0.9));
    const pulseRadius = baseRadius.mul(
      sin(params.astralTime.mul(2.2).add(r3.mul(6.283185)).abs()).mul(0.7).add(0.25)
    );
    const shurikenAngle = baseAngle.add(r3.sub(0.5).mul(0.24));
    const shurikenRadius = baseRadius.mul(
      sin(r2.mul(31.0).add(params.astralTime.mul(0.35)).abs().mul(0.55).add(0.45)
    ));
    const astralTarget = vec3(
      cos(rotatingAngle).mul(baseRadius),
      sin(rotatingAngle).mul(baseRadius),
      sin(baseRadius.mul(2.4)).mul(0.35)
    ).toVar();
    If(params.shapeMode.equal(1.0), () => astralTarget.assign(vec3(
      cos(baseAngle).mul(pulseRadius),
      sin(baseAngle).mul(pulseRadius),
      r3.sub(0.5).mul(pulseRadius)
    )));
    If(params.shapeMode.equal(2.0), () => astralTarget.assign(params.attractor.add(vec3(
      cos(shurikenAngle).mul(shurikenRadius),
      sin(shurikenAngle).mul(shurikenRadius),
      sin(shurikenAngle.mul(3.0)).mul(0.28)
    ))));
    p.addAssign(astralTarget.sub(p).mul(0.035));
    v.addAssign(explosionForce.mul(params.dt));

    // INTEGRATION ---------------------------------------------------------
    // Unit mass: a = F. Semi-implicit Euler: update v, then p.
    v.addAssign(force.mul(dt));

    const speed = v.length();
    If(speed.greaterThan(params.maxSpeed), () => {
      v.assign(v.normalize().mul(params.maxSpeed));
    });

    p.addAssign(v.mul(dt));

    // Periodic boundary conditions: particles leaving one side re-enter.
    const half = params.boundsSize.mul(0.5);
    p.assign(mod(p.add(half), params.boundsSize).sub(half));
  })().compute(count).setName('Update Particles');

  // RENDER ---------------------------------------------------------------
  // Rendering does not recompute the physics. It consumes the GPU state.
  const material = new THREE.SpriteNodeMaterial({
    blending: THREE.NormalBlending,
    depthWrite: false,
    transparent: true
  });

  material.positionNode = positionBuffer.toAttribute();
  material.scaleNode = params.particleSize;

  material.colorNode = Fn(() => {
    const speed = velocityBuffer.toAttribute().length();
    const t = speed.div(params.maxSpeed).clamp(0.0, 1.0);
    const slow = color('#6d28d9');
    const fast = color('#f0abfc');
    return vec4(mix(slow, fast, t), 1.0);
  })();

  // Circular sprite mask, avoiding visible square planes.
  material.opacityNode = step(uv().xy.sub(0.5).length(), 0.5);

  const geometry = new THREE.PlaneGeometry(1, 1);
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false;
  scene.add(mesh);

  function reset() {
    renderer.compute(initParticles);
  }

  function stepSimulation() {
    renderer.compute(updateParticles);
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
    scene.remove(mesh);
  }

  return {
    count,
    positionBuffer,
    velocityBuffer,
    reset,
    stepSimulation,
    dispose
  };
}
