import assert from 'node:assert/strict';
import { test } from 'node:test';
import { solarAngle } from '../src/sky.js';
import { CHUNK_LENGTH, DEFAULT_SEED, MAX_SPEED, ROAD_HALF_WIDTH, createRoute } from '../src/route.js';
import { VERGE_LIMIT, advanceAutopilot, advanceDrive, createBodyHeave, createDrive, fitWheelPlane,
  selectGear, suspensionTravel, vehicleHeights, vehiclePosition } from '../src/driving.js';

test('seeded road sampling is stable across chunk boundaries and visit order', () => {
  const route = createRoute(DEFAULT_SEED);
  const other = createRoute(DEFAULT_SEED);
  const boundaries = [CHUNK_LENGTH, CHUNK_LENGTH * 2, CHUNK_LENGTH * 17];
  other.sample(26000);
  for (const boundary of boundaries) {
    const before = route.sample(boundary - 0.1);
    const after = route.sample(boundary + 0.1);
    assert.ok(Math.abs(Math.hypot(after.x - before.x, after.z - before.z) - 0.2) < 1e-5);
    assert.deepEqual(other.sample(boundary + 0.1), after);
  }
  assert.notEqual(createRoute('another drive').sample(9000).x, route.sample(9000).x);
});

test('the route has true straights, large-radius curves, and metric length', () => {
  const route = createRoute(DEFAULT_SEED);
  assert.deepEqual(route.sample(120), { x: 0, z: 120, heading: 0 });
  assert.ok(Math.abs(route.headingAt(1000)) > 0.15);
  assert.equal(route.headingAt(4000), 0);

  let length = 0;
  let previous = route.sample(0);
  for (let distance = 2; distance <= 24000; distance += 2) {
    const pose = route.sample(distance);
    assert.ok(pose.z > previous.z);
    const curvature = Math.abs(pose.heading - previous.heading) / 2;
    const serpent = route.biomeAt(distance - 1).cover.serpent;
    assert.ok(curvature <= (serpent > 0 ? 1 / 180 : 1 / 1690));
    length += Math.hypot(pose.x - previous.x, pose.z - previous.z);
    previous = pose;
  }
  assert.ok(Math.abs(length - 24000) < 1e-5);
});

test('forest is the dominant biome and roadside properties blend at transitions', () => {
  const route = createRoute(DEFAULT_SEED);
  const counts = { forest: 0, meadow: 0, highland: 0 };
  for (let index = 0; index < 240; index++) counts[route.biomeAt(index * 3200 + 1600).key]++;
  assert.ok(counts.forest > counts.meadow + counts.highland);
  assert.ok(counts.highland > 0);
  assert.equal(route.biomeAt(3199).key, 'forest');
  assert.equal(route.biomeAt(3201).key, 'meadow');
  assert.ok(Math.abs(route.biomeAt(3199).trees - route.biomeAt(3201).trees) < 0.01);
});

test('the car brakes to a stop and only changes direction when moving', () => {
  const route = createRoute(DEFAULT_SEED);
  const drive = createDrive(route);
  const dt = 1 / 60;
  for (let frame = 0; frame < 30; frame++) {
    advanceDrive(drive, route, { gas: false, brake: false, steer: 1 }, dt);
  }
  assert.ok(drive.steering > 0);
  assert.equal(drive.yaw, 0);
  const start = vehiclePosition(drive);
  for (let frame = 0; frame < 110; frame++) {
    advanceDrive(drive, route, { gas: true, brake: false, steer: 1 }, dt);
  }
  const turned = vehiclePosition(drive);
  assert.ok(drive.speed > 5);
  assert.ok(drive.yaw > 0.3);
  assert.ok(turned.x > start.x + 2);
  assert.ok(turned.z > start.z + 2);
  for (let frame = 0; frame < 180; frame++) {
    advanceDrive(drive, route, { gas: false, brake: true, steer: 0 }, dt);
  }
  assert.equal(drive.speed, 0);
});

test('terrain varies in elevation and free steering reaches the wider verge', () => {
  const route = createRoute(DEFAULT_SEED);
  const drive = createDrive(route);
  const { rear, front } = vehicleHeights(drive, route);
  assert.ok(front > rear);
  assert.ok(Math.abs(route.heightAt(600, 0) - route.heightAt(0, 0)) > 5);
  drive.yaw = Math.PI / 2;
  for (let frame = 0; frame < 300; frame++) {
    advanceDrive(drive, route, { gas: true, brake: false, steer: 0 }, 1 / 60);
  }
  assert.equal(drive.yaw, Math.PI / 2);
  assert.ok(Math.abs(vehiclePosition(drive).x - VERGE_LIMIT) < 1e-6);
  assert.ok(drive.speed < 0.01);
});

