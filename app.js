// app.js – screens and wiring for Van Code Reader.
import { obd, connectBle, connectSerial, init, readPids, supportedPids, readCodes, clearCodes, readReadiness, readVin,
  readFreezeFrame, readDid, openSession, messages, parseDtcs, parseMil, parseDid, busProblem } from './obd.js?v=4';
import { demoLink } from './demo.js?v=4';
import { PIDS, selfTest as pidsTest } from './pids.js?v=4';
import { dial, bar, hudTile, selfTest as gaugesTest } from './gauges.js?v=4';
import { checkDpf, selfTest as dpfTest } from './dpf.js?v=4';

const $ = s => document.querySelector(s);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MI = 0.621371;
const store = { get: (k, d) => { try { return JSON.parse(localStorage[k]) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage[k] = JSON.stringify(v); } catch {} } };

// ---------- What the codes mean ----------
const DESC = {
  P0010: 'Camshaft timing actuator circuit (bank 1)', P0011: 'Camshaft timing over-advanced (bank 1)',
  P0016: 'Crankshaft / camshaft position correlation', P0087: 'Fuel rail pressure too low',
  P0088: 'Fuel rail pressure too high', P0093: 'Fuel system large leak detected',
  P0100: 'Mass air flow (MAF) sensor circuit', P0101: 'Mass air flow (MAF) sensor range/performance',
  P0102: 'Mass air flow sensor circuit low', P0103: 'Mass air flow sensor circuit high',
  P0106: 'Manifold / boost pressure sensor range/performance', P0110: 'Intake air temperature sensor circuit',
  P0115: 'Coolant temperature sensor circuit', P0117: 'Coolant temperature sensor circuit low',
  P0118: 'Coolant temperature sensor circuit high', P0120: 'Throttle / pedal position sensor A circuit',
  P0128: 'Coolant not warming up enough (often a stuck-open thermostat)',
  P0130: 'Oxygen sensor circuit (bank 1 sensor 1)', P0133: 'Oxygen sensor slow response (bank 1 sensor 1)',
  P0135: 'Oxygen sensor heater circuit (bank 1 sensor 1)', P0141: 'Oxygen sensor heater circuit (bank 1 sensor 2)',
  P0171: 'Running too lean (bank 1)', P0172: 'Running too rich (bank 1)',
  P0174: 'Running too lean (bank 2)', P0175: 'Running too rich (bank 2)',
  P0190: 'Fuel rail pressure sensor circuit', P0191: 'Fuel rail pressure sensor range/performance',
  P0200: 'Injector circuit', P0234: 'Turbo overboost', P0299: 'Turbo underboost (not enough boost)',
  P0300: 'Random / multiple cylinder misfire', P0325: 'Knock sensor 1 circuit',
  P0335: 'Crankshaft position sensor circuit', P0340: 'Camshaft position sensor circuit',
  P0380: 'Glow plug circuit', P0400: 'EGR flow', P0401: 'EGR flow too low (often a clogged EGR valve)',
  P0402: 'EGR flow too high', P0403: 'EGR control circuit', P0404: 'EGR control range/performance',
  P0420: 'Catalytic converter efficiency below threshold (bank 1)', P0430: 'Catalytic converter efficiency below threshold (bank 2)',
  P0440: 'Evaporative emission (EVAP) system', P0442: 'EVAP system small leak', P0455: 'EVAP system large leak (check the fuel cap)',
  P0456: 'EVAP system very small leak', P0470: 'Exhaust pressure sensor', P0480: 'Cooling fan control circuit',
  P0500: 'Vehicle speed sensor', P0505: 'Idle control system', P0506: 'Idle speed lower than expected',
  P0507: 'Idle speed higher than expected', P0562: 'Battery / system voltage low', P0563: 'Battery / system voltage high',
  P0600: 'Engine computer communication link', P0606: 'Engine computer processor fault', P0627: 'Fuel pump control circuit',
  P0670: 'Glow plug control module circuit', P0700: 'Gearbox fault – the gearbox computer has its own code',
  P0715: 'Gearbox input speed sensor circuit', P0730: 'Incorrect gear ratio', P0741: 'Torque converter clutch stuck off',
  P2002: 'Diesel particulate filter (DPF) efficiency below threshold', P2015: 'Intake manifold flap position sensor range/performance',
  P2096: 'Post-catalyst fuel trim too lean', P2097: 'Post-catalyst fuel trim too rich',
  P2135: 'Throttle / pedal position sensors disagree', P2263: 'Turbo boost system performance',
  P242F: 'DPF blocked with ash', P2452: 'DPF pressure sensor circuit', P2453: 'DPF pressure sensor range/performance',
  P2458: 'DPF regeneration taking too long', P2459: 'DPF regenerating too often', P2463: 'DPF blocked with soot (needs a regeneration)',
  P203F: 'AdBlue level too low', P20EE: 'AdBlue / SCR NOx catalyst efficiency below threshold', P2BAD: 'NOx emissions too high – cause unknown',
  U0100: 'Lost communication with engine computer', U0101: 'Lost communication with gearbox computer',
  U0121: 'Lost communication with ABS module', U0140: 'Lost communication with body control module',
  U0155: 'Lost communication with instrument cluster',
  C0035: 'Left front wheel speed sensor circuit', C0040: 'Right front wheel speed sensor circuit',
  C0045: 'Left rear wheel speed sensor circuit', C0050: 'Right rear wheel speed sensor circuit',
};
for (let n = 1; n <= 6; n++) {
  DESC['P020' + n] = `Injector circuit – cylinder ${n}`;
  DESC['P030' + n] = `Misfire – cylinder ${n}`;
  DESC['P067' + n] = `Glow plug circuit – cylinder ${n}`;
}
const AREA = { P: 'Engine / gearbox', C: 'Chassis (brakes, ABS, steering)', B: 'Body (airbags, lights, locks)', U: 'Network – modules not talking to each other' };
const PSUB = { 0: 'fuel, air and emissions', 1: 'fuel and air metering', 2: 'fuel injectors', 3: 'ignition or misfire',
  4: 'emission controls (EGR, catalyst, DPF)', 5: 'speed, idle and inputs', 6: 'engine computer and outputs',
  7: 'gearbox', 8: 'gearbox', 9: 'gearbox', A: 'hybrid system', B: 'hybrid system' };
