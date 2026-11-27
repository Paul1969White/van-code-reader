// pids.js - pure SAE J1979 Mode 01 helpers. No DOM, no I/O, no dependencies.
// Input to every parser is the output of messages(): array of uppercase hex strings, no spaces, headers off.

const p = (name, unit, bytes, min, max, f) => ({ name, unit, bytes, min, max, f });
const pct = A => A * 100 / 255;
const w = (A, B) => 256 * A + B;

// Formulas follow the Wikipedia "OBD-II PIDs" table. kPa is converted to bar where that reads better.
export const PIDS = {
  '04': p('Engine load', '%', 1, 0, 100, pct),
  '05': p('Coolant temperature', '°C', 1, -40, 215, A => A - 40),
  '06': p('Short fuel trim, bank 1', '%', 1, -100, 99.2, A => A / 1.28 - 100),
  '07': p('Long fuel trim, bank 1', '%', 1, -100, 99.2, A => A / 1.28 - 100),
  '08': p('Short fuel trim, bank 2', '%', 1, -100, 99.2, A => A / 1.28 - 100),
  '09': p('Long fuel trim, bank 2', '%', 1, -100, 99.2, A => A / 1.28 - 100),
  '0A': p('Fuel pressure (gauge)', 'bar', 1, 0, 7.65, A => A * 3 / 100),
  '0B': p('Intake manifold pressure (MAP)', 'bar', 1, 0, 2.55, A => A / 100),
  '0C': p('Engine speed', 'rpm', 2, 0, 5000, (A, B) => w(A, B) / 4),
  '0D': p('Vehicle speed (OBD)', 'km/h', 1, 0, 255, A => A),
  '0E': p('Timing advance', '°', 1, -64, 63.5, A => A / 2 - 64),
  '0F': p('Intake air temperature', '°C', 1, -40, 215, A => A - 40),
  '10': p('Air flow (MAF)', 'g/s', 2, 0, 655.35, (A, B) => w(A, B) / 100),
  '11': p('Throttle position', '%', 1, 0, 100, pct),
  '1F': p('Run time since engine start', 's', 2, 0, 65535, w),
  '21': p('Distance with warning light on', 'km', 2, 0, 65535, w),
  '22': p('Fuel rail pressure (vs manifold)', 'bar', 2, 0, 52, (A, B) => 0.079 * w(A, B) / 100),
  '23': p('Fuel rail pressure', 'bar', 2, 0, 2500, (A, B) => w(A, B) / 10),
  '2C': p('Commanded EGR', '%', 1, 0, 100, pct),
  '2D': p('EGR error', '%', 1, -100, 99.2, A => A * 100 / 128 - 100),
  '2F': p('Fuel level', '%', 1, 0, 100, pct),
  '30': p('Warm-ups since codes cleared', '', 1, 0, 255, A => A),
  '31': p('Distance since codes cleared', 'km', 2, 0, 65535, w),
  '33': p('Barometric pressure', 'bar', 1, 0, 2.55, A => A / 100),
  '3C': p('Catalyst temperature B1S1', '°C', 2, -40, 6513.5, (A, B) => w(A, B) / 10 - 40),
  '3D': p('Catalyst temperature B2S1', '°C', 2, -40, 6513.5, (A, B) => w(A, B) / 10 - 40),
  '3E': p('Catalyst temperature B1S2', '°C', 2, -40, 6513.5, (A, B) => w(A, B) / 10 - 40),
  '3F': p('Catalyst temperature B2S2', '°C', 2, -40, 6513.5, (A, B) => w(A, B) / 10 - 40),
  '42': p('Control module voltage', 'V', 2, 0, 16, (A, B) => w(A, B) / 1000),
  '43': p('Absolute load', '%', 2, 0, 100, (A, B) => w(A, B) * 100 / 255),
  '45': p('Relative throttle position', '%', 1, 0, 100, pct),
  '46': p('Ambient temperature', '°C', 1, -40, 215, A => A - 40),
  '49': p('Accelerator pedal position D', '%', 1, 0, 100, pct),
  '4A': p('Accelerator pedal position E', '%', 1, 0, 100, pct),
  '4B': p('Accelerator pedal position F', '%', 1, 0, 100, pct),
  '4C': p('Commanded throttle actuator', '%', 1, 0, 100, pct),
  '4D': p('Time with warning light on', 'min', 2, 0, 65535, w),
  '4E': p('Time since codes cleared', 'min', 2, 0, 65535, w),
  '59': p('Fuel rail pressure (absolute)', 'bar', 2, 0, 6553.5, (A, B) => w(A, B) / 10),
  '5A': p('Relative accelerator pedal position', '%', 1, 0, 100, pct),
  '5C': p('Oil temperature', '°C', 1, -40, 210, A => A - 40),
  '5D': p('Fuel injection timing', '°', 2, -210, 301.99, (A, B) => w(A, B) / 128 - 210),
  '5E': p('Fuel rate', 'L/h', 2, 0, 3276.75, (A, B) => w(A, B) / 20),
  '61': p("Driver's demand torque", '%', 1, -125, 130, A => A - 125),
  '62': p('Actual engine torque', '%', 1, -125, 130, A => A - 125),
  '63': p('Engine reference torque', 'Nm', 2, 0, 65535, w),
};

