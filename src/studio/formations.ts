import * as THREE from 'three';
import type { ParticleFormation } from '../types/studio';

const COLOR_CYAN = new THREE.Color('#06b6d4');
const COLOR_BLUE = new THREE.Color('#2563eb');
const COLOR_PURPLE = new THREE.Color('#8b5cf6');
const COLOR_ROSE = new THREE.Color('#ec4899');
const _tmpColor = new THREE.Color();

/**
 * Deterministic-feeling pseudo-random helper so formation morphs remain crisp & uniform.
 */
function seeded(i: number, salt: number): number {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Computes target positions & RGB vertex colors for all 7 Particle Art formations.
 * Writes directly into pre-allocated Float32Arrays to avoid per-morph GC spikes.
 */
export function fillParticleFormation(
  formation: ParticleFormation,
  count: number,
  outPositions: Float32Array,
  outColors: Float32Array
): void {
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const t = i / Math.max(1, count - 1);
    let x = 0;
    let y = 0;
    let z = 0;

    switch (formation) {
      case 'sphere': {
        const yNorm = 1 - t * 2;
        const rSlice = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
        const theta = goldenAngle * i;
        const radius = 2.65 + (seeded(i, 1) - 0.5) * 0.28;
        x = Math.cos(theta) * rSlice * radius;
        y = yNorm * radius;
        z = Math.sin(theta) * rSlice * radius;
        _tmpColor.copy(COLOR_CYAN).lerp(COLOR_PURPLE, (yNorm + 1) * 0.5);
        break;
      }

      case 'waves': {
        const side = Math.ceil(Math.sqrt(count));
        const gx = (i % side) / Math.max(1, side - 1) - 0.5;
        const gz = Math.floor(i / side) / Math.max(1, side - 1) - 0.5;
        x = gx * 9.5;
        z = gz * 9.5;
        const dist = Math.hypot(x, z);
        y = Math.sin(dist * 1.4) * 0.9 + Math.cos(x * 0.8) * 0.35;
        _tmpColor.copy(COLOR_BLUE).lerp(COLOR_CYAN, Math.min(1, dist / 6.2));
        break;
      }

      case 'explosion': {
        const u = seeded(i, 2) * 2 - 1;
        const phi = seeded(i, 3) * Math.PI * 2;
        const rad = 1.2 + Math.pow(seeded(i, 4), 0.55) * 4.9;
        const sq = Math.sqrt(Math.max(0, 1 - u * u));
        x = rad * sq * Math.cos(phi);
        y = rad * u;
        z = rad * sq * Math.sin(phi);
        _tmpColor.copy(COLOR_ROSE).lerp(COLOR_CYAN, Math.min(1, (rad - 1.2) / 4.8));
        break;
      }

      case 'galaxy': {
        const branches = 4;
        const branch = i % branches;
        const radius = Math.pow(seeded(i, 5), 0.72) * 5.2;
        const spin = radius * 1.35;
        const angle = (branch / branches) * Math.PI * 2 + spin;
        const spread = (seeded(i, 6) - 0.5) * 0.45 * (0.3 + radius * 0.25);
        x = Math.cos(angle) * radius + spread;
        y = (seeded(i, 7) - 0.5) * (0.85 * Math.exp(-radius * 0.45) + 0.12);
        z = Math.sin(angle) * radius + (seeded(i, 8) - 0.5) * 0.45 * (0.3 + radius * 0.25);
        _tmpColor.copy(COLOR_CYAN).lerp(COLOR_PURPLE, Math.min(1, radius / 5.0));
        break;
      }

      case 'heart': {
        const a = t * Math.PI * 2;
        const fill = 0.65 + 0.35 * Math.sqrt(seeded(i, 9));
        const hx = 16 * Math.pow(Math.sin(a), 3);
        const hy =
          13 * Math.cos(a) -
          5 * Math.cos(2 * a) -
          2 * Math.cos(3 * a) -
          Math.cos(4 * a);
        const depth = (seeded(i, 10) - 0.5) * 1.45 * fill;
        x = hx * 0.19 * fill;
        y = (hy + 2.0) * 0.19 * fill;
        z = depth;
        _tmpColor.copy(COLOR_ROSE).lerp(COLOR_PURPLE, t);
        break;
      }

      case 'spiral': {
        const turns = 6.5;
        const a = t * Math.PI * 2 * turns;
        const r = 0.35 + t * 3.85;
        const jitter = (seeded(i, 11) - 0.5) * 0.18;
        x = Math.cos(a) * r + jitter;
        y = (t - 0.5) * 5.2 + (seeded(i, 12) - 0.5) * 0.18;
        z = Math.sin(a) * r + (seeded(i, 13) - 0.5) * 0.18;
        _tmpColor.copy(COLOR_BLUE).lerp(COLOR_ROSE, t);
        break;
      }

      case 'dna': {
        const strand = i % 10 < 2 ? 2 : i % 2; // 0 & 1 = double helix, 2 = cross rungs
        const h = (t - 0.5) * 6.4;
        const theta = t * Math.PI * 6;
        const rad = 1.65;
        if (strand === 2) {
          const bridge = (seeded(i, 14) - 0.5) * 2;
          x = Math.cos(theta) * rad * bridge;
          z = Math.sin(theta) * rad * bridge;
          y = h + (seeded(i, 15) - 0.5) * 0.08;
          _tmpColor.copy(COLOR_PURPLE);
        } else {
          const offset = strand === 0 ? 0 : Math.PI;
          const tube = (seeded(i, 16) - 0.5) * 0.22;
          x = Math.cos(theta + offset) * rad + tube;
          z = Math.sin(theta + offset) * rad + (seeded(i, 17) - 0.5) * 0.22;
          y = h + (seeded(i, 18) - 0.5) * 0.12;
          _tmpColor.copy(strand === 0 ? COLOR_CYAN : COLOR_BLUE);
        }
        break;
      }
    }

    outPositions[i3] = x;
    outPositions[i3 + 1] = y;
    outPositions[i3 + 2] = z;

    outColors[i3] = _tmpColor.r;
    outColors[i3 + 1] = _tmpColor.g;
    outColors[i3 + 2] = _tmpColor.b;
  }
}