function describe(code) {
  if (DESC[code]) return DESC[code];
  const generic = code[1] === '0' || (code[0] === 'P' && code[1] === '2');
  if (!generic) return `${AREA[code[0]]} – maker-specific code, tap Look up`;
  return code[0] === 'P' && PSUB[code[2]] ? `Engine – ${PSUB[code[2]]}` : AREA[code[0]];
}

// ---------- Peugeot readings shown on the dashboard (engine computer 6A8) ----------
// Definitions from OBDb (github.com/OBDb/Peugeot-Partner and OBDb/Peugeot), CC BY-SA 4.0. Only change: D526 unit "scalar" shown as grams, as its name says.
const PARTNER = [{"g":"Particulate filter (DPF)","did":"D52F","name":"Particulate filter soot clogging level","fmt":{"len":16,"blsb":true,"max":6399,"div":10.24,"unit":"percent"}},{"g":"Particulate filter (DPF)","did":"D519","name":"Distance traveled since the last regeneration","fmt":{"len":16,"blsb":true,"max":4095,"div":16,"unit":"kilometers"}},{"g":"Particulate filter (DPF)","did":"D525","name":"Average mileage for the last 10 regenerations","fmt":{"len":16,"blsb":true,"max":4095,"div":16,"unit":"kilometers"}},{"g":"Particulate filter (DPF)","did":"D54C","name":"Short-term regeneration capability","fmt":{"len":8,"max":255,"unit":"percent"}},{"g":"Particulate filter (DPF)","did":"D54D","name":"Long-term regeneration capability","fmt":{"len":8,"max":255,"unit":"percent"}},{"g":"Particulate filter (DPF)","did":"D526","name":"Additive mass in the particulate filter, grams","fmt":{"len":16,"blsb":true,"max":511,"div":128,"unit":"grams"}},{"g":"Particulate filter (DPF)","did":"D532","name":"Particulate filter thermal aging","fmt":{"len":16,"max":12799,"mul":25,"div":128,"unit":"percent"}},{"g":"Particulate filter (DPF)","did":"D530","name":"Distance remaining before particulate filter replacement","fmt":{"len":16,"blsb":true,"max":524272,"min":-524288,"mul":16,"sign":true,"unit":"kilometers"}},{"g":"Engine","did":"D415","name":"Coolant temperature","fmt":{"len":16,"max":3003,"min":-3549,"div":10,"add":-273.1400146484,"sign":true,"unit":"celsius"}},{"g":"Engine","did":"D47D","name":"Oil temperature","fmt":{"len":16,"max":3003,"min":-3549,"div":10,"add":-273.1400146484,"sign":true,"unit":"celsius"}},{"g":"Engine","did":"D429","name":"Oil pressure","fmt":{"len":16,"max":65.53,"div":1000,"unit":"bars"}},{"g":"Engine","did":"D446","name":"High fuel pressure measured","fmt":{"len":16,"max":6553,"div":10,"unit":"bars"}},{"g":"Battery and service","did":"D78A","name":"Service battery voltage","fmt":{"len":16,"max":511,"div":128,"unit":"volts"}},{"g":"Battery and service","did":"D467","name":"Service battery charge status","fmt":{"len":16,"max":4095,"div":16,"unit":"percent"}},{"g":"Battery and service","did":"D536","name":"Distance to next oil change","fmt":{"len":16,"max":65535,"unit":"kilometers"},"din":"C0"},{"g":"Battery and service","did":"D49C","name":"Total mileage","fmt":{"len":32,"max":4294967295,"unit":"kilometers"}}];
const LABEL = { D52F: 'DPF soot level', D519: 'Distance since last regeneration', D525: 'Average distance between the last 10 regenerations',
  D54C: 'Regeneration capability, short term', D54D: 'Regeneration capability, long term', D526: 'DPF additive (Eolys) collected in the filter',
  D532: 'DPF thermal ageing', D530: 'Distance before the DPF needs replacing', D446: 'Fuel rail pressure',
  D78A: 'Battery voltage', D467: 'Battery charge', D49C: 'Total mileage (engine computer)' };

