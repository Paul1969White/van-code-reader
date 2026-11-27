// obd.js – talking to an ELM327 reader: connection, ELM set-up, reply parsing, fault codes, Peugeot readings.
import { PIDS, decodeDtc, parseMode01, parseSupported, parseReadiness, parseFreezeDtc, parseVin } from './pids.js?v=3';

const enc = new TextEncoder();
// BLE services used by common ELM327 clones, Vgate/Veepeak and OBDLink/vLinker adapters.
const BLE_SERVICES = [0xfff0, 0xffe0, 0x18f0, 'e7810a71-73ae-499d-8c15-faa9aef0c3f2'];

// Shared connection state. app.js sets log and onDisconnect.
export const obd = { link: null, isCan: true, bus: 'default', suffix: false, multi: false, log: () => {}, onDisconnect: () => {} };
const send = (cmd, ms) => obd.link ? obd.link.send(cmd, ms) : Promise.reject(new Error('The reader is not connected.'));

// ---------- Transport ----------
// Every reply ends with a '>' prompt. Commands are queued so replies never interleave.
export function makeLink(write) {
  let buf = '', waiter = null, queue = Promise.resolve(), stale = false;
  const onData = text => {
    buf += text;
    const i = buf.indexOf('>');
    if (i >= 0 && waiter) { const w = waiter; waiter = null; const out = buf.slice(0, i); buf = buf.slice(i + 1); w(out); }
  };
  const exchange = (cmd, ms) => new Promise((resolve, reject) => {
    buf = '';
    const t = setTimeout(() => { waiter = null; stale = true; reject(new Error(`The reader didn't answer (${cmd}).`)); }, ms);
    waiter = out => { clearTimeout(t); obd.log(`< ${out.trim()}`); resolve(out); };
    obd.log(`> ${cmd}`);
    Promise.resolve(write(cmd + '\r')).catch(e => { clearTimeout(t); waiter = null; reject(e); });
  });
  // After a timeout the late '>' of that command would answer the next one, shifting every reply by one.
  // So first swallow the late prompt; if none comes, send a harmless ATI and swallow its prompt.
  // (A bare '\r' is not used: the ELM327 repeats the previous command on an empty line.)
  const waitPrompt = ms => new Promise(res => { const t = setTimeout(() => { waiter = null; res(false); }, ms); waiter = () => { clearTimeout(t); res(true); }; });
  const resync = async () => {
    stale = false; obd.log('… resyncing with the reader');
    if (buf.includes('>')) { buf = ''; return; } // the late reply already arrived
    if (!(await waitPrompt(2000))) { buf = ''; write('ATI\r'); await waitPrompt(2000); }
    await new Promise(r => setTimeout(r, 100)); buf = '';
  };
  const send = (cmd, ms = 5000) => (queue = queue.catch(() => {}).then(async () => { if (stale) await resync(); return exchange(cmd, ms); }));
  return { onData, send };
}

export async function connectBle(status) {
  const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_SERVICES });
  status(`Connecting to ${dev.name || 'reader'}…`);
  const gatt = await dev.gatt.connect();
  let rx, tx;
  for (const s of await gatt.getPrimaryServices()) {
    const cs = await s.getCharacteristics();
    rx = cs.find(c => c.properties.notify || c.properties.indicate);
    tx = cs.find(c => c.properties.write || c.properties.writeWithoutResponse);
    if (rx && tx) break;
  }
  if (!rx || !tx) { gatt.disconnect(); throw new Error("Connected, but this reader's Bluetooth layout isn't one this app knows. Send me the reader's brand and I'll add it."); }
  const dec = new TextDecoder();
  // Without-response writes skip a Bluetooth round trip per command, which roughly doubles the reading rate.
  const l = makeLink(d => tx.properties.writeWithoutResponse ? tx.writeValueWithoutResponse(enc.encode(d)) : tx.writeValueWithResponse(enc.encode(d)));
  rx.addEventListener('characteristicvaluechanged', e => l.onData(dec.decode(e.target.value)));
  await rx.startNotifications();
  dev.addEventListener('gattserverdisconnected', () => obd.onDisconnect());
  return l;
}

export async function connectSerial(baud) {
  const port = await navigator.serial.requestPort();
  await port.open({ baudRate: baud });
  const writer = port.writable.getWriter();
  const l = makeLink(d => writer.write(enc.encode(d)));
  (async () => {
    const reader = port.readable.pipeThrough(new TextDecoderStream()).getReader();
    try { for (;;) { const { value, done } = await reader.read(); if (done) break; l.onData(value); } } catch {}
    obd.onDisconnect();
  })();
  return l;
}

