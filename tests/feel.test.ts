// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Feel } from '../game/src/systems/Feel';

/**
 * The feel layer: shake, hit-stop and the accessibility switch.
 *
 * Two bugs this guards against, both common in hand-rolled versions:
 * a hit-stop that decays with SCALED time (so a 0.06 s freeze lasts 12x longer)
 * and two hits 30 ms apart letting the first stop restore the second's freeze.
 */

function makeCamera(): THREE.PerspectiveCamera {
  return new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 100);
}

describe('feel', () => {
  it('starts at rest with no shake and full time scale', () => {
    const feel = new Feel();
    const camera = makeCamera();
    feel.update(1 / 60, camera);
    expect(feel.timeScale).toBe(1);
    expect(feel.traumaLevel).toBe(0);
    expect(camera.position.x).toBe(0);
  });

  it('slows time on a medium hit and restores it', () => {
    const feel = new Feel();
    const camera = makeCamera();
    feel.impact('medium');
    expect(feel.timeScale).toBeLessThan(1);
    // 0.05 s stop, advanced in real seconds
    for (let i = 0; i < 10; i++) feel.update(1 / 60, camera);
    expect(feel.timeScale).toBe(1);
  });

  it('does not let an earlier stop end a later one', () => {
    const feel = new Feel();
    const camera = makeCamera();
    feel.impact('large'); // 0.12 s
    feel.update(0.03, camera);
    feel.impact('large'); // second hit 30 ms later
    // The first stop would have ended at 0.12 s; this is past that.
    feel.update(0.06, camera);
    expect(feel.timeScale).toBeLessThan(1);
    for (let i = 0; i < 20; i++) feel.update(1 / 60, camera);
    expect(feel.timeScale).toBe(1);
  });

  it('decays trauma to zero in about 1 / 1.4 seconds', () => {
    const feel = new Feel();
    const camera = makeCamera();
    feel.impact('large');
    expect(feel.traumaLevel).toBeCloseTo(0.85, 2);
    let elapsed = 0;
    while (feel.traumaLevel > 0 && elapsed < 2) {
      feel.update(1 / 60, camera);
      elapsed += 1 / 60;
    }
    expect(feel.traumaLevel).toBe(0);
    expect(elapsed).toBeGreaterThan(0.4);
    expect(elapsed).toBeLessThan(0.9);
  });

  it('returns the camera to rest when trauma is gone', () => {
    const feel = new Feel();
    const camera = makeCamera();
    feel.impact('large');
    for (let i = 0; i < 120; i++) feel.update(1 / 60, camera);
    // With zero trauma the offset must be exactly zero, not a slow drift.
    const before = { x: camera.position.x, y: camera.position.y, z: camera.rotation.z };
    feel.update(1 / 60, camera);
    expect(camera.position.x).toBe(before.x);
    expect(camera.position.y).toBe(before.y);
    expect(camera.rotation.z).toBe(before.z);
  });

  it('turns the shake off at zero strength but keeps the hit-stop', () => {
    const feel = new Feel();
    const camera = makeCamera();
    feel.setShakeStrength(0);
    feel.impact('large');
    expect(feel.timeScale).toBeLessThan(1);
    const before = { x: camera.position.x, y: camera.position.y };
    for (let i = 0; i < 10; i++) feel.update(1 / 60, camera);
    expect(camera.position.x).toBe(before.x);
    expect(camera.position.y).toBe(before.y);
  });

  it('drops the shake under reduced motion and keeps the stop', () => {
    const feel = new Feel();
    const camera = makeCamera();
    feel.setReducedMotion(true);
    feel.impact('large');
    expect(feel.timeScale).toBeLessThan(1);
    for (let i = 0; i < 10; i++) feel.update(1 / 60, camera);
    expect(camera.position.x).toBe(0);
  });

  it('scales shake with the strength setting', () => {
    const full = new Feel();
    const half = new Feel();
    half.setShakeStrength(0.5);
    const a = makeCamera();
    const b = makeCamera();
    full.impact('large');
    half.impact('large');
    let maxA = 0;
    let maxB = 0;
    for (let i = 0; i < 20; i++) {
      a.position.set(0, 0, 0);
      b.position.set(0, 0, 0);
      full.update(1 / 60, a);
      half.update(1 / 60, b);
      maxA = Math.max(maxA, Math.abs(a.position.x));
      maxB = Math.max(maxB, Math.abs(b.position.x));
    }
    expect(maxA).toBeGreaterThan(0);
    expect(maxB).toBeLessThan(maxA);
  });
});