// OBDb units → what a UK van owner reads.
function showValue(v, unit) {
  if (v === undefined) return 'no answer';
  if (v === null) return 'not available';
  const n = (x, d = 0) => x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  switch (unit) {
    case 'kilometers': return `${n(v * MI)} mi (${n(v)} km)`;
    case 'kilometersPerHour': return `${n(v * MI)} mph`;
    case 'percent': return `${n(v)} %`;
    case 'celsius': return `${n(v)} °C`;
    case 'bars': return `${n(v, v < 100 ? 2 : 0)} bar`;
    case 'volts': return `${n(v, 1)} V`;
    case 'millivolts': return `${n(v)} mV`;
    case 'milliamps': return `${n(v)} mA`;
    case 'amps': return `${n(v, 1)} A`;
    case 'grams': return `${n(v, 1)} g`;
    case 'rpm': return `${n(v)} rpm`;
    case 'seconds': return `${n(v)} s`;
    case 'newtonMeters': return `${n(v)} Nm`;
    default: return n(v, 1) + (unit && unit !== 'scalar' ? ' ' + unit : '');
  }
}
// Standard (mode 01) sensor values from pids.js units.
function showPid(p, v) {
  if (v === undefined) return 'no answer';
  const u = PIDS[p]?.unit || '';
  const n = (x, d) => x.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
  if (u === 'km/h') return `${n(v * MI, 0)} mph (${n(v, 0)} km/h)`;
  if (u === 'km') return `${n(v * MI, 0)} mi (${n(v, 0)} km)`;
  const d = { bar: v < 10 ? 2 : 0, V: 1, 'g/s': 1, 'L/h': 1 }[u] ?? 0;
  return `${n(v, d)} ${u}`.trim();
}

// ---------- Screen basics ----------
function log(t) { const p = $('#log'); p.textContent = (p.textContent + t + '\n').slice(-20000); p.scrollTop = p.scrollHeight; }
function setStatus(t, cls = '') { const s = $('#status'); s.textContent = t; s.className = cls; }
let busy = false;
function setBusy(b) {
  busy = b;
  document.querySelectorAll('main button').forEach(x => { if (!x.closest('dialog') && !x.closest('.tabs') && x.id !== 'dashBtn' && x.id !== 'hudBtn') x.disabled = b; });
  if (!b) { applySupport(); $('#csvBtn').disabled = !trip.length; }
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function row(label, value, dim) { const r = el('div', 'lv' + (dim ? ' dim' : '')); r.append(el('span', '', label), el('span', '', value)); return r; }

document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
function showTab(name) {
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === name));
  document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.id !== 'tab-' + name; });
}

// ---------- Connection ----------
let speed = null; // latest OBD speed, km/h
obd.log = log;
obd.onDisconnect = () => {
  if (!obd.link) return;
  obd.link = null; dashOn = false;
  $('#tabs').hidden = true; document.querySelectorAll('[data-panel]').forEach(p => { p.hidden = true; });
  $('#connectCard').hidden = false; closeHud();
  setStatus('The reader disconnected. Connect again to carry on.', 'bad');
};

async function connect(kind) {
  setBusy(true);
  try {
    obd.link = kind === 'ble' ? await connectBle(setStatus) : kind === 'serial' ? await connectSerial(+$('#baud').value) : demoLink();
    await init(setStatus);
    supported = null; baro = null; sessionRead = false; peugeotOff = false; prevSoot = null; pegIdx = pegTried = pegAnswered = 0;
    setStatus(kind === 'demo' ? 'Demo connected: a pretend van that idles, drives and runs a DPF regeneration.' : 'Connected.', 'ok');
    $('#connectCard').hidden = true; $('#tabs').hidden = false; showTab('codes');
  } catch (e) {
    obd.link = null;
    setStatus(e.name === 'NotFoundError' ? 'No reader picked. Tap Connect to try again.' : e.message, e.name === 'NotFoundError' ? '' : 'bad');
  } finally { setBusy(false); }
}

// Runs a one-off job: pauses the dashboard, runs, then resumes it.
async function exclusive(fn) {
  if (busy || !obd.link) return;
  const resume = dashOn;
  setBusy(true); // before stopping the dashboard, so nothing else can start a second command loop meanwhile
  await stopDash();
  try { await fn(); } catch (e) { setStatus(e.message, 'bad'); }
  finally { setBusy(false); if (resume && obd.link) startDash(); }
}
async function mustBeStopped(what) {
  const v = (await readPids(['0D']))['0D'];
  if (v !== undefined) speed = v;
  if (v === undefined) throw new Error(`${what} is blocked because the van's speed couldn't be read. Check the reader is connected, then try again.`);
  if (v !== 0) throw new Error(`${what} only works with the van stopped.`);
}