export function decodeDtc(a, b) {
  return 'PCBU'[a >> 6] + ((a >> 4) & 3) + (a & 15).toString(16).toUpperCase() + b.toString(16).toUpperCase().padStart(2, '0');
}

const hex2 = n => n.toString(16).toUpperCase().padStart(2, '0');
const bytesOf = s => (s.match(/../g) || []).map(h => parseInt(h, 16));

// Bitmask replies to 0100/0120/0140/0160/0180 (mode 0x41) or 020000... (mode 0x42, frame byte after the PID).
export function parseSupported(msgs, mode = 0x41) {
  const set = new Set(), pre = hex2(mode);
  for (const m of msgs) {
    if (!m.startsWith(pre)) continue;
    const b = bytesOf(m.slice(2)), base = b[0], skip = mode === 0x42 ? 2 : 1;
    if (base === undefined || base % 32 || b.length < skip + 4) continue;
    for (let i = 0; i < 4; i++) for (let bit = 0; bit < 8; bit++)
      if (b[skip + i] & (0x80 >> bit)) set.add(hex2(base + i * 8 + bit + 1));
  }
  return set;
}

// One reply -> {PID: value}. Walks multi-PID replies, stops at an unknown PID or truncated data.
export function parseMode01(hex, mode = 0x41) {
  const out = {};
  if (typeof hex !== 'string' || !hex.startsWith(hex2(mode))) return out;
  const b = bytesOf(hex.slice(2));
  for (let i = 0; i < b.length;) {
    const id = hex2(b[i++]), def = PIDS[id];
    if (!def) break;
    if (mode === 0x42) i++; // frame byte
    if (i + def.bytes > b.length) break;
    out[id] = def.f(...b.slice(i, i + def.bytes));
    i += def.bytes;
  }
  return out;
}

const SPARK = ['Catalyst', 'Heated catalyst', 'Evaporative system', 'Secondary air', 'A/C refrigerant', 'O2 sensor', 'O2 sensor heater', 'EGR'];
const DIESEL = ['NMHC catalyst', 'NOx/SCR', null, 'Boost pressure', null, 'Exhaust gas sensor', 'Particulate filter', 'EGR/VVT'];
const COMMON = ['Misfire', 'Fuel system', 'Components'];

// 0101 replies. Several ECUs are ORed: supported if any supports, not ready if any is incomplete.
export function parseReadiness(msgs) {
  let mil = false, count = 0, diesel = false, seen = false;
  const mon = new Map(); // name -> not ready?
  const add = (name, supported, incomplete) => {
    if (supported) mon.set(name, !!mon.get(name) || incomplete);
  };
  for (const m of msgs) {
    if (!m.startsWith('4101') || m.length < 12) continue;
    const [, , A, B, C, D] = bytesOf(m.slice(0, 12));
    seen = true;
    mil = mil || !!(A & 0x80);
    count += A & 0x7f;
    const dsl = !!(B & 8);
    diesel = diesel || dsl;
    COMMON.forEach((n, i) => add(n, B & (1 << i), B & (0x10 << i)));
    (dsl ? DIESEL : SPARK).forEach((n, i) => n && add(n, C & (1 << i), D & (1 << i)));
  }
  if (!seen) return null;
  return { mil, count, diesel, monitors: [...mon].map(([name, nr]) => ({ name, state: nr ? 'not ready' : 'ready' })) };
}

