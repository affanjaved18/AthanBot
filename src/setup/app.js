import './vendor/web-awesome/components.js';
import { hijriDate } from './calendar.js';

const token = location.hash.slice(1);
const form = document.querySelector('#settings');
const message = document.querySelector('#message');
const field = name => form.elements.namedItem(name) || form.querySelector('[name="' + name + '"]');
const byId = id => document.getElementById(id);
const names = { fajr: 'Fajr', dhuhr: 'Dhuhr', asr: 'Asr', maghrib: 'Maghrib', isha: 'Isha' };
const methodNames = {
  MuslimWorldLeague: 'Muslim World League', NorthAmerica: 'ISNA (North America)',
  MoonsightingCommittee: 'Moonsighting Committee', Egyptian: 'Egyptian General Authority of Survey',
  UmmAlQura: 'Umm al-Qura, Makkah',
};
const ruleNames = {
  MethodDefault: 'Use the method’s default', MiddleOfTheNight: 'Middle of the night',
  SeventhOfTheNight: 'One seventh of the night', TwilightAngle: 'Twilight angle',
  Unresolved: 'Skip times that cannot be calculated', AqrabBalad: 'Nearest usable latitude',
  AqrabYaum: 'Nearest usable date',
};
let state;
let page = 0;
let view;
let manualPlayback = false;
let stopCheck = 0;
let refresh = 0;
let historyKey;
let scheduleKey;
let scheduleEnabled;
let nextAthan;
let prayerToSkip;
let savedDraft;
const desktop = (action, data = {}) => window.webkit?.messageHandlers?.athanbot?.postMessage({ action, ...data });

function showPage(next) {
  page = next;
  for (const section of form.querySelectorAll('[data-page]')) section.hidden = Number(section.dataset.page) !== page;
  for (const button of byId('steps').querySelectorAll('button')) {
    if (Number(button.dataset.step) === page) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  }
  const onboarding = !state.configured;
  byId('back').hidden = !onboarding || page === 0;
  byId('next').hidden = !onboarding || page === 2;
  form.querySelector('[type=submit]').hidden = onboarding && page !== 2;
  window.scrollTo(0, 0);
}

function visit(next) {
  if (!state.configured && next > page && !validateForm(next)) return;
  showPage(next);
  if (next === 1 && state.desktop) void loadPaired();
}

function validateForm(before = 3) {
  const invalid = [...form.elements].find(control => {
    const panel = control.closest('[data-page]');
    return panel && Number(panel.dataset.page) < before && !control.validity.valid;
  });
  if (!invalid) return true;
  showPage(Number(invalid.closest('[data-page]').dataset.page));
  const disclosure = invalid.closest('details');
  if (disclosure) disclosure.open = true;
  invalid.reportValidity();
  return false;
}