// ---------- Codes ----------
async function doReadCodes() {
  setStatus('Reading codes…');
  const { mil, found } = await readCodes();
  renderCodes(mil, found);
  saveHistory([...found.keys()]);
  setStatus(`Codes read at ${new Date().toLocaleTimeString()}.`, 'ok');
}
function renderCodes(mil, found) {
  $('#results').hidden = false;
  const m = $('#mil');
  m.textContent = !mil ? '' : mil.on ? `Check-engine light: ON (${mil.count} stored code${mil.count === 1 ? '' : 's'})` : 'Check-engine light: off';
  m.className = 'mil ' + (mil?.on ? 'bad' : 'ok');
  const box = $('#codes'); box.replaceChildren();
  if (!found.size) { box.append(el('p', 'ok', 'No fault codes found.')); return; }
  const vehicle = $('#vehicle').value.trim();
  for (const [code, kinds] of found) {
    const r = el('div', 'code'), right = el('div');
    const meta = el('div', 'small', [...kinds].join(', ') + ' · ');
    const a = el('a', '', 'Look up');
    a.href = 'https://www.google.com/search?q=' + encodeURIComponent(`${code} ${vehicle || 'fault code'}`);
    a.target = '_blank'; a.rel = 'noopener';
    meta.append(a); right.append(el('div', '', describe(code)), meta); r.append(el('b', '', code), right); box.append(r);
  }
}
async function doClearCodes() {
  await mustBeStopped('Clearing codes');
  const dlg = $('#confirmClear');
  dlg.showModal();
  await new Promise(r => dlg.addEventListener('close', r, { once: true }));
  if (dlg.returnValue !== 'yes') return;
  await mustBeStopped('Clearing codes'); // again: the van may have moved while the question was open
  setStatus('Clearing codes…');
  if (!(await clearCodes())) throw new Error("The van didn't confirm. Make sure the engine is off and the ignition is on, then try again.");
  await doReadCodes();
  setStatus('Codes cleared.', 'ok');
}

// ---------- Code history ----------
function saveHistory(codes) {
  const h = store.get('codeHistory', []);
  const key = codes.slice().sort().join(',');
  if (h[0]?.codes.slice().sort().join(',') === key) return renderHistory();
  h.unshift({ at: new Date().toISOString(), codes });
  store.set('codeHistory', h.slice(0, 60));
  renderHistory();
}
function renderHistory() {
  const box = $('#history'); box.replaceChildren();
  const h = store.get('codeHistory', []);
  if (!h.length) { box.append(el('p', 'note', 'Nothing yet. Read codes to start the history.')); return; }
  for (const e of h) box.append(row(new Date(e.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }), e.codes.length ? e.codes.join(', ') : 'No codes', !e.codes.length));
}

// ---------- Dashboard ----------
const G = {
  rpm: dial($('#g-rpm'), { min: 0, max: 5000, unit: 'rpm', label: 'Engine speed', zones: [{ from: 4000, to: 4500, cls: 'warn' }, { from: 4500, to: 5000, cls: 'bad' }] }),
  speed: dial($('#g-speed'), { min: 0, max: 100, unit: 'mph', label: 'OBD speed' }),
  coolant: dial($('#g-coolant'), { min: 40, max: 130, unit: '°C', label: 'Coolant', zones: [{ from: 105, to: 110, cls: 'warn' }, { from: 110, to: 130, cls: 'bad' }] }),
  boost: dial($('#g-boost'), { min: 0, max: 2, unit: 'bar', label: 'Boost', decimals: 2 }),
  volts: dial($('#g-volts'), { min: 10, max: 16, unit: 'V', label: 'Battery', decimals: 1, zones: [{ from: 10, to: 12.6, cls: 'bad' }, { from: 15, to: 16, cls: 'warn' }] }),
  load: dial($('#g-load'), { min: 0, max: 100, unit: '%', label: 'Engine load' }),
  soot: bar($('#b-soot'), { min: 0, max: 100, unit: '%', label: 'Soot level' }),
  regen: bar($('#b-regen'), { min: 0, max: 150, unit: '% of usual gap', label: 'Distance since last regeneration', zones: [{ from: 100, to: 130, cls: 'warn' }, { from: 130, to: 150, cls: 'bad' }] }),
};
const H = { speed: hudTile($('#hudSpeed'), { label: 'OBD speed', unit: 'mph' }), rpm: hudTile($('#hudRpm'), { label: 'Engine', unit: 'rpm' }), coolant: hudTile($('#hudCoolant'), { label: 'Coolant', unit: '°C' }) };
function buildLive() {
  const box = $('#liveRows'); if (box.childElementCount) return;
  let group = '';
  for (const s of PARTNER) {
    if (s.g !== group) { group = s.g; box.append(el('div', 'lv-g', group)); }
    const r = row(LABEL[s.did] || s.name, '…'); r.lastChild.id = 'lv-' + s.did; box.append(r);
  }
}
buildLive();

