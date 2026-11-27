// DPF health check: pure function, no DOM, no I/O, no imports.
// All thresholds are rough guides: Peugeot does not document these readings.

const SOOT_WATCH = 50; // %
const SOOT_ACT = 75;
const SOOT_VERY_HIGH = 95;
const GAP_WATCH = 1; // sinceKm / avgKm
const GAP_ACT = 1.3;
const FREQUENT_AVG_KM = 160; // about 100 mi
const LEFT_WATCH_KM = 8000;
const AGEING_WATCH = 80; // %
const AGEING_ACT = 100;
const MI_PER_KM = 0.621371;

// In steps order, cheapest first.
const STEPS = {
  drive: 'Take a 20–30 min run at a steady 50–60 mph, and do not switch off while a regeneration is running.',
  pipes: "Check the pressure sensor's rubber pipes for cracks or loose ends (a few pounds), then the sensor (about £30–60).",
  cleaner: "Try a fuel-additive DPF cleaner (about £10–20) with a long run; choose one that says it's safe for additive (FAP) systems.",
  forced: 'Ask a garage for a forced regeneration (about £50–100).',
  clean: 'Get a price for a professional off-van clean (about £150–300).',
  replace: 'Replace the DPF only if the cheaper steps have not worked.',
};
const GOOD_STEP = 'Nothing to do. Keep giving it a longer run now and then if you mostly do short trips.';

const PIPE_SENSOR = "Pressure sensor fault. Check the sensor's rubber pipes first (cracked or loose, a few pounds), then the sensor (about £30–60). The filter itself may be fine.";
const PRESSURE_DIFF = 'pressure difference too %. Check the pipes and sensor, then the filter.';

// [codes, advice, steps]
const DPF_CODES = [
  [['P2002'], 'efficiency below threshold. The filter may be damaged, or the sensor faulty; get a garage to check it.', ['pipes']],
  [['P242F'], "ash-blocked. Regeneration can't clear ash; get a professional clean or replace the filter.", ['clean', 'replace']],
  [['P2452', 'P2453', 'P2454', 'P2455'], PIPE_SENSOR, ['pipes']],
  [['P244A'], PRESSURE_DIFF.replace('%', 'low'), ['pipes']],
  [['P244B'], PRESSURE_DIFF.replace('%', 'high'), ['pipes']],
  [['P2458'], 'regeneration taking too long. Do longer runs, and have a garage check the Eolys additive level.', ['drive']],
  [['P2459'], 'regenerating too often. Look for causes of extra soot.', ['pipes']],
  [['P2463'], "soot-blocked. Do a long run; get a garage forced regeneration if it doesn't clear.", ['drive', 'cleaner', 'forced']],
];

const SOOT_CODES = [
  'P0400', 'P0401', 'P0402', 'P0403', 'P0404', 'P0405', 'P0406', 'P0407', 'P0408', 'P0409', // EGR
  'P0299', 'P0234', 'P2263', // boost
  'P0087', 'P0088', // fuel rail pressure
  'P0201', 'P0202', 'P0203', 'P0204', // injectors
];

const TITLES = {
  good: 'DPF looks healthy.',
  watch: 'DPF needs a little attention.',
  act: 'DPF needs action.',
  unknown: "Couldn't check the DPF: the van didn't report any usable DPF readings.",
};

const PLAUSIBLE_PCT = 150; // soot or ageing above this is a misread, not a verdict
const n0 = (x) => Math.round(x).toLocaleString('en-GB');
const mi = (km) => n0(km * MI_PER_KM);
const dist = (km) => `${mi(km)} mi (${n0(km)} km)`;
const pct = (n) => `${Math.round(n)} %`;

