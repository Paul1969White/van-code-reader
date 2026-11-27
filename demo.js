// demo.js – a pretend van for trying the app without a reader.
// 90-second cycle: idle 15 s, drive 60 s (a DPF regeneration runs half-way through), idle 15 s.
import { makeLink } from './obd.js?v=4';

const hex = (n, bytes = 1) => Math.max(0, Math.round(n)).toString(16).toUpperCase().padStart(bytes * 2, '0').slice(-bytes * 2);
const le16 = n => { const h = hex(n, 2); return h.slice(2) + h.slice(0, 2); };
// A long reply in the format the ELM327 prints with headers off.
function canMulti(h) {
  const b = h.match(/../g), out = [hex(b.length, 2).slice(1)];
  out.push('0: ' + b.slice(0, 6).join(' '));
  for (let i = 6, n = 1; i < b.length; i += 7, n++) out.push(`${(n % 16).toString(16).toUpperCase()}: ` + b.slice(i, i + 7).concat(Array(7).fill('00')).slice(0, 7).join(' '));
  return out.join('\r');
}
function mask(base, pids) { // supported-PID bitmask reply for 0100/0120/...
  let m = 0;
  for (const p of pids) { const i = parseInt(p, 16) - base; if (i >= 1 && i <= 32) m += 2 ** (32 - i); }
  return hex(m, 4);
}
const SUPPORTED = ['01', '04', '05', '0B', '0C', '0D', '0F', '10', '11', '1C', '1F', '20', '21', '23', '2C', '30', '31', '33', '40', '42', '46'];
const VIN = 'VF37JDEMOX0000001'.replace('O', '0'); // made-up VIN, clearly not a real van

export function demoLink() {
  const t0 = Date.now();
  let cleared = false, soot = 41;
  let lastT = 0;
  const state = () => {
    const t = (Date.now() - t0) / 1000, c = t % 90, driving = c > 15 && c < 75;
    const speed = driving ? 48 + 30 * Math.sin((c - 15) / 9) ** 2 : 0;
    const rpm = driving ? 1300 + speed * 22 + 120 * Math.sin(t / 1.7) : 820 + 15 * Math.sin(t);
    const regen = driving && c > 20;
    const dt = t - lastT; lastT = t;
    soot = Math.max(5, Math.min(80, soot + (regen ? -0.5 : 0.05) * dt));
    return { t, speed, rpm, regen, coolant: Math.min(88, 52 + t * 0.8), load: driving ? 35 + speed / 3 : 18,
      map: driving ? 101 + speed * 1.1 : 101, volts: driving ? 14.2 : 14.0 };
  };
  const pid = (p, s) => ({
    '04': hex(s.load * 2.55), '05': hex(s.coolant + 40), '0B': hex(s.map), '0C': hex(s.rpm * 4, 2), '0D': hex(s.speed),
    '0F': hex(24 + 40), '10': hex(s.rpm / 60 * 100, 2), '11': hex(s.load * 2.55), '1C': '06', '1F': hex(s.t, 2), '21': '0000',
    '23': hex((300 + s.rpm / 10) * 10, 2), '2C': hex(30 * 2.55), '30': cleared ? '02' : 'FF', '31': cleared ? '0003' : '0F1A',
    '33': '65', '42': hex(s.volts * 1000, 2), '46': hex(12 + 40),
  })[p];
  const freeze = { '0C': hex(1850 * 4, 2), '0D': hex(64), '05': hex(87 + 40), '04': hex(62 * 2.55), '0B': hex(160), '0F': hex(18 + 40), '10': hex(2400, 2), '11': hex(40 * 2.55), '23': hex(4000, 2), '2C': hex(12 * 2.55) };

  const reply = cmd => {
    const s = state();
    if (cmd === 'ATZ') return '\r\rELM327 v1.5';
    if (cmd === 'ATDPN') return 'A6';
    if (cmd.startsWith('AT')) return 'OK';
    if (/^01(00|20|40|60)1?$/.test(cmd)) { const base = parseInt(cmd.slice(2, 4), 16); return base > 0x40 ? 'NO DATA' : `41${cmd.slice(2, 4)}${mask(base, SUPPORTED)}`; }
    if (cmd === '0101') return cleared ? '41 01 00 0F E9 E9' : '41 01 84 0F E9 40';
    if (cmd.startsWith('01')) {
      const pids = cmd.slice(2).replace(/1$/, cmd.length % 2 ? '' : '1').match(/../g) || [];
      const body = pids.filter(p => pid(p, s) !== undefined && SUPPORTED.includes(p)).map(p => p + pid(p, s)).join('');
      return body ? '41' + body : 'NO DATA';
    }
    if (cmd === '020000') return `4200 00${mask(0, Object.keys(freeze).concat('02'))}`;
    if (cmd === '020200') return cleared ? '42 02 00 00 00' : '42 02 00 04 01';
    if (/^02(..)00$/.test(cmd)) { const p = cmd.slice(2, 4); return cleared || !freeze[p] ? 'NO DATA' : `42${p}00${freeze[p]}`; }
    if (cmd === '0900') return '4900 40000000';
    if (cmd === '0902') return canMulti('490201' + [...VIN].map(ch => hex(ch.charCodeAt(0))).join(''));
    if (cmd === '03') return cleared ? '43 00' : '00A\r0: 43 04 04 01 22 63\r1: 02 99 24 63 00 00 00';
    if (cmd === '07') return cleared ? '47 00' : '47 01 01 01';
    if (cmd === '0A') return 'NO DATA';
    if (cmd === '04') { cleared = true; return '44'; }
    if (cmd === '10C0') return '50 C0';
    const did = {
      D52F: le16(soot * 10.24), D519: le16((s.regen ? 2 : 212) * 16), D525: le16(380 * 16), D526: le16(22.5 * 128) + le16(22.5 * 128),
      D530: le16(95008 / 16), D54C: hex(s.regen ? 100 : 74), D54D: hex(88), D532: hex(31 * 128 / 25, 2),
      D415: hex((s.coolant + 273.14) * 10, 2), D47D: hex((s.coolant + 4 + 273.14) * 10, 2), D429: hex((s.rpm > 1000 ? 2.8 : 1.4) * 1000, 2),
      D446: hex((300 + s.rpm / 10) * 10, 2), D78A: hex(s.volts * 128, 2), D467: hex(82 * 16, 2), D536: hex(6400, 2), D49C: '000252EC',
      D400: hex(s.rpm, 2), D402: hex(s.speed * 100, 2), D411: hex((31 + 273.14) * 10, 2), D41F: hex(3.2 * 1000, 2),
    }[cmd.slice(2)];
    if (cmd.startsWith('22') && did) return `62${cmd.slice(2)}${did}`;
    if (cmd.startsWith('22')) return '7F2231';
    return '?';
  };
  const l = makeLink(raw => { const cmd = raw.trim(); const r = reply(cmd); setTimeout(() => l.onData(r + '\r\r>'), 40); });
  return l;
}