let dashOn = false, dashLoop = null, supported = null, baro = null, sessionRead = false, peugeotOff = false, prevSoot = null;
const cur = {}; // latest values for alerts and the trip log
const FAST = ['0C', '0D', '04'], MED = ['05', '0B', '33', '42', '0F', '23'];

function startDash() {
  if (dashOn || busy || !obd.link) return;
  dashOn = true; $('#dashBtn').textContent = 'Stop dashboard';
  keepAwake(true);
  dashLoop = runDash().catch(e => { if (obd.link) setStatus(e.message, 'bad'); }).finally(() => { dashOn = false; $('#dashBtn').textContent = 'Start dashboard'; });
}
async function stopDash() { dashOn = false; await dashLoop; dashLoop = null; }

async function runDash() {
  if (!supported) { setStatus('Finding out which sensors the van has…'); supported = await supportedPids(); }
  const fast = FAST.filter(p => supported.has(p)), med = MED.filter(p => supported.has(p));
  let lastMed = 0, lastSlow = 0;
  setStatus('Dashboard running.', 'ok');
  while (dashOn) {
    const now = Date.now(), doMed = now - lastMed > 5000;
    const v = await readPids(doMed ? fast.concat(med) : fast);
    if (doMed) lastMed = now;
    applyStandard(v);
    if (!peugeotOff && now - lastSlow > 10000) { lastSlow = now; await readPeugeot(4); }
    logSample();
    checkAlerts();
    await sleep(150);
  }
}
function applyStandard(v) {
  if ('0C' in v) cur.rpm = v['0C'];
  if ('0D' in v) cur.speed = speed = v['0D'];
  if ('04' in v) cur.load = v['04'];
  if ('05' in v) cur.coolant = v['05'];
  if ('42' in v) cur.volts = v['42'];
  if ('33' in v) baro = v['33'];
  if ('0B' in v) {
    if (baro == null) baro = (cur.rpm ?? 0) < 100 ? v['0B'] : 1.013; // no baro sensor: take MAP with the engine off
    cur.boost = Math.max(0, v['0B'] - baro);
  }
  G.rpm.set(cur.rpm); G.speed.set(cur.speed == null ? null : cur.speed * MI); G.coolant.set(cur.coolant);
  G.boost.set(cur.boost); G.volts.set(cur.volts); G.load.set(cur.load);
  H.speed.set(cur.speed == null ? null : cur.speed * MI); H.rpm.set(cur.rpm); H.coolant.set(cur.coolant);
  $('#hudFlipX').hidden = $('#hudFlipY').hidden = speed !== 0; // only Exit unless known to be stopped
}
// Reads a few Peugeot values per call, in rotation, so the dials never stall for long (each call costs two bus switches).
const peg = {};
let pegIdx = 0, pegTried = 0, pegAnswered = 0;
async function readPeugeot(n) {
  try {
    for (let k = 0; k < n && dashOn; k++) {
      const s = PARTNER[pegIdx]; pegIdx = (pegIdx + 1) % PARTNER.length;
      if (s.din) { // needs Peugeot's diagnostic session: once per connection, only when known to be stopped
        if (sessionRead || speed !== 0) continue;
        sessionRead = true;
        await openSession(s.din);
      }
      const v = await readDid(s);
      pegTried++; if (v !== undefined) pegAnswered++;
      const cell = $('#lv-' + s.did); if (cell) cell.textContent = showValue(v, s.fmt.unit);
      if (v != null) applyPeugeot(s.did, v);
    }
  } catch (e) { peugeotOff = true; setStatus(e.message, 'warn'); return; }
  if (pegTried >= PARTNER.length && !pegAnswered) { peugeotOff = true; setStatus("The engine computer didn't answer any Peugeot readings. Standard sensors still work.", 'warn'); }
}
function applyPeugeot(did, v, infer = true) {
  peg[did] = v;
  if (did === 'D415' && !supported?.has('05')) cur.coolant = v; // stand-ins when the standard sensor is missing
  if (did === 'D78A' && !supported?.has('42')) cur.volts = v;
  if (did === 'D52F') {
    cur.soot = v; G.soot.set(v);
    if (!infer) { prevSoot = null; return; } // one-off reading: speed may be stale, so re-baseline instead of guessing
    // No "regenerating" flag exists for this engine computer, so infer it: soot falling while driving.
    if (prevSoot != null && speed > 0 && v < prevSoot - 1) regen = 'on';
    else if (regen === 'on' && v >= prevSoot - 0.2) { regen = 'done'; regenDoneAt = Date.now(); }
    prevSoot = v;
  }
  if ((did === 'D519' || did === 'D525') && peg.D519 != null && peg.D525 > 0) G.regen.set(peg.D519 / peg.D525 * 100);
}