function navigate(next, focus = false) {
  view = next;
  for (const name of ['today', 'schedule', 'history', 'settings']) byId(name + '-view').hidden = name !== view;
  for (const button of byId('navigation').querySelectorAll('button')) {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (view === 'settings' && page === 1 && state.desktop) void loadPaired();
  if (state.configured) void refreshDashboard().catch(error => status(error.message, true));
  window.scrollTo(0, 0);
  if (focus) {
    const heading = byId(view + '-view').querySelector('h2');
    heading.tabIndex = -1;
    heading.focus();
  }
}

async function wakeStatus() {
  const { available } = await api('/wake-status');
  byId('install-wake').hidden = available;
  if (!available) field('wake').checked = false;
  for (const element of [field('wake'), byId('sleep'), byId('sleep-status')]) element.disabled = !available;
  byId('wake-instructions').textContent = available
    ? 'Test with the lid closed and the charger unplugged before relying on sleep playback.'
    : 'Enable sleep playback to test whether this Mac can play with the lid closed on battery.';
  return available;
}

async function loadPaired() {
  const paired = await api('/paired').catch(() => []);
  const address = field('bluetoothAddress').value;
  const entries = paired.map(speaker => ({ id: speaker.address, label: speaker.name }));
  if (address && !entries.some(entry => entry.id === address)) entries.push({ id: address, label: address });
  options(byId('paired'), [{ id: '', label: 'Leave connection to macOS' }, ...entries], address);
}

window.athanbotLocationResult = result => {
  byId('find-city').disabled = false;
  if (result.error) return status(result.error, true);
  field('latitude').value = result.latitude;
  field('longitude').value = result.longitude;
  if (result.timeZone) field('timeZone').value = result.timeZone;
  syncDraftIndicator();
  byId('found-city').textContent = 'Location found · ' + result.label;
  status('Check that this is your location before continuing.');
};

window.athanbotWakeResult = async result => {
  byId('install-wake').disabled = false;
  if (result.error) return status(result.error, true);
  try {
    if (!await wakeStatus()) return status('The Mac did not authorize the wake helper. Try enabling sleep playback again.', true);
    status('Wake scheduling is ready to test.');
  } catch (error) {
    status(error.message, true);
  }
};

async function api(path, data) {
  const headers = { 'X-AthanBot-Token': token };
  const file = data instanceof File;
  if (!file) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, {
    method: 'POST', headers, body: file ? data : JSON.stringify(data || {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function status(text, error = false) {
  message.textContent = text;
  message.classList.toggle('error', error);
}

function options(select, entries, value) {
  const items = entries.map(({ id, label }) => {
    if (select.localName === 'select') return new Option(label, id);
    const option = document.createElement('wa-option');
    option.value = id || 'none';
    option.textContent = label;
    return option;
  });
  select.replaceChildren(...items);
  const selected = entries.some(entry => entry.id === value) ? value : entries[0]?.id;
  select.value = select.localName === 'wa-select' ? selected || 'none' : selected ?? '';
}

function dynamicField(parent, label, name, element) {
  const wrapper = document.createElement('label');
  wrapper.append(label, element);
  element.name = name;
  parent.append(wrapper);
  return element;
}

function library(entries, saved = {}) {
  for (const track of ['default', ...state.prayers]) {
    const select = field('track-' + track);
    options(select, [
      track === 'default' ? state.recommended : { id: '', label: 'Use default recording' },
      ...entries,
    ], saved[track] ?? select.value);
  }
}

function devices(entries, primary = audioInput().device, fallback = audioInput().fallback, labels = {}) {
  for (const [id, savedLabel] of [[primary, labels.deviceLabel], [fallback, labels.fallbackLabel]]) {
    if (id && !entries.some(entry => entry.id === id)) {
      const label = savedLabel || id;
      const reconnect = id === primary && field('bluetoothAddress').value;
      entries = [...entries, { id, label: label + (reconnect ? ' (connects at playback)' : ' (currently unavailable)') }];
    }
  }
  options(field('device'), entries, primary);
  options(field('fallback'), [{ id: '', label: 'Skip if preferred speaker is unavailable' }, ...entries], fallback);
}

function input() {
  const values = new FormData(form);
  return {
    latitude: values.get('latitude'), longitude: values.get('longitude'), timeZone: values.get('timeZone'),
    method: values.get('method'), asr: values.get('asr'), highLatitude: values.get('highLatitude'),
    polar: values.get('polar'), offsets: Object.fromEntries(state.prayers.map(name => [name, values.get('offset-' + name)])),
    audio: Object.fromEntries(['default', ...state.prayers].map(name => [name, values.get('track-' + name)])),
    volumes: Object.fromEntries(state.prayers.map(name => [name, values.get('volume-' + name)])),
    ...audioInput(), ...speakerLabels(), wake: field('wake').checked, enable: field('enable').checked,
  };
}

function speakerLabels() {
  return Object.fromEntries(['device', 'fallback'].map(name => [
    name + 'Label', field(name).selectedOptions?.[0]?.textContent.replace(/ \((currently unavailable|connects at playback)\)$/, '') || '',
  ]));
}

const outcomes = { playing: 'Playing', played: 'Played', stopped: 'Stopped', missed: 'Missed · playback window passed', failed: 'Failed', skipped: 'Skipped once', unknown: 'Playback result unknown' };

const dayLabel = (day, options) => new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' })
  .format(new Date(day + 'T12:00:00Z'));

function prayerTime(at, day, timeZone) {
  if (at === null) return 'Unavailable';
  const time = new Intl.DateTimeFormat(undefined, { timeZone, timeStyle: 'short' }).format(at);
  const actual = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(at);
  return time + (actual > day ? ' (+1 day)' : actual < day ? ' (−1 day)' : '');
}

function renderWeek(table, days, timeZone, next, skipped = new Set()) {
  table.replaceChildren();
  const header = table.createTHead().insertRow();
  for (const name of ['Date', ...state.prayers.map(prayer => names[prayer])]) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = name;
    header.append(cell);
  }
  const body = table.createTBody();
  for (const [index, events] of days.entries()) {
    const row = body.insertRow();
    const day = events[0].day;
    if (!index) row.classList.add('current-day');
    const label = document.createElement('th');
    label.scope = 'row';
    label.textContent = dayLabel(day, { weekday: 'short', month: 'short', day: 'numeric' });
    label.append(Object.assign(document.createElement('small'), { className: 'hijri-date', textContent: hijriDate(day) }));
    row.append(label);
    for (const event of events) {
      const cell = row.insertCell();
      cell.textContent = prayerTime(event.at, day, timeZone);
      if (skipped.has(event.id)) {
        cell.append(Object.assign(document.createElement('small'), { textContent: 'Skipped', className: 'skipped-label' }));
      }
      if (event.id === next?.id) {
        cell.classList.add('next-cell');
        cell.setAttribute('aria-label', 'Next prayer: ' + names[event.prayer] + ', ' + cell.textContent);
      }
    }
  }
}

function renderHistory(history, format) {
  const key = JSON.stringify(history) + format.resolvedOptions().timeZone;
  if (key === historyKey) return;
  historyKey = key;
  const expanded = new Set([...byId('playback-history').querySelectorAll('details[open]')].map(element => element.dataset.event));
  byId('empty-history').hidden = history.length > 0;
  const container = byId('playback-history');
  container.replaceChildren();
  const groups = new Map();
  const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: format.resolvedOptions().timeZone, dateStyle: 'short' });
  for (const { id, prayer, at, outcome, output, detail } of history) {
    const day = dayFormat.format(at);
    if (!groups.has(day)) {
      const heading = document.createElement('h3');
      heading.textContent = dayLabel(day, { weekday: 'long', month: 'short', day: 'numeric' });
      heading.append(Object.assign(document.createElement('small'), { className: 'hijri-date', textContent: hijriDate(day) }));
      const list = document.createElement('ul');
      list.className = 'history';
      groups.set(day, list);
      container.append(heading, list);
    }
    const item = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = names[prayer] || 'Scheduled test';
    const result = document.createElement('span');
    result.className = 'history-result';
    result.textContent = (outcomes[outcome] || 'Unknown result')
      + (output ? ' · ' + output.label + (output.fallback ? ' (fallback)' : '') : '');
    const date = document.createElement('time');
    date.dateTime = new Date(at).toISOString();
    date.textContent = format.format(at);
    if (detail || ['failed', 'missed', 'unknown'].includes(outcome)) {
      const disclosure = document.createElement('details');
      disclosure.dataset.event = id;
      disclosure.open = expanded.has(id);
      const summary = document.createElement('summary');
      summary.append(title, result, date);
      const note = document.createElement('p');
      note.textContent = detail || (outcome === 'missed' ? 'The scheduler could not start playback within one minute of the scheduled time.' : 'No further details were recorded.');
      disclosure.append(summary, note);
      item.append(disclosure);
    } else {
      const row = document.createElement('div');
      row.className = 'history-row';
      row.append(title, result, date);
      item.append(row);
    }
    groups.get(day).append(item);
  }
}

function updateCountdown() {
  const minutes = nextAthan ? Math.ceil((nextAthan.at - Date.now()) / 60_000) : 0;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  byId('next-countdown').textContent = minutes > 0
    ? 'In ' + [hours ? hours + ' hr' : '', remaining ? remaining + ' min' : ''].filter(Boolean).join(' ')
    : '';
}

function syncDraftIndicator() {
  if (!state || savedDraft === undefined) return;
  byId('unsaved-changes').hidden = !state.configured || savedDraft === draft();
}

function draft() {
  const { deviceLabel, fallbackLabel, ...settings } = input();
  return JSON.stringify(settings);
}

async function refreshDashboard() {
  const request = ++refresh;
  const { running, next, speaker, history, tests, days, skipped, timeZone, scheduleEnabled: enabled } = await api('/status');
  if (request !== refresh || !days.length) return;
  scheduleEnabled = enabled;
  const toggle = byId('toggle-schedule');
  toggle.textContent = scheduleEnabled ? 'Disable all schedules' : 'Enable all schedules';
  toggle.hidden = false;
  const format = new Intl.DateTimeFormat(undefined, { timeZone, dateStyle: 'medium', timeStyle: 'short' });
  const clock = new Intl.DateTimeFormat(undefined, { timeZone, timeStyle: 'short' });
  const today = days[0][0].day;
  nextAthan = next;
  updateCountdown();
  const skippedIds = new Set(skipped);
  byId('skip-action').hidden = !next;
  if (!next || prayerToSkip?.id !== next.id) byId('confirm-skip').open = false;
  byId('today-date').textContent = dayLabel(today, { weekday: 'long', month: 'long', day: 'numeric' });
  byId('today-hijri').textContent = hijriDate(today);
  byId('today-zone').textContent = timeZone.replaceAll('_', ' ');
  byId('schedule-zone').textContent = timeZone.replaceAll('_', ' ');
  const scheduler = byId('scheduler-status');
  scheduler.textContent = running ? 'Scheduler running' : 'Scheduler offline';
  scheduler.classList.toggle('running', running);
  byId('scheduler-help').hidden = running || !scheduleEnabled;
  byId('next-label').hidden = !scheduleEnabled;
  byId('next-prayer').textContent = !scheduleEnabled ? 'Scheduled Athans disabled' : (next ? names[next.prayer] : 'No upcoming prayer');
  const nextDate = next && new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(next.at);
  byId('next-time').textContent = next ? clock.format(next.at) : '';
  byId('next-date').textContent = nextDate && nextDate !== today
    ? dayLabel(nextDate, { weekday: 'long', month: 'short', day: 'numeric' }) + ' · ' + hijriDate(nextDate) : '';
  byId('skip-prayer').textContent = next ? names[next.prayer] + ' · ' + format.format(next.at) : '';
  let availability = '';
  if (speaker?.bluetooth && speaker.available) availability = ' · Connected';
  if (speaker?.available === false) availability = speaker.reconnect ? ' · Will connect at playback' : ' · Unavailable';
  byId('scheduled-speaker').textContent = speaker ? speaker.label + availability
    + (speaker.fallback ? ' · Fallback: ' + speaker.fallback : '') : 'Choose a speaker in settings';
  byId('pending-tests').hidden = tests.length === 0;
  byId('pending-tests').textContent = tests.map(test => test.at > Date.now()
    ? 'Test scheduled for ' + format.format(test.at)
    : 'Test due · waiting for scheduler').join(' · ');
  byId('today-prayers').replaceChildren(...days[0].map(event => {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = names[event.prayer];
    if (event.id === next?.id) {
      row.classList.add('current-prayer');
      label.append(Object.assign(document.createElement('small'), { textContent: 'Next' }));
    }
    if (event.at !== null && event.at <= Date.now()) row.classList.add('past-prayer');
    if (skippedIds.has(event.id)) label.append(Object.assign(document.createElement('small'), { textContent: 'Skipped' }));
    const time = document.createElement('span');
    time.textContent = prayerTime(event.at, event.day, timeZone);
    row.append(label, time);
    return row;
  }));
  const key = JSON.stringify([days, timeZone, next?.id, skipped]);
  if (key !== scheduleKey) {
    renderWeek(byId('schedule-times'), days, timeZone, next, skippedIds);
    scheduleKey = key;
  }
  renderHistory(history, clock);
}

async function refreshStop() {
  const check = ++stopCheck;
  const playback = await api('/now-playing');
  if (check !== stopCheck) return;
  byId('playback-bar').hidden = !playback && !manualPlayback;
  byId('stop-playback').hidden = !playback;
  const indicator = byId('now-playing');
  indicator.hidden = !playback && !manualPlayback;
  const labels = { 'speaker-test': 'Speaker test', 'scheduled-test': 'Scheduled test', 'sleep-test': 'Sleep test', manual: 'Athan' };
  const name = playback && (names[playback.prayer] || labels[playback.kind] || 'Athan');
  indicator.textContent = name ? name + (playback.output ? ' · ' + playback.output.label : '') : 'Preparing playback…';
}

setInterval(() => {
  if (!document.hidden && state?.configured) void refreshDashboard().catch(() => {});
}, 15_000);
setInterval(() => {
  if (!document.hidden && state) {
    updateCountdown();
    void refreshStop().catch(() => {});
  }
}, 2000);

function audioInput() {
  return {
    device: field('device').value ?? 'auto',
    fallback: field('fallback').value === 'none' ? '' : field('fallback').value ?? '',
    defaultVolume: Number(field('defaultVolume').value),
    bluetoothAddress: field('bluetoothAddress').value, track: field('track-default').value,
  };
}

function action(id, run) {
  const element = byId(id);
  element.addEventListener(id === 'import' ? 'change' : 'click', async () => {
    element.disabled = true;
    try {
      await run();
    } catch (error) {
      status(error.message, true);
    } finally {
      element.disabled = false;
    }
  });
}

async function initialize() {
  state = await api('/state');
  const settings = state.settings;
  field('defaultVolume').value = settings.defaultVolume;
  updateVolumeLabel();
  for (const key of ['latitude', 'longitude', 'timeZone', 'asr', 'bluetoothAddress']) field(key).value = settings[key];
  field('wake').checked = settings.wake;
  field('enable').checked = (!state.configured || state.enabled) && !state.startupError;
  if (state.desktop) {
    document.body.classList.add('desktop');
    for (const id of ['city-lookup', 'bluetooth-settings', 'paired-picker', 'play-now']) byId(id).hidden = false;
    byId('bluetooth-address').hidden = true;
    byId('startup-note').textContent = 'Allow background playback to hear the Athan when the app window is closed. Reopen AthanBot any time to change settings.';
    form.querySelector('[type=submit]').textContent = state.configured ? 'Save changes' : 'Finish setup';
    void wakeStatus().catch(() => { byId('install-wake').hidden = false; });
  }
  byId('mac').hidden = !state.mac;
  if (state.windows) {
    field('bluetoothAddress').value = '';
    byId('bluetooth-address').hidden = true;
    byId('startup-note').textContent = 'AthanBot starts when you sign in to Windows. Keep the computer awake for scheduled playback.';
  }
  byId('bluetooth-playback-note').hidden = !state.mac;
  byId('time-zones').replaceChildren(...state.timeZones.map(zone => new Option(zone)));
  options(field('method'), [{ id: '', label: 'Choose a method' },
    ...state.methods.map(id => ({ id, label: methodNames[id] || id }))], settings.method || (state.desktop ? 'MuslimWorldLeague' : ''));
  for (const [name, choices] of [['highLatitude', state.highLatitudeRules], ['polar', state.polarRules]]) {
    options(field(name), choices.map(id => ({ id, label: ruleNames[id] })), settings[name]);
  }
  for (const prayer of state.prayers) {
    const offset = dynamicField(byId('offsets'), names[prayer] + ' offset in minutes', 'offset-' + prayer, document.createElement('input'));
    Object.assign(offset, { type: 'number', min: -120, max: 120, step: 1, value: settings.offsets[prayer] ?? 0 });
    const row = document.createElement('div');
    row.className = 'prayer-audio-row';
    const title = document.createElement('strong');
    title.textContent = names[prayer];
    row.append(title);
    dynamicField(row, names[prayer] + ' recording', 'track-' + prayer, document.createElement('select'));
    const volume = dynamicField(row, names[prayer] + ' volume (%)', 'volume-' + prayer, document.createElement('input'));
    Object.assign(volume, { type: 'number', min: 0, max: 100, step: 1, value: settings.volumes[prayer] ?? '', placeholder: '50' });
    byId('prayer-audio').append(row);
  }
  dynamicField(byId('default-track'), 'Default Athan', 'track-default', document.createElement('select')).required = true;
  if (state.desktop && !settings.asr) field('asr').value = 'standard';
  library(state.library, settings.audio);
  const outputId = id => state.desktop ? id.replace(/^avfoundation\//, 'coreaudio/') : id;
  devices(Array.isArray(state.devices) ? state.devices : [{ id: 'auto', label: 'System default' }], outputId(settings.device), outputId(settings.fallback), settings);
  byId('import').accept = state.audioExtensions.map(extension => '.' + extension).join(',');
  byId('settings-title').textContent = state.configured ? 'Settings' : 'Set up AthanBot';
  form.querySelector('[type=submit]').textContent = state.configured ? 'Save changes' : 'Finish setup';
  byId('navigation').hidden = !state.configured;
  byId('scheduled-test').hidden = !state.configured;
  savedDraft = draft();
  showPage(0);
  navigate(state.configured ? 'today' : 'settings');
  void refreshStop().catch(() => {});
  const outputError = state.desktop ? 'Could not list audio outputs. Try refreshing speakers.' : 'Speaker list unavailable. Install mpv and refresh speakers.';
  const error = state.startupError || (Array.isArray(state.devices) ? '' : outputError);
  status(error, Boolean(error));
  syncDraftIndicator();
}

for (const button of byId('navigation').querySelectorAll('button')) {
  button.addEventListener('click', () => navigate(button.dataset.view, true));
}
byId('startup-settings').addEventListener('click', () => {
  showPage(2);
  navigate('settings', true);
});
action('scheduled-test', async () => {
  await api('/scheduled-test');
  await refreshDashboard();
  status('Test scheduled with your saved recording and speaker. You can close this window.');
});
action('toggle-schedule', async () => {
  const { scheduleEnabled: enabled } = await api('/schedule-playback', { enabled: !scheduleEnabled });
  await refreshDashboard();
  status(enabled ? 'Scheduled Athans enabled.' : 'Scheduled Athans disabled.');
});
byId('skip-next').addEventListener('click', () => {
  prayerToSkip = nextAthan;
  if (!prayerToSkip) return;
  byId('confirm-skip-button').textContent = 'Skip ' + names[prayerToSkip.prayer] + ' once';
  byId('skip-description').textContent = byId('skip-prayer').textContent + ' will be skipped once.';
  byId('skip-error').textContent = '';
  byId('confirm-skip').open = true;
});
action('confirm-skip-button', async () => {
  const prayer = prayerToSkip;
  try {
    await api('/skip-next', { id: prayer.id });
  } catch (error) {
    byId('skip-error').textContent = error.message;
    return;
  }
  byId('confirm-skip').open = false;
  await refreshDashboard();
  status('Skipped the upcoming ' + names[prayer.prayer] + ' Athan.');
});
action('devices', async () => {
  devices(await api('/devices'), audioInput().device, audioInput().fallback, speakerLabels());
  if (state.desktop) await loadPaired();
  status('Speaker list refreshed.');
});
action('preview', async () => {
  const settings = input();
  const events = await api('/preview', settings);
  const format = new Intl.DateTimeFormat(undefined, { timeZone: settings.timeZone, dateStyle: 'medium', timeStyle: 'short' });
  const list = byId('times');
  list.replaceChildren(...events.flatMap(({ prayer, at }) => {
    const label = document.createElement('dt');
    const time = document.createElement('dd');
    label.textContent = names[prayer];
    time.textContent = at === null ? 'Unavailable' : format.format(at);
    if (at !== null) time.append(Object.assign(document.createElement('small'), {
      className: 'hijri-date', textContent: hijriDate(new Intl.DateTimeFormat('sv-SE', { timeZone: settings.timeZone, dateStyle: 'short' }).format(at)),
    }));
    return [label, time];
  }));
  list.hidden = false;
  byId('weekly-preview').hidden = true;
  status('Preview uses the configured location and prayer conventions.');
});
action('preview-week', async () => {
  const settings = input();
  const days = await api('/preview', { ...settings, days: 7 });
  renderWeek(byId('weekly-times'), days, settings.timeZone);
  byId('times').hidden = true;
  byId('weekly-preview').hidden = false;
});
action('alafasy', async () => {
  status('Downloading the Alafasy recording…');
  const result = await api('/alafasy');
  library(result.library, { default: result.id });
  syncDraftIndicator();
  status('Alafasy is selected as the default. Save setup to apply it.');
});
action('import', async () => {
  const element = byId('import');
  const file = element.files[0];
  if (!file) return;
  try {
    if (file.size > 32 * 1024 * 1024) throw new Error('Choose an audio file under 32 MiB.');
    status('Checking the recording…');
    const result = await api('/upload?name=' + encodeURIComponent(file.name), file);
    const selected = field('track-default').value;
    library(result.library, selected === state.recommended.id ? { default: result.id } : {});
    syncDraftIndicator();
    status('Recording imported. Choose which prayers should use it.');
  } finally {
    element.value = '';
  }
});
async function previewPlayback(full, saved = false) {
  if (manualPlayback) return;
  manualPlayback = true;
  void refreshStop().catch(() => {});
  const feedback = saved ? (message, error = false) => {
    const element = byId('speaker-feedback');
    element.textContent = message;
    element.classList.toggle('error', error);
  } : status;
  feedback(full ? 'Starting playback…' : 'Testing the selected speaker…');
  try {
    const { stopped, output } = await (saved ? api('/test-speaker') : api('/play', { ...audioInput(), full }));
    feedback(stopped ? 'Athan stopped.' : 'Played on ' + output.label + (output.fallback ? ' (fallback).' : '.'));
  } catch (error) {
    feedback(error.message, true);
  } finally {
    manualPlayback = false;
    void refreshStop().catch(() => {});
  }
}

action('test-speaker', () => previewPlayback(false, true));
action('play', () => previewPlayback(false));
action('play-now', () => previewPlayback(true));
action('stop-playback', async () => {
  const { stopped } = await api('/stop-playback');
  status(stopped ? 'Stop requested.' : 'No Athan is playing.');
});
action('sleep', async () => {
  const result = await api('/sleep', { ...audioInput(), seconds: Number(field('sleepDelay').value) * 60 });
  status('Scheduled for ' + new Date(result.at).toLocaleString() + '. Close the lid and leave the setup process running.');
});
action('sleep-status', async () => {
  const result = await api('/sleep-status');
  status(result.result || (result.running ? 'Sleep test pending.' : 'No sleep test scheduled.'));
});
function updateVolumeLabel() {
  byId('default-volume-value').textContent = field('defaultVolume').value + '%';
}
field('defaultVolume').addEventListener('input', updateVolumeLabel);
form.addEventListener('input', syncDraftIndicator);
form.addEventListener('change', syncDraftIndicator);
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!validateForm()) return;
  const button = form.querySelector('[type=submit]');
  button.disabled = true;
  try {
    status('Saving setup…');
    const values = input();
    const submitted = draft();
    const result = await api('/save', values);
    if (draft() === submitted) {
      library(result.library, result.settings.audio);
      savedDraft = draft();
    } else {
      savedDraft = submitted;
    }
    const onboarding = !state.configured;
    state.configured = true;
    syncDraftIndicator();
    byId('navigation').hidden = false;
    byId('scheduled-test').hidden = false;
    byId('settings-title').textContent = 'Settings';
    button.textContent = 'Save changes';
    status(field('enable').checked ? 'Settings saved and automatic startup enabled.' : 'Settings saved.');
    showPage(page);
    navigate(onboarding ? 'today' : 'settings');
  } catch (error) {
    status(error.message, true);
  } finally {
    button.disabled = false;
  }
});

for (const button of byId('steps').querySelectorAll('button')) {
  button.addEventListener('click', () => visit(Number(button.dataset.step)));
}
byId('back').addEventListener('click', () => visit(page - 1));
byId('next').addEventListener('click', () => visit(page + 1));
byId('paired').addEventListener('change', () => { field('bluetoothAddress').value = byId('paired').value === 'none' ? '' : byId('paired').value ?? ''; syncDraftIndicator(); });
byId('bluetooth-settings').addEventListener('click', () => desktop('bluetooth'));
byId('find-city').addEventListener('click', () => {
  byId('find-city').disabled = true;
  status('Finding your city…');
  desktop('location', { query: byId('city').value });
});
byId('install-wake').addEventListener('click', () => {
  byId('install-wake').disabled = true;
  desktop('installWake');
});

initialize().catch(error => status(error.message, true));