export function checkDpf({ soot, sinceKm, avgKm, leftKm, ageing, additiveG, capShort, capLong, codes = [], mil = null, regenActive = false }) {
  const items = [];
  const want = new Set();
  const add = (level, label, text, ...steps) => {
    items.push({ level, label, text });
    steps.forEach((s) => want.add(s));
  };
  const has = (v) => v !== undefined;
  for (const [label, v] of [['Soot level', soot], ['Thermal ageing', ageing]]) {
    if (has(v) && (v < 0 || v > PLAUSIBLE_PCT)) items.push({ level: 'info', label, text: `${pct(v)} doesn't look like a real reading, so it was left out.` });
  }
  if (soot < 0 || soot > PLAUSIBLE_PCT) soot = undefined;
  if (ageing < 0 || ageing > PLAUSIBLE_PCT) ageing = undefined;
  const answered = [soot, sinceKm, avgKm, leftKm, ageing].some(has);

  const count = [soot, sinceKm, avgKm, leftKm, ageing].filter(has).length;
  if (!answered) add('watch', 'DPF readings', "The engine computer didn't report DPF readings; the verdict is based on fault codes only.");
  else if (count < 3) add('info', 'DPF readings', `Only ${count} of 5 DPF readings came back, so this check is partial.`);
  if (regenActive) add('info', 'Regeneration', "A regeneration looks in progress, keep driving if you can, don't switch off.");

  if (has(soot)) {
    const v = `Soot ${pct(soot)}`;
    if (soot >= SOOT_VERY_HIGH) add('act', 'Soot level', `${v}, very high: if the run doesn't bring it down, a garage forced regeneration (about £50–100).`, 'drive', 'forced');
    else if (soot >= SOOT_ACT) add('act', 'Soot level', `${v}, high: do a 20–30 min run at a steady 50–60 mph now.`, 'drive');
    else if (soot >= SOOT_WATCH) add('watch', 'Soot level', `${v}: a regeneration is due soon; a 20–30 min run at a steady 50–60 mph helps.`, 'drive');
    else add('good', 'Soot level', `${v}, fine.`);
  }

  if (has(sinceKm)) {
    if (avgKm > 0) {
      const ratio = sinceKm / avgKm;
      const v = `${dist(sinceKm)}, ${pct(ratio * 100)} of the usual ${mi(avgKm)} mi gap`;
      if (ratio > GAP_ACT) add('act', 'Since last regeneration', `${v}. Regenerations may not be finishing: do longer runs, then check for codes.`, 'drive');
      else if (ratio > GAP_WATCH) add('watch', 'Since last regeneration', `${v}. A bit overdue.`, 'drive');
      else add('good', 'Since last regeneration', `${v}.`);
    } else add('info', 'Since last regeneration', `${dist(sinceKm)}.`);
  }

  if (has(avgKm) && avgKm > 0 && avgKm < FREQUENT_AVG_KM) {
    add('watch', 'Regeneration frequency', `Every ${dist(avgKm)} on average, which is very often: look for causes of extra soot (EGR, injectors, boost leaks) or a faulty DPF pressure sensor.`, 'pipes');
  }

  if (has(leftKm)) {
    const label = 'Distance before replacement';
    if (leftKm < 0) add('act', label, `${dist(-leftKm)} past its expected life: get a professional off-van clean (about £150–300) priced before buying a new filter.`, 'clean', 'replace');
    else if (leftKm < LEFT_WATCH_KM) add('watch', label, `${dist(leftKm)} left. Start budgeting for a professional clean.`, 'clean');
    else add('good', label, `${dist(leftKm)} left.`);
  }

  if (has(ageing)) {
    const v = `Ageing ${pct(ageing)}`;
    if (ageing >= AGEING_ACT) add('act', 'Thermal ageing', `${v}: the filter is worn out by this rough guide.`, 'clean', 'replace');
    else if (ageing >= AGEING_WATCH) add('watch', 'Thermal ageing', `${v}: the filter is getting old.`);
    else add('good', 'Thermal ageing', `${v}, fine.`);
  }

  if (has(additiveG)) add('info', 'Additive in filter', `${Math.round(additiveG * 10) / 10} g of Eolys additive collected.`);
  if (has(capShort)) add('info', 'Regeneration capability (short)', pct(capShort));
  if (has(capLong)) add('info', 'Regeneration capability (long)', pct(capLong));

  const present = new Set(codes.map((c) => c.toUpperCase()));
  let relevant = false;
  for (const [group, advice, steps] of DPF_CODES) {
    const found = group.filter((c) => present.has(c));
    if (!found.length) continue;
    relevant = true;
    add('act', 'Fault codes', `${found.join(', ')}: ${advice}`, ...steps);
  }
  const sooty = SOOT_CODES.filter((c) => present.has(c));
  if (sooty.length) {
    relevant = true;
    add(mil?.on ? 'act' : 'watch', 'Fault codes', `${sooty.join(', ')}: these cause extra soot. Fix this first, or the filter fills up again.`);
  }

  const levels = items.map((i) => i.level);
  const verdict = !answered && !relevant ? 'unknown'
    : levels.includes('act') ? 'act'
    : levels.includes('watch') ? 'watch'
    : 'good';

  // Findings with no matching step (soot-causing codes, ageing watch) rely on their item text.
  const steps = verdict === 'good' ? [GOOD_STEP] : Object.keys(STEPS).filter((k) => want.has(k)).map((k) => STEPS[k]);
  return { verdict, title: TITLES[verdict], items, steps };
}