// ---------- Reply parsing ----------
export function lines(resp) {
  return resp.toUpperCase().split(/[\r\n]+/).map(s => s.replace(/\s+/g, ''))
    .filter(s => s && !/^(SEARCHING|BUSINIT|OK|AT|ELM)/.test(s));
}
// Joins multi-frame CAN replies ("00A", "0:...", "1:...") into one hex string per message.
export function messages(resp) {
  const out = []; let multi = null;
  for (const l of lines(resp)) {
    if (/^[0-9A-F]{3}$/.test(l)) { multi = { len: parseInt(l, 16), hex: '' }; out.push(multi); continue; }
    const m = l.match(/^[0-9A-F]:(.*)$/);
    if (m && multi) { multi.hex += m[1]; continue; }
    multi = null; out.push({ hex: l });
  }
  return out.map(o => o.len ? o.hex.slice(0, o.len * 2) : o.hex).filter(h => /^[0-9A-F]+$/.test(h));
}
export function parseDtcs(resp, mode, can) {
  const want = (0x40 + mode).toString(16).toUpperCase(), codes = [];
  for (const hex of messages(resp)) {
    if (!hex.startsWith(want)) continue;
    let bytes = (hex.slice(2).match(/../g) || []).map(h => parseInt(h, 16));
    if (can) bytes = bytes.slice(1, 1 + 2 * bytes[0]); // CAN replies start with a code count
    for (let i = 0; i + 1 < bytes.length; i += 2)
      if (bytes[i] || bytes[i + 1]) codes.push(decodeDtc(bytes[i], bytes[i + 1]));
  }
  return [...new Set(codes)];
}
export function parseMil(resp) {
  let res = null;
  for (const hex of messages(resp)) if (hex.startsWith('4101') && hex.length >= 6) {
    const a = parseInt(hex.slice(4, 6), 16);
    res = { on: !!(a & 0x80) || !!res?.on, count: (a & 0x7f) + (res?.count || 0) };
  }
  return res;
}
export const busProblem = resp => /UNABLETOCONNECT|CANERROR|BUSERROR|BUSBUSY|FBERROR|DATAERROR/.test(lines(resp).join(' '));

// OBDb signal decoding – same rules as OBDb's reference decoder (.schemas/python/can/signals.py).
export function decodeSignal(bytes, f) {
  const bix = f.bix || 0, len = f.len;
  if (bix + len > bytes.length * 8) return undefined;
  const data = bytes.slice();
  if (f.blsb && len > 8) { const sb = bix >> 3, part = data.slice(sb, sb + ((len + 7) >> 3)).reverse(); data.splice(sb, part.length, ...part); }
  let raw = 0;
  for (let i = bix; i < bix + len; i++) raw = raw * 2 + ((data[i >> 3] >> (7 - (i & 7))) & 1);
  if (f.sign && raw >= 2 ** (len - 1)) raw -= 2 ** len;
  let v = raw * (f.mul ?? 1) / (f.div ?? 1) + (f.add ?? 0);
  const min = f.min ?? 0;
  if (f.max > min) v = Math.max(min, Math.min(v, f.max));
  if (f.nullmin != null && v <= f.nullmin + Number.EPSILON) return null;
  if (f.nullmax != null && v >= f.nullmax - Number.EPSILON) return null;
  return v;
}
// undefined = no answer, null = van says not available, number = value.
export function parseDid(resp, s) {
  const hex = messages(resp).find(h => h.startsWith('62' + s.did));
  if (!hex) return undefined;
  return decodeSignal((hex.slice(6).match(/../g) || []).map(h => parseInt(h, 16)), s.fmt);
}

// ---------- ELM set-up ----------
export async function init(status) {
  obd.bus = 'default'; obd.suffix = obd.multi = false;
  status('Waking the reader…');
  await send('ATZ').catch(() => send('ATZ')); // some clones ignore the first one
  for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATSP0']) await send(c);
  status('Talking to the van… (first contact can take up to 20 seconds)');
  if (!messages(await send('0100', 20000)).some(h => h.startsWith('4100')))
    throw new Error("The reader works but can't reach the van. Check the ignition is on and the plug is pushed fully in, then connect again.");
  obd.isCan = /[6-9A-C]$/i.test(lines(await send('ATDPN')).join(''));
  if (!obd.isCan) return;
  // Speed-ups, each tested once: "1" on the end stops the reader waiting for more computers to answer,
  // and several sensors in one request saves round trips. Both fall back quietly if the van ignores them.
  obd.suffix = messages(await send('010D1', 3000).catch(() => '')).some(h => h.startsWith('410D'));
  const m = messages(await send('010C0D' + (obd.suffix ? '1' : ''), 3000).catch(() => '')).find(h => h.startsWith('41'));
  obd.multi = !!m && Object.keys(parseMode01(m)).length >= 2;
}

