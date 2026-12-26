// Display projection only: stored requests, approvals and balances are never changed.
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + 'T12:00:00Z')) && new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) === value;
const addDay = day => new Date(Date.parse(day + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
const weekday = day => new Date(day + 'T12:00:00Z').getUTCDay();
const key = (...parts) => JSON.stringify(parts);
const shift = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/** The eleven French public holidays of a year, as ISO dates. */
const holidayCache = new Map();
export function publicHolidays(year) {
  if (!holidayCache.has(year)) {
    const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),
      g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451);
    const month=Math.floor((h+l-7*m+114)/31),date=(h+l-7*m+114)%31+1,pad=n=>String(n).padStart(2,'0');
    const easter=`${year}-${pad(month)}-${pad(date)}`;
    holidayCache.set(year, [`${year}-01-01`,shift(easter,1),`${year}-05-01`,`${year}-05-08`,shift(easter,39),shift(easter,50),
      `${year}-07-14`,`${year}-08-15`,`${year}-11-01`,`${year}-11-11`,`${year}-12-25`]);
  }
  return holidayCache.get(year);
}
export const isHoliday = day => validDate(day) && publicHolidays(Number(day.slice(0, 4))).includes(day);
const offDay = day => [0, 6].includes(weekday(day)) || isHoliday(day);

/**
 * Leave days actually deducted, one entry per person, date, type and status.
 * - A public holiday is not deducted (days: 0).
 * - Exception for paid leave: a Thursday afternoon off before a Friday holiday also deducts that Friday and the Saturday.
 *   Any other Thursday counts for itself only.
 * - Collective agreement: a Friday afternoon of paid leave (alone or with the morning) deducts the Saturday, even
 *   when that Saturday is a holiday. A Friday morning alone does not.
 * Deducted days that nobody recorded carry `source`, the recorded day that causes them.
 */
export function leaveDays(raw = []) {
  const groups = new Map();
  const insert = c => {
    if (!validDate(c.date) || !['AM', 'PM'].includes(c.half) || ['Refusé', 'Annulé'].includes(c.statut)) return;
    const id = key(c.matricule, c.date, c.type, c.statut);
    if (!groups.has(id)) groups.set(id, {matricule:c.matricule, date:c.date, type:c.type, statut:c.statut, halves:new Set()});
    groups.get(id).halves.add(c.half);
  };
  for (const c of raw) {
    if (c.date && c.half) insert(c);
    else if (validDate(c.dateDebut) && validDate(c.dateFin) && c.dateFin >= c.dateDebut) {
      for (let day = c.dateDebut; day <= c.dateFin; day = addDay(day)) {
        if (![0, 6].includes(weekday(day))) for (const half of ['AM', 'PM']) insert({...c, date:day, half});
      }
    }
  }
  let daily = [...groups.values()].map(c => isHoliday(c.date)
    ? {...c, halves:[...c.halves].sort(), days:0, holiday:true}
    : {...c, halves:[...c.halves].sort(), days:c.halves.size / 2});
  const occupied = new Set(daily.map(c => key(c.matricule, c.date)));
  const lastDays = new Map();
  for (const c of daily.filter(c => c.type === 'Congés payés' && !c.holiday && [4, 5].includes(weekday(c.date)))) {
    const id = key(c.matricule, c.date);
    if (!lastDays.has(id)) lastDays.set(id, []);
    lastDays.get(id).push(c);
  }
  for (const items of lastDays.values()) {
    const friday = weekday(items[0].date) === 5;
    // Continuity: only an afternoon off runs into the following days.
    const causes = items.filter(c => c.halves.includes('PM'));
    if (!causes.length) continue;
    const first = causes.find(c => c.statut !== 'Validé') || causes[0], next = addDay(first.date);
    const add = (date, reason) => {
      if (occupied.has(key(first.matricule, date))) return;
      daily.push({...first, date, halves:['AM', 'PM'], days:1, ...reason, source:first.date});
      occupied.add(key(first.matricule, date));
    };
    if (friday) { add(next, {countedSaturday:true}); continue; }
    if (!isHoliday(next)) continue;
    // Older requests may hold records on the holiday itself: they are replaced, never added to.
    const recorded = daily.filter(c => c.matricule === first.matricule && c.date === next);
    if (recorded.some(c => c.type !== 'Congés payés')) continue;
    daily = daily.filter(c => !recorded.includes(c)); occupied.delete(key(first.matricule, next));
    add(next, {countedHoliday:true}); add(addDay(next), {countedSaturday:true});
  }
  return daily.sort((a,b) => a.date.localeCompare(b.date));
}

export function leavePeriods(raw = []) {
  const daily = leaveDays(raw);
  const occupied = new Set(daily.map(c => key(c.matricule, c.date)));
  const compatible = new Map();
  for (const c of daily) {
    const id = key(c.matricule, c.type, c.statut);
    if (!compatible.has(id)) compatible.set(id, []);
    compatible.get(id).push(c);
  }
  const result = [];
  for (const entries of compatible.values()) {
    entries.sort((a,b) => a.date.localeCompare(b.date));
    let period;
    for (const entry of entries) {
      const previous = period?.entries.at(-1);
      let joins = !!previous && previous.halves.includes('PM') && entry.halves.includes('AM');
      if (joins) {
        for (let day = addDay(previous.date); day < entry.date; day = addDay(day)) {
          if (!offDay(day) || occupied.has(key(entry.matricule, day))) { joins = false; break; }
        }
      }
      if (!joins) {
        period = {id:'leave:' + key(entry.matricule, entry.date, entry.type, entry.statut),
          matricule:entry.matricule, type:entry.type, statut:entry.statut,
          start:entry.date, end:entry.date, days:0, entries:[]};
        result.push(period);
      }
      period.end = entry.date;
      period.days += entry.days;
      period.entries.push(entry);
    }
  }
  return result.sort((a,b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
}