// ---------- DPF health check (read-only, so it also works while driving) ----------
const DPF_DIDS = ['D52F', 'D519', 'D525', 'D530', 'D532', 'D526', 'D54C', 'D54D'];
async function dpfHealth(live) { // live: the dashboard was running, so its regeneration guess is current
  setStatus('Checking the DPF…');
  $('#dpfResult').replaceChildren();
  const { mil, found } = await readCodes();
  renderCodes(mil, found); saveHistory([...found.keys()]);
  const v = {};
  for (const did of DPF_DIDS) {
    const s = PARTNER.find(p => p.did === did), x = await readDid(s);
    const cell = $('#lv-' + did); if (cell) cell.textContent = showValue(x, s.fmt.unit);
    if (x != null) { v[did] = x; applyPeugeot(did, x, false); }
  }
  const r = checkDpf({ soot: v.D52F, sinceKm: v.D519, avgKm: v.D525, leftKm: v.D530, ageing: v.D532, additiveG: v.D526,
    capShort: v.D54C, capLong: v.D54D, codes: [...found.keys()], mil, regenActive: live && regen === 'on' });
  renderDpf(r);
  setStatus(`DPF checked at ${new Date().toLocaleTimeString()}.`, 'ok');
}
function renderDpf(r) {
  const box = $('#dpfResult'); box.replaceChildren();
  const cls = { good: 'ok', watch: 'warn', act: 'bad', info: '', unknown: '' };
  const tag = { good: 'OK', watch: 'Watch', act: 'Act', info: 'Info' };
  box.append(el('p', 'verdict ' + cls[r.verdict], r.title));
  for (const i of r.items) {
    const head = row(i.label, ''); head.lastChild.append(el('span', 'pill ' + cls[i.level], tag[i.level]));
    box.append(head, el('p', 'small dpf-text', i.text));
  }
  if (r.steps.length) {
    box.append(el('h3', '', 'What to do, cheapest first'));
    const ol = el('ol'); r.steps.forEach(s => ol.append(el('li', '', s))); box.append(ol);
  }
  box.append(el('p', 'note', `Checked ${new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. Limits are rough guides: Peugeot doesn't publish them.`));
}

// ---------- Alerts ----------
let regen = 'off', regenDoneAt = 0;
const hold = {};
// Raises after the condition holds for holdMs, clears only once the clear condition is met (hysteresis).
function latch(key, raise, clear, holdMs) {
  const h = hold[key] ??= { since: 0, on: false };
  if (h.on) { if (clear) h.on = false; }
  else if (raise) { h.since ||= Date.now(); if (Date.now() - h.since >= holdMs) h.on = true; }
  else h.since = 0;
  return h.on;
}
function checkAlerts() {
  const hot = latch('coolant', cur.coolant >= 110, cur.coolant < 105, 10000);
  const charging = latch('battery', cur.volts < 12.6 && cur.rpm > 500, cur.volts > 12.9 || cur.rpm < 500, 30000);
  let msg = '', cls = '';
  if (hot) { msg = `Engine hot: coolant ${Math.round(cur.coolant)} °C. Pull over safely and let it cool.`; cls = 'bad'; }
  else if (charging) { msg = `Battery ${cur.volts.toFixed(1)} V with the engine running. The alternator may not be charging.`; cls = 'bad'; }
  else if (regen === 'on') { msg = "DPF regeneration likely in progress. Keep driving if you can; don't switch off yet."; cls = 'info'; }
  else if (regen === 'done' && Date.now() - regenDoneAt < 120000) { msg = 'DPF regeneration looks finished.'; cls = 'info'; }
  for (const box of [$('#alert'), $('#hudAlert')]) { box.hidden = !msg; box.textContent = msg; box.className = (box.id === 'alert' ? 'alert ' : '') + cls; }
}