// The reader talks to the standard OBD address for codes and sensors, and to Peugeot's engine computer (6A8) for its own readings.
export async function useBus(target) {
  if (obd.bus === target) return;
  obd.bus = 'switching';
  const must = target === 'engine' ? ['ATSH6A8', 'ATCRA688'] : ['ATSH7DF', 'ATAR'];
  const extra = target === 'engine' ? ['ATFCSH6A8', 'ATFCSD300000', 'ATFCSM1'] : ['ATFCSM0'];
  for (const c of must) if (!/OK/i.test(await send(c))) // the switch must be confirmed, or later commands go to the wrong computer
    throw new Error(`The reader didn't accept ${c}, so it can't switch to ${target === 'engine' ? 'Peugeot readings' : 'standard readings'}. Disconnect and connect again.`);
  for (const c of extra) await send(c); // only needed for long replies; some clones lack them
  obd.bus = target;
}

// ---------- Standard sensors (mode 01) ----------
// Packs sensors into requests whose reply fits one CAN frame (7 bytes), so the reader never waits on a long reply.
export function packPids(pids, multi) {
  if (!multi) return pids.map(p => [p]);
  const groups = []; let g = [], size = 1;
  for (const p of pids) {
    const n = 1 + (PIDS[p]?.bytes ?? 4);
    if (g.length && (size + n > 7 || g.length === 6)) { groups.push(g); g = []; size = 1; }
    g.push(p); size += n;
  }
  if (g.length) groups.push(g);
  return groups;
}
export async function readPids(pids, ms = 2000) {
  await useBus('default');
  const out = {};
  for (const g of packPids(pids, obd.multi)) {
    const r = await send('01' + g.join('') + (obd.suffix ? '1' : ''), ms).catch(() => '');
    for (const h of messages(r)) if (h.startsWith('41')) Object.assign(out, parseMode01(h));
  }
  return out;
}
export async function supportedPids() {
  await useBus('default');
  const msgs = [];
  for (const base of ['00', '20', '40', '60', '80']) {
    const m = messages(await send('01' + base, 5000).catch(() => '')).filter(h => h.startsWith('41' + base));
    if (!m.length) break;
    msgs.push(...m);
    if (!(parseSupported(m).has((parseInt(base, 16) + 0x20).toString(16).toUpperCase().padStart(2, '0')))) break;
  }
  return parseSupported(msgs);
}

// ---------- Fault codes and diagnostics ----------
export async function readCodes() {
  await useBus('default');
  const mil = parseMil(await send('0101', 10000));
  const found = new Map();
  for (const [label, mode, cmd] of [['Stored', 3, '03'], ['Pending', 7, '07'], ['Permanent', 10, '0A']]) {
    const r = await send(cmd, 10000);
    if (busProblem(r)) throw new Error("Lost contact with the van's computer. Check the ignition is on and try again.");
    for (const c of parseDtcs(r, mode, obd.isCan)) (found.get(c) || found.set(c, new Set()).get(c)).add(label);
  }
  return { mil, found };
}
export async function clearCodes() {
  await useBus('default');
  return messages(await send('04', 10000)).some(h => h.startsWith('44'));
}
export async function readReadiness() {
  await useBus('default');
  return parseReadiness(messages(await send('0101', 10000)));
}
export async function readVin() {
  await useBus('default');
  const sup = messages(await send('0900', 5000).catch(() => '')).find(h => h.startsWith('4900'));
  if (!sup || !(parseInt(sup.slice(4, 6), 16) & 0x40)) return null; // PID 02 (VIN) not supported
  return parseVin(messages(await send('0902', 8000).catch(() => '')));
}
// Returns null when no freeze frame is stored, else {dtc, values:{PID: number}}.
export async function readFreezeFrame() {
  await useBus('default');
  const sup = parseSupported(messages(await send('020000', 5000).catch(() => '')).filter(h => h.startsWith('4200')), 0x42);
  const dtc = parseFreezeDtc(messages(await send('020200', 5000).catch(() => '')));
  if (!dtc) return null;
  const values = {};
  for (const p of ['0C', '0D', '05', '04', '0B', '0F', '10', '11', '23', '2C'].filter(p => sup.has(p))) {
    const h = messages(await send(`02${p}00`, 3000).catch(() => '')).find(x => x.startsWith('42' + p));
    if (h) Object.assign(values, parseMode01(h, 0x42));
  }
  return { dtc, values };
}

// ---------- Peugeot readings ----------
export async function readDid(s, ms = 3000) {
  await useBus('engine');
  return parseDid(await send('22' + s.did, ms).catch(() => ''), s);
}
export async function openSession(din) {
  await useBus('engine');
  return messages(await send('10' + din, 3000).catch(() => '')).some(h => h.startsWith('50'));
}