export function selfTest(eq) {
  const ok = { soot: 20, sinceKm: 200, avgKm: 400, leftKm: 100000, ageing: 10 };
  const run = (o) => checkDpf({ ...ok, ...o });
  const item = (r, label) => r.items.find((i) => i.label === label);
  const stepsOf = (...keys) => keys.map((k) => STEPS[k]);

  const good = run({ additiveG: 12.34, capShort: 90, capLong: 80 });
  eq(good.verdict, 'good', 'all good');
  eq(good.title, TITLES.good, 'good title');
  eq(good.steps, [GOOD_STEP], 'good steps text');
  eq(good.items.filter((i) => i.level === 'info').length, 3, 'info items');

  eq(run({ soot: 49 }).verdict, 'good', 'soot 49');
  eq(run({ soot: 50 }).verdict, 'watch', 'soot watch');
  eq(run({ soot: 75 }).verdict, 'act', 'soot act');
  eq(run({ soot: 75 }).steps, stepsOf('drive'), 'soot act steps');
  eq(run({ soot: 95 }).steps, stepsOf('drive', 'forced'), 'soot very high steps');

  eq(run({ sinceKm: 400 }).verdict, 'good', 'gap 1');
  eq(run({ sinceKm: 520 }).verdict, 'watch', 'gap 1.3');
  eq(run({ sinceKm: 521 }).verdict, 'act', 'gap act');
  eq(item(run({ sinceKm: 341, avgKm: 460 }), 'Since last regeneration').text, '212 mi (341 km), 74 % of the usual 286 mi gap.', 'miles first');
  eq(run({ avgKm: 0 }).verdict, 'good', 'avg 0 not judged');

  const often = run({ avgKm: 150, sinceKm: 100 });
  eq(often.verdict, 'watch', 'avg < 160 watch');
  eq(item(often, 'Regeneration frequency').level, 'watch', 'frequency item');

  eq(run({ leftKm: 7999 }).verdict, 'watch', 'left watch');
  eq(run({ leftKm: -1 }).verdict, 'act', 'left negative');
  eq(run({ leftKm: -1 }).steps, stepsOf('clean', 'replace'), 'left negative steps');

  eq(run({ ageing: 80 }).verdict, 'watch', 'ageing watch');
  eq(run({ ageing: 100 }).verdict, 'act', 'ageing act');
  eq(run({ ageing: 7950 }).verdict, 'good', 'implausible ageing ignored');
  eq(item(run({ ageing: 7950 }), 'Thermal ageing').text, "7950 % doesn't look like a real reading, so it was left out.", 'implausible ageing shown');
  eq(checkDpf({ soot: 900 }).verdict, 'unknown', 'implausible soot alone: unknown');
  eq(item(checkDpf({ soot: 20 }), 'DPF readings').text, 'Only 1 of 5 DPF readings came back, so this check is partial.', 'partial readings noted');
  eq(checkDpf({ soot: 20 }).verdict, 'good', 'partial readings do not change verdict');
  eq(item(run({}), 'DPF readings'), undefined, 'full readings: no partial note');
  eq(item(run({ leftKm: 95008 }), 'Distance before replacement').text, '59,035 mi (95,008 km) left.', 'thousands separators');

  for (const [group] of DPF_CODES) {
    for (const code of group) {
      const r = run({ codes: [code] });
      eq(r.verdict, 'act', `${code} act`);
      eq(item(r, 'Fault codes').text.startsWith(`${code}: `), true, `${code} text`);
    }
  }
  eq(run({ codes: ['P0420'] }).verdict, 'good', 'unrelated code ignored');

  eq(run({ codes: ['P0401'], mil: { on: false, count: 1 } }).verdict, 'watch', 'soot code, light off');
  eq(run({ codes: ['P0401'], mil: { on: true, count: 1 } }).verdict, 'act', 'soot code, light on');
  eq(run({ codes: ['P0401', 'P0299'] }).items.filter((i) => i.label === 'Fault codes').length, 1, 'soot codes grouped');

  const regen = run({ regenActive: true });
  eq(item(regen, 'Regeneration').level, 'info', 'regen info');
  eq(regen.verdict, 'good', 'regen does not change verdict');

  const none = checkDpf({});
  eq(none.verdict, 'unknown', 'nothing: unknown');
  eq(none.title, TITLES.unknown, 'unknown title');
  eq(none.steps, [], 'unknown steps');
  const blocked = checkDpf({ codes: ['P2463'] });
  eq(blocked.verdict, 'act', 'no readings plus P2463');
  eq(blocked.items[0].level, 'watch', 'no readings item');

  eq(run({ soot: 96, leftKm: -5, codes: ['P242F', 'P2463', 'P2453'] }).steps,
    stepsOf('drive', 'pipes', 'cleaner', 'forced', 'clean', 'replace'), 'steps de-duplicated and in order');
}