// Replies to 020200: 42 02 <frame> AA BB. 0000 = nothing stored.
export function parseFreezeDtc(msgs) {
  for (const m of msgs) {
    if (!m.startsWith('4202') || m.length < 10) continue;
    const [a, b] = bytesOf(m.slice(6, 10));
    if (a || b) return decodeDtc(a, b);
  }
  return null;
}

// 0902 replies. CAN: 49 02 01 + 17 ASCII bytes. K-line: 49 02 <n> + 4 bytes per line, leading 00 padding.
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
export function parseVin(msgs) {
  const lines = msgs.filter(m => m.startsWith('4902') && m.length > 6).map(m => ({ n: parseInt(m.slice(4, 6), 16), d: bytesOf(m.slice(6)) }));
  const text = ls => String.fromCharCode(...ls.flatMap(l => l.d).filter(c => c));
  // all lines together (K-line), then each line alone (several ECUs answering on CAN)
  const tries = [[...lines].sort((x, y) => x.n - y.n), ...lines.map(l => [l])];
  for (const t of tries) if (VIN_RE.test(text(t))) return text(t);
  return null;
}

export function selfTest(eq) {
  const v = (hex, mode) => parseMode01(hex, mode);
  // PID formulas
  eq(v('410C1AF8'), { '0C': 1726 }, 'rpm (6904/4)');
  eq(v('41057B'), { '05': 83 }, 'coolant 0x7B-40');
  eq(v('410D3C'), { '0D': 60 }, 'speed');
  eq(v('410464'), { '04': 100 * 100 / 255 }, 'load 0x64');
  eq(v('4104FF'), { '04': 100 }, 'load FF');
  eq(v('410B64'), { '0B': 1 }, 'MAP 100 kPa = 1 bar');
  eq(v('410F3C'), { '0F': 20 }, 'IAT');
  eq(v('41100190'), { '10': 4 }, 'MAF 400/100');
  eq(v('411F0E10'), { '1F': 3600 }, 'run time');
  eq(v('41230BB8'), { '23': 300 }, 'diesel rail 3000*10 kPa = 300 bar');
  eq(v('412D80'), { '2D': 0 }, 'EGR error zero');
  eq(v('412DC0'), { '2D': 50 }, 'EGR error +50');
  eq(v('413365'), { '33': 1.01 }, 'baro 101 kPa');
  eq(v('41423790'), { '42': 14.224 }, 'module voltage');
  eq(v('4143FFFF'), { '43': 25700 }, 'absolute load FFFF');
  eq(v('415C5A'), { '5C': 50 }, 'oil temp');
  eq(v('415E0064'), { '5E': 5 }, 'fuel rate');
  eq(v('414E0005'), { '4E': 5 }, 'time since clear');
  eq(v('41310102'), { '31': 258 }, 'distance since clear');
  eq(v('412FFF'), { '2F': 100 }, 'fuel level');
  eq(v('415D0000'), { '5D': -210 }, 'injection timing');
  // multi-PID, truncated, unknown, wrong mode
  eq(v('410C1AF80D0004FF'), { '0C': 1726, '0D': 0, '04': 100 }, 'multi-PID reply');
  eq(v('410C1A'), {}, 'truncated first PID');
  eq(v('410C1AF80D'), { '0C': 1726 }, 'truncated second PID');
  eq(v('410D3CFE12'), { '0D': 60 }, 'stops at unknown PID');
  eq(v('410C'), {}, 'PID only');
  eq(v('4100BE1FA813'), {}, 'bitmask PID is not a value');
  eq(v('7F0112'), {}, 'negative response');
  eq(v('420C001AF8', 0x42), { '0C': 1726 }, 'freeze frame skips frame byte');
  eq(v('420C001AF80D0010', 0x42), { '0C': 1726, '0D': 16 }, 'freeze frame walks PIDs, frame byte after each');
  eq(v('420C00', 0x42), {}, 'freeze frame truncated');
  // supported bitmasks
  const sup = (m, mode) => [...parseSupported(m, mode)].sort();
  const want = ['01', '03', '04', '05', '06', '07', '0C', '0D', '0E', '0F', '10', '11', '13', '15', '1C', '1F', '20'];
  eq(sup(['4100BE1FA813']), want, '0100 bitmask');
  eq(sup(['4100BE1FA813', '412080000001']), [...want, '21', '40'], '0100 + 0120');
  eq(sup(['420000BE1FA813'], 0x42), want, 'freeze-frame 020000 bitmask');
  eq(sup(['410C1AF8']), [], 'not a bitmask');
  eq(sup(['4100BE']), [], 'truncated bitmask');
  // readiness
  eq(parseReadiness(['4101830FEB40']), {
    mil: true, count: 3, diesel: true, monitors: [
      { name: 'Misfire', state: 'ready' }, { name: 'Fuel system', state: 'ready' }, { name: 'Components', state: 'ready' },
      { name: 'NMHC catalyst', state: 'ready' }, { name: 'NOx/SCR', state: 'ready' }, { name: 'Boost pressure', state: 'ready' },
      { name: 'Exhaust gas sensor', state: 'ready' }, { name: 'Particulate filter', state: 'not ready' }, { name: 'EGR/VVT', state: 'ready' }],
  }, 'diesel, PM filter not ready');
  eq(parseReadiness(['410100076504']), {
    mil: false, count: 0, diesel: false, monitors: [
      { name: 'Misfire', state: 'ready' }, { name: 'Fuel system', state: 'ready' }, { name: 'Components', state: 'ready' },
      { name: 'Catalyst', state: 'ready' }, { name: 'Evaporative system', state: 'not ready' },
      { name: 'O2 sensor', state: 'ready' }, { name: 'O2 sensor heater', state: 'ready' }],
  }, 'spark ignition');
  eq(parseReadiness(['4101010D4000', '4101824D4040']), {
    mil: true, count: 3, diesel: true, monitors: [
      { name: 'Misfire', state: 'ready' }, { name: 'Components', state: 'not ready' }, { name: 'Particulate filter', state: 'not ready' }],
  }, 'two ECUs ORed');
  eq(parseReadiness(['410100100000']).monitors, [], 'incomplete bit without supported bit is ignored');
  eq(parseReadiness(['41010000FF00']).monitors.length, 8, 'spark: all eight C monitors');
  eq(parseReadiness(['NODATA']), null, 'no readiness reply');
  // freeze frame DTC
  eq(parseFreezeDtc(['4202000133']), 'P0133', 'freeze DTC');
  eq(parseFreezeDtc(['4202000000']), null, 'freeze DTC 0000');
  eq(parseFreezeDtc(['4202000000', '4202000401']), 'P0401', 'freeze DTC second ECU');
  eq(parseFreezeDtc([]), null, 'freeze DTC none');
  eq(parseFreezeDtc(['42020001']), null, 'freeze DTC truncated');
  // DTC decode
  eq(decodeDtc(0x01, 0x33), 'P0133', 'P code');
  eq(decodeDtc(0x42, 0x34), 'C0234', 'C code');
  eq(decodeDtc(0x9A, 0xBC), 'B1ABC', 'B code');
  eq(decodeDtc(0xC1, 0x23), 'U0123', 'U code');
  // VIN
  const vin = 'VF3GJ9HP0EJ123456', h = s => [...s].map(c => hex2(c.charCodeAt(0))).join('');
  eq(h('VF3'), '564633', 'ascii helper');
  eq(parseVin(['490201' + h(vin)]), vin, 'CAN VIN');
  eq(parseVin(['490201' + h(vin), '490201' + h(vin)]), vin, 'CAN VIN from two ECUs');
  eq(parseVin(['490201000000' + h(vin[0]), '490202' + h(vin.slice(1, 5)), '490203' + h(vin.slice(5, 9)),
    '490204' + h(vin.slice(9, 13)), '490205' + h(vin.slice(13))]), vin, 'K-line VIN');
  eq(parseVin(['490201' + h(vin.slice(0, 16))]), null, 'short VIN');
  eq(parseVin(['490201' + h('VF3GJ9HP0EJ12345I')]), null, 'VIN with illegal letter');
  eq(parseVin(['NODATA']), null, 'no VIN');
}