test('autopilot returns to the right lane and holds 375 km/h through bends', () => {
  const route = createRoute(DEFAULT_SEED);
  const drive = createDrive(route);
  drive.x = drive.offset = -10;
  const dt = 1 / 60;
  for (let frame = 0; frame < 3900; frame++) {
    advanceAutopilot(drive, route, dt);
    const { x, z } = vehiclePosition(drive);
    assert.ok(Math.abs(route.locate(x, z, drive.distance).offset - drive.offset) < 1e-6);
    if (frame > 1200) {
      assert.equal(drive.speed, MAX_SPEED);
      assert.ok(Math.abs(drive.offset) < ROAD_HALF_WIDTH);
    }
  }
  assert.equal(Math.round(drive.speed * 3.6), 375);
  assert.ok(drive.distance > 5000);
});

test('reverse brakes first and drives the wheels backward after stopping', () => {
  const route = createRoute(DEFAULT_SEED);
  const drive = createDrive(route);
  const dt = 1 / 60;
  for (let frame = 0; frame < 75; frame++) {
    advanceDrive(drive, route, { steer: 0, gas: true, brake: false }, dt);
  }
  const forward = drive.wheelTravel;
  advanceDrive(drive, route, { steer: 0, gas: false, brake: false, reverse: true }, dt);
  assert.ok(drive.speed > 0);
  for (let frame = 0; frame < 240; frame++) {
    advanceDrive(drive, route, { steer: 0, gas: false, brake: false, reverse: true }, dt);
  }
  assert.ok(drive.speed < 0);
  assert.ok(drive.wheelTravel < forward);
  for (let frame = 0; frame < 90; frame++) {
    advanceDrive(drive, route, { steer: 0, gas: false, brake: true }, dt);
  }
  assert.ok(drive.speed === 0);
});

test('automatic gearbox selects all six gears, downshifts with hysteresis and reports reverse', () => {
  let gear = 1;
  const gears = [0, 49, 95, 150, 220, 298].map((speed) => gear = selectGear(speed / 3.6, gear));
  assert.deepEqual(gears, [1, 2, 3, 4, 5, 6]);
  assert.equal(selectGear(289 / 3.6, 6), 6);
  assert.equal(selectGear(280 / 3.6, 6), 5);
  assert.equal(selectGear(-1, 1), 0);
  assert.equal(selectGear(0, 0), 1);
});

test('roadside sites are repeatable, grade their building footprints and preserve the road', () => {
  const route = createRoute(DEFAULT_SEED);
  const replay = createRoute(DEFAULT_SEED);
  const models = new Set();
  for (let index = 0; index < 96; index++) {
    const sites = route.sitesAt(index);
    assert.deepEqual(sites, replay.sitesAt(index));
    for (const site of sites) {
      models.add(site.model);
      assert.ok(site.distance - site.halfLength - 10 > index * CHUNK_LENGTH);
      assert.ok(site.distance + site.halfLength + 10 < (index + 1) * CHUNK_LENGTH);
      const side = Math.sign(site.offset);
      const inner = site.paved ? 6 : site.inner;
      for (const offset of [inner, Math.abs(site.offset), site.outer]) {
        assert.ok(Math.abs(route.heightAt(site.distance, side * offset) - site.height) < 1e-8);
      }
      if (site.paved) assert.equal(site.inner, ROAD_HALF_WIDTH);
      else assert.ok(site.inner > 50);
    }
  }
  assert.equal(models.size, 5);
});

test('coast, desert and serpentine terrain blend and keep roadside approaches level', () => {
  const route = createRoute(DEFAULT_SEED);
  assert.equal(route.biomeAt(8000).key, 'desert');
  assert.equal(route.biomeAt(11200).key, 'coast');
  assert.equal(route.biomeAt(14400).key, 'serpent');
  assert.ok(route.heightAt(11200, 14) < 0);
  assert.ok(route.heightAt(11200, 8) > 0);
  assert.ok(route.heightAt(11200, 0) > 5);
  assert.ok(route.heightAt(14400, -60) - route.heightAt(14400, 60) > 44);
  for (const distance of [6400, 9600, 12800, 16000]) {
    for (const offset of [-20, 0, 45]) {
      assert.ok(Math.abs(route.heightAt(distance + 0.01, offset) - route.heightAt(distance - 0.01, offset)) < 0.2);
    }
  }
  for (let index = 0; index < 96; index++) {
    for (const site of route.sitesAt(index).filter((site) => site.paved)) {
      for (const offset of [-ROAD_HALF_WIDTH, 0, ROAD_HALF_WIDTH]) {
        for (const along of [-site.halfLength, 0, site.halfLength]) {
          assert.ok(Math.abs(route.heightAt(site.distance + along, offset) - site.height) < 1e-8);
        }
      }
    }
  }
});

