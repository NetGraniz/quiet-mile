import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHUNK_LENGTH, DEFAULT_SEED, MAX_SPEED, ROAD_HALF_WIDTH, createRoute } from '../src/route.js';
import { VERGE_LIMIT, advanceAutopilot, advanceDrive, createDrive, selectGear, vehicleHeights, vehiclePosition } from '../src/driving.js';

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
    assert.ok(Math.abs(pose.heading - previous.heading) / 2 <= 1 / 1690);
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
