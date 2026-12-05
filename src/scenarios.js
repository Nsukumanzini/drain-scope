const defect = (id, at, angle, kind, type, severity, extent, confidence, span, obstruction = 0, cleanup = null) =>
  ({ id, at, angle, kind, type, severity, extent, confidence, span, obstruction, cleanup });

export const scenarios = {
  residence: {
    name: 'Student residence', code: '01', length: 17, radius: 1.02, bend: .75,
    pools: [{ start: 4.2, end: 6.8, depth: .10 }],
    defects: [
      defect('film', 7.9, -.35, 'grease', 'Suspected grease', 'Moderate', '0.65 m long · 30% obstructed', 'Suspected', .65, .30, 'brush'),
      defect('plug', 13.6, 0, 'grease', 'Grease blockage', 'Critical', '1.20 m long · 100% obstructed', 'High', 1.2, 1)
    ]
  },
  household: {
    name: 'Household', code: '02', length: 16, radius: .98, bend: -.73, pools: [],
    defects: [
      defect('object', 5.8, -.52, 'object', 'Debris / object', 'Moderate', '0.48 × 0.34 m · 18% obstructed', 'Unknown', .48, .18, 'gripper'),
      defect('joint', 11.2, .85, 'joint', 'Damaged joint', 'High', '0.32 m exposed seam', 'High', .32)
    ]
  },
  shopping: {
    name: 'Shopping centre', code: '03', length: 25, radius: 1.04, bend: .82,
    pools: [{ start: 5.1, end: 10.6, depth: .24 }, { start: 22.7, end: 25, depth: .62 }],
    defects: [
      defect('ingress', 8.2, .89, 'leak', 'Suspected burst', 'High', '0.28 m ingress opening', 'Suspected', .28),
      defect('grease', 13.5, -.38, 'grease', 'Suspected grease', 'Moderate', '0.80 m long · 34% obstructed', 'Suspected', .8, .34, 'brush'),
      defect('crack', 19.4, .68, 'crack', 'Wall crack', 'Moderate', '0.46 m visible length', 'High', .46)
    ]
  }
};

export const sensorRange = 3.4;
export const center = (s, d) => s.bend * Math.sin(d * .31) + .32 * Math.sin(d * .69);
export const slope = (s, d) => s.bend * .31 * Math.cos(d * .31) + .32 * .69 * Math.cos(d * .69);
// Integrate longitudinal Z against centreline arc length. Stations remain metres through bends.
const step = .025;
const firstStation = -4;
const stationTable = new WeakMap();
function stations(s) {
  if (!stationTable.has(s)) {
    const zero = Math.round(-firstStation / step);
    const count = Math.ceil((s.length + 4 - firstStation) / step);
    const values = new Float64Array(count + 1);
    const dz = z => 1 / Math.hypot(1, slope(s, z));
    for (const sign of [-1, 1]) {
      for (let i = zero + sign; i >= 0 && i <= count; i += sign) {
        const z = values[i - sign];
        values[i] = z + sign * step * dz(z + sign * .5 * step * dz(z));
      }
    }
    stationTable.set(s, values);
  }
  return stationTable.get(s);
}
export function entryAtZ(s, z) {
  const values = stations(s);
  let lo = 0, hi = values.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (values[mid] < z) lo = mid;
    else hi = mid;
  }
  return firstStation + step * (lo + (z - values[lo]) / (values[hi] - values[lo]));
}
export const section = (s, d, angle, radius = s.radius) => {
  const index = (d - firstStation) / step;
  const whole = Math.floor(index);
  const values = stations(s);
  const z = values[whole] + (values[whole + 1] - values[whole]) * (index - whole);
  const yaw = Math.atan(slope(s, z));
  const lateral = Math.sin(angle) * radius;
  return [center(s, z) + lateral * Math.cos(yaw), s.radius - Math.cos(angle) * radius, z - lateral * Math.sin(yaw)];
};
export const heading = (s, d) => Math.atan(slope(s, section(s, d, 0, 0)[2]));
export const target = (s, d) => section(s, d.at, d.angle, s.radius - (d.obstruction >= 1 ? .55 : d.obstruction ? .17 : .04));
export const poolAt = (scenario, distance) => scenario.pools.find(p => distance >= p.start && distance < p.end);

export function waterDepth(pool, distance) {
  const edge = Math.max(0, Math.min(1, (distance - pool.start) / .42, (pool.end - distance) / .55));
  return pool.depth * edge * edge * (3 - 2 * edge);
}