test('body pitch and roll follow four tire contacts without moving the contact points', () => {
  const points = [
    { side: -0.8, axle: -1.4, height: 1.2 },
    { side: 0.8, axle: -1.4, height: 1.6 },
    { side: -0.8, axle: 1.4, height: 1.8 },
    { side: 0.8, axle: 1.4, height: 2.2 },
  ];
  const pose = fitWheelPlane(points, 0, 0);
  assert.ok(Math.abs(pose.height - 1.7) < 1e-8);
  assert.ok(Math.abs(Math.tan(pose.pitch) + 0.6 / 2.8) < 1e-8);
  assert.ok(Math.abs(Math.tan(pose.roll) - 0.4 / 1.6) < 1e-8);
});

test('roadside approaches meet flat lots without a sharp change in grade', () => {
  const route = createRoute(DEFAULT_SEED);
  for (let index = 0; index < 96; index++) {
    for (const site of route.sitesAt(index).filter((site) => site.paved)) {
      assert.equal(site.approach, 240);
      assert.ok(route.approachesAt(index - 1).includes(site));
      assert.ok(route.approachesAt(index + 1).includes(site));
      for (let delta = -site.halfLength - site.approach; delta <= site.halfLength + site.approach; delta++) {
        const d = site.distance + delta;
        const changeInGrade = route.heightAt(d + 1, 0) - 2 * route.heightAt(d, 0) + route.heightAt(d - 1, 0);
        assert.ok(Math.abs(changeInGrade) < 0.012);
      }
    }
  }
});

test('uphill grades stay gentler over multiple biomes and overlapping approaches', () => {
  for (const seed of [DEFAULT_SEED, 'another drive', 'test slope']) {
    const route = createRoute(seed);
    for (let distance = 0; distance <= 80000; distance += 4) {
      for (const offset of [-2, 2]) {
        const climb = route.heightAt(distance + 1, offset) - route.heightAt(distance - 1, offset);
        assert.ok(climb <= 0.32, `${seed} at ${distance} m: ${climb / 2}`);
      }
    }
  }
});

test('the sun stays above the horizon for ten minutes and below it for four', () => {
  assert.equal(solarAngle(0), 0);
  assert.equal(solarAngle(300), Math.PI / 2);
  assert.equal(solarAngle(600), Math.PI);
  assert.equal(solarAngle(720), Math.PI * 1.5);
  assert.equal(solarAngle(840), 0);
});

test('manual steering can match the sharpest serpentine bend at top speed', () => {
  const route = createRoute(DEFAULT_SEED);
  let distance = 13500;
  let curvature = 0;
  for (let d = 13080; d < 15720; d += 2) {
    const candidate = (route.headingAt(d + 1) - route.headingAt(d - 1)) / 2;
    if (Math.abs(candidate) > Math.abs(curvature)) {
      distance = d;
      curvature = candidate;
    }
  }
  const pose = route.sample(distance);
  const drive = { ...createDrive(route), ...pose, distance, offset: 0, speed: MAX_SPEED,
    x: pose.x - 1.42 * Math.sin(pose.heading), z: pose.z - 1.42 * Math.cos(pose.heading), yaw: pose.heading };
  const before = drive.yaw;
  for (let frame = 0; frame < 12; frame++) {
    advanceDrive(drive, route, { gas: true, brake: false, steer: Math.sign(curvature) }, 1 / 60);
  }
  assert.ok(Math.abs(drive.yaw - before) / 0.2 >= Math.abs(curvature) * MAX_SPEED);
});

test('suspension compensates for chassis tilt without exceeding the wheel arches', () => {
  assert.ok(Math.abs(suspensionTravel(0.04, 0.8) - 0.05) < 1e-8);
  assert.ok(Math.abs(suspensionTravel(-0.08, 0.8) + 0.10) < 1e-8);
  assert.equal(suspensionTravel(0.4, 0.8), 0.10);
  assert.equal(suspensionTravel(-0.4, 0.8), -0.14);
});

test('the suspension compresses in dips, unloads over crests and settles on level ground', () => {
  function crossSlope(speed, curvature) {
    const bodyHeave = createBodyHeave();
    let pitch = curvature > 0 ? 0.04 : -0.04;
    let height = bodyHeave(0, 0, pitch, 0);
    for (let frame = 1; frame <= 48; frame++) {
      pitch -= curvature * speed / 60;
      height = bodyHeave(speed, 0, pitch, 1 / 60);
    }
    const onSlope = height;
    for (let frame = 0; frame < 60; frame++) height = bodyHeave(speed, 0, pitch, 1 / 60);
    assert.ok(Math.abs(height) < 0.001);
    return onSlope;
  }
  const fastDip = crossSlope(MAX_SPEED, 0.00028);
  const slowDip = crossSlope(MAX_SPEED / 2, 0.00028);
  const crest = crossSlope(MAX_SPEED, -0.00028);
  const slowCrest = crossSlope(MAX_SPEED / 2, -0.00028);
  assert.ok(fastDip < -0.025 && fastDip > -0.05);
  assert.ok(slowDip < -0.005 && slowDip > fastDip);
  assert.ok(crest > 0.025 && crest < 0.042);
  assert.ok(slowCrest > 0 && slowCrest < crest / 2);
});
