/**
 * 1.29 (owner, 4 Dec 2026): a time zone in words people can check — "(GMT+04:00) Dubai — Asia/Dubai", and the
 * time there now. Offsets are read with Intl for the date given (today), so daylight saving is counted.
 */

/** Minutes ahead of GMT (negative: behind) in this zone at this moment. */
export function zoneOffsetMinutes(timeZone: string, at: Date = new Date()): number {
  const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /GMT([+-])(\d{1,2})(?::?(\d{2}))?/.exec(part);
  if (!m) return 0;
  const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === '-' ? -minutes : minutes;
}

/** "GMT+04:00" */
export function gmtOffset(timeZone: string, at: Date = new Date()): string {
  const off = zoneOffsetMinutes(timeZone, at);
  const abs = Math.abs(off);
  return `GMT${off < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** "Buenos Aires" for America/Argentina/Buenos_Aires. */
const cityOf = (timeZone: string) => (timeZone.split('/').pop() ?? timeZone).replace(/_/g, ' ');

/** "(GMT+04:00) Dubai — Asia/Dubai" */
export function zoneOptionLabel(timeZone: string, at: Date = new Date()): string {
  return `(${gmtOffset(timeZone, at)}) ${cityOf(timeZone)} — ${timeZone}`;
}

/** The zones as select options, sorted by offset, then by name. */
export function sortedZoneOptions(zones: string[], at: Date = new Date()): Array<{ value: string; label: string }> {
  return zones
    .map((z) => ({ value: z, label: zoneOptionLabel(z, at), offset: zoneOffsetMinutes(z, at), city: cityOf(z) }))
    .sort((a, b) => a.offset - b.offset || a.city.localeCompare(b.city, 'en') || a.value.localeCompare(b.value, 'en'))
    .map(({ value, label }) => ({ value, label }));
}

/** "6:42 AM" — the time in this zone now. */
export function zoneClock(timeZone: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(at);
}

/** "Asia/Muscat (GMT+04:00)" */
export function zoneSummary(timeZone: string, at: Date = new Date()): string {
  return `${timeZone} (${gmtOffset(timeZone, at)})`;
}

/** The line under the select: which zone the building's rooms show times in, and the time there now. */
export function zoneHelp(timeZone: string, at: Date = new Date()): string {
  return `Rooms in this building will show times in ${zoneSummary(timeZone, at)} — it is ${zoneClock(timeZone, at)} there now.`;
}

/**
 * The first choice, "the company's time zone", said plainly: the zone itself when the building's companies share
 * one; "Same as each company" (each listed in the help) when they don't.
 */
export function companyZoneChoice(companies: Array<{ name: string; timeZone: string }>, at: Date = new Date()): { label: string; help: string } {
  const zones = [...new Set(companies.map((c) => c.timeZone))];
  if (zones.length <= 1) {
    const zone = zones[0] ?? 'UTC';
    return { label: `Same as the company — ${zoneSummary(zone, at)}, now ${zoneClock(zone, at)}`, help: zoneHelp(zone, at) };
  }
  const each = companies.map((c) => `${c.name} — ${zoneSummary(c.timeZone, at)}, now ${zoneClock(c.timeZone, at)}`).join('; ');
  return { label: 'Same as each company', help: `Rooms in this building will show times in each company’s time zone: ${each}.` };
}