// ---------- Trip log ----------
let recording = false, trip = [];
function logSample() {
  if (!recording) return;
  trip.push([new Date().toISOString(), cur.speed == null ? '' : (cur.speed * MI).toFixed(0), cur.rpm ?? '', cur.coolant ?? '', cur.boost?.toFixed(2) ?? '', cur.volts ?? '', cur.load?.toFixed(0) ?? '', cur.soot?.toFixed(1) ?? '']);
  if (trip.length > 50000) trip.shift(); // ponytail: in-memory cap (~14 h at 1 Hz); use IndexedDB if longer logs are needed
}
function downloadCsv() {
  const head = 'time,speed_mph,rpm,coolant_c,boost_bar,battery_v,load_pct,dpf_soot_pct\n';
  const url = URL.createObjectURL(new Blob([head + trip.map(r => r.join(',')).join('\n')], { type: 'text/csv' }));
  const a = el('a'); a.href = url; a.download = `van-trip-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ---------- HUD and screen wake ----------
let wakeLock = null, hudOn = false;
async function keepAwake(on) {
  try {
    if (on && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
    if (!on && wakeLock) await wakeLock.release();
    return true;
  } catch {
    if (on) setStatus("This browser can't keep the screen on. Set your phone's Auto-Lock to Never while using the dashboard.", 'warn');
    return false;
  }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (dashOn || hudOn)) keepAwake(true); });
function openHud() {
  hudOn = true; $('#hud').hidden = false;
  const f = store.get('hudFlip', {}); $('#hudFlip').classList.toggle('fx', !!f.x); $('#hudFlip').classList.toggle('fy', !!f.y);
  document.documentElement.requestFullscreen?.().catch(() => {});
  startDash(); keepAwake(true);
}
function closeHud() {
  if (!hudOn) return;
  hudOn = false; $('#hud').hidden = true;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
function flip(axis) {
  const f = store.get('hudFlip', {}); f[axis] = !f[axis]; store.set('hudFlip', f);
  $('#hudFlip').classList.toggle(axis === 'x' ? 'fx' : 'fy', f[axis]);
}

// ---------- Sensors tab ----------
async function scanStandard() {
  await mustBeStopped('Reading all sensors');
  setStatus('Reading standard sensors…');
  if (!supported) supported = await supportedPids();
  const list = [...supported].filter(p => PIDS[p]).sort();
  const v = await readPids(list, 3000);
  const box = $('#stdList'); box.replaceChildren();
  for (const p of list) box.append(row(PIDS[p].name, showPid(p, v[p]), v[p] === undefined));
  setStatus(`${list.length} standard sensors read.`, 'ok');
}
let scanning = false;
async function scanPeugeot() {
  await mustBeStopped('The Peugeot scan');
  const doc = await (await fetch('peugeot-partner.json?v=4')).json();
  const seen = new Set(), sigs = [];
  for (const s of [...PARTNER.map(p => ({ ...p, group: p.g })), ...doc.signals]) if (!seen.has(s.did + s.name)) { seen.add(s.did + s.name); sigs.push(s); }
  const box = $('#pegList'); box.replaceChildren();
  const rows = new Map(); let group = '';
  for (const s of sigs) {
    if (s.group !== group) { group = s.group; box.append(el('div', 'lv-g', group)); }
    const r = row(LABEL[s.did] || s.name, '…'); rows.set(s, r); box.append(r);
  }
  scanning = true; $('#pegBtn').disabled = false; $('#pegBtn').textContent = 'Stop scan';
  let answered = 0, i = 0;
  for (const s of sigs) {
    if (!scanning || !obd.link) break;
    setStatus(`Scanning Peugeot readings… ${++i} / ${sigs.length}`);
    if (i % 10 === 0 || (s.din && !sessionRead)) await mustBeStopped('The Peugeot scan'); // stop if the van moves off
    if (s.din && !sessionRead) { sessionRead = true; await openSession(s.din); }
    const v = await readDid(s, 2000);
    await sleep(60); // rate limit: be gentle with the engine computer
    if (v !== undefined) answered++;
    const r = rows.get(s); r.lastChild.textContent = showValue(v, s.fmt.unit); r.classList.toggle('dim', v === undefined);
  }
  scanning = false; $('#pegBtn').textContent = 'Scan Peugeot readings';
  setStatus(`${answered} of ${sigs.length} Peugeot readings answered.`, answered ? 'ok' : 'warn');
}

// ---------- Van info tab ----------
async function showVin() {
  const vin = await readVin();
  $('#vin').textContent = vin ? `VIN: ${vin}` : "This van doesn't report its VIN through the OBD port.";
  if (vin) setStatus('VIN read.', 'ok');
}
async function showReadiness() {
  const r = await readReadiness();
  const box = $('#readiness'); box.replaceChildren();
  if (!r) { box.append(el('p', 'bad', "The van didn't report readiness.")); return; }
  const notReady = r.monitors.filter(m => m.state !== 'ready');
  box.append(el('p', notReady.length ? 'warn' : 'ok', notReady.length ? `${notReady.length} of ${r.monitors.length} self-tests not finished yet.` : `All ${r.monitors.length} self-tests finished.`));
  for (const m of r.monitors) {
    const r2 = row(m.name, ''); const p = el('span', 'pill ' + (m.state === 'ready' ? 'ok' : 'warn'), m.state === 'ready' ? 'Ready' : 'Not ready');
    r2.lastChild.append(p); box.append(r2);
  }
  setStatus('Readiness checked.', 'ok');
}
async function showFreeze() {
  await mustBeStopped('Reading the freeze frame');
  const f = await readFreezeFrame();
  const box = $('#freeze'); box.replaceChildren();
  if (!f) { box.append(el('p', 'ok', 'No freeze frame stored (the light has not been turned on by a fault since codes were last cleared).')); return; }
  box.append(el('p', '', `Stored when ${f.dtc} (${describe(f.dtc)}) was set:`));
  for (const [p, v] of Object.entries(f.values)) box.append(row(PIDS[p]?.name || p, showPid(p, v)));
  setStatus('Freeze frame read.', 'ok');
}

// ---------- Browser support ----------
function allowed(feature) { try { return document.featurePolicy ? document.featurePolicy.allowsFeature(feature) : true; } catch { return true; } }
const canBle = !!navigator.bluetooth && allowed('bluetooth');
const canSerial = !!navigator.serial && allowed('serial');
function applySupport() {
  $('#bleBtn').disabled = !canBle;
  $('#serialBtn').hidden = $('#baudWrap').hidden = !canSerial;
}
if (!canBle) {
  const s = $('#support'); s.hidden = false;
  s.textContent = navigator.bluetooth
    ? 'Bluetooth is blocked on this page because it is shown inside another page. Open it directly in Chrome.'
    : 'This browser can\'t use Bluetooth. On Android, open this page in Chrome. On iPhone, open it in the free "Bluefy" browser app. Older non-BLE readers only work from a Windows laptop in Chrome or Edge: pair the reader in Windows first, then use "Connect (USB / COM port)".';
}
applySupport();

// ---------- Buttons ----------
$('#bleBtn').onclick = () => connect('ble');
$('#serialBtn').onclick = () => connect('serial');
$('#demoBtn').onclick = () => connect('demo');
$('#readBtn').onclick = () => exclusive(doReadCodes);
$('#clearBtn').onclick = () => exclusive(doClearCodes);
$('#dashBtn').onclick = () => dashOn ? stopDash() : startDash();
$('#hudBtn').onclick = openHud;
$('#hudExit').onclick = closeHud;
$('#hudFlipX').onclick = () => flip('x');
$('#hudFlipY').onclick = () => flip('y');
$('#logBtn').onclick = () => { recording = !recording; if (recording) { trip = []; startDash(); } $('#logBtn').textContent = recording ? 'Stop recording' : 'Record trip'; $('#csvBtn').disabled = recording || !trip.length; };
$('#csvBtn').onclick = downloadCsv;
$('#stdBtn').onclick = () => exclusive(scanStandard);
$('#pegBtn').onclick = () => scanning ? (scanning = false) : exclusive(scanPeugeot);
$('#vinBtn').onclick = () => exclusive(showVin);
$('#readyBtn').onclick = () => exclusive(showReadiness);
$('#freezeBtn').onclick = () => exclusive(showFreeze);
$('#dpfBtn').onclick = () => { const live = dashOn; exclusive(() => dpfHealth(live)); };
$('#histClear').onclick = () => { store.set('codeHistory', []); renderHistory(); };
try { $('#vehicle').value = localStorage.vehicle || ''; $('#vehicle').oninput = e => { localStorage.vehicle = e.target.value; }; } catch {}
renderHistory();

// ---------- Self-check: open the page with #test on the end of the address ----------
function selfTest() {
  let n = 0;
  const eq = (a, b, m) => { n++; if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: got ${JSON.stringify(a)}`); };
  eq(parseDtcs('43 02 01 33 01 34\r\r', 3, true), ['P0133', 'P0134'], 'CAN single frame');
  eq(parseDtcs('00A\r0: 43 04 04 01 22 63\r1: 02 99 24 63 00 00 00', 3, true), ['P0401', 'P2263', 'P0299', 'P2463'], 'CAN multi frame');
  eq(parseDtcs('43 00\r43 01 01 01', 3, true), ['P0101'], 'two computers');
  eq(parseDtcs('43 01 33 00 00 00 00\r43 01 34 01 35 00 00', 3, false), ['P0133', 'P0134', 'P0135'], 'older K-line vans');
  eq(parseDtcs('SEARCHING...\rNO DATA', 3, true), [], 'no data');
  eq(parseMil('41 01 83 07 65 04\r41 01 00 00 00 00'), { on: true, count: 3 }, 'check-engine light');
  eq(busProblem('UNABLE TO CONNECT'), true, 'bus problem');
  const P = did => PARTNER.find(s => s.did === did);
  eq(parseDid('62 D5 2F 85 01', P('D52F')).toFixed(1), '38.0', 'soot % (little-endian)');
  eq(parseDid('62 D4 15 0E 1B', P('D415')).toFixed(1), '88.0', 'coolant (signed + offset)');
  eq(parseDid('62 D4 9C 00 02 52 EC', P('D49C')), 152300, 'mileage (32-bit)');
  eq(parseDid('62D530FFFF', P('D530')), -16, 'negative value');
  eq(parseDid('7F2231', P('D52F')), undefined, 'refused reading');
  eq(showValue(212, 'kilometers'), '132 mi (212 km)', 'miles shown');
  eq(messages('014\r0: 49 02 01 56 46 33\r1: 37 4A 44 45 4D 30 58\r2: 30 30 30 30 30 30 31').length, 1, 'VIN reply joined');
  pidsTest(eq); gaugesTest(eq); dpfTest(eq);
  return `All ${n} checks passed.`;
}
if (location.hash === '#test') { try { setStatus(selfTest(), 'ok'); } catch (e) { setStatus('Self-check FAILED: ' + e.message, 'bad'); } }
