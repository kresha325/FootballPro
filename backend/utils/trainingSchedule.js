const DAYS = new Set([1,2,3,4,5,6,7]);
const GROUPS = /^(U(?:7|9|11|13|15|17|19|21|23)|SENIOR)$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
function normalizeTrainingSchedule(rows) {
  if (!Array.isArray(rows) || rows.length > 100) throw new Error('Invalid schedule');
  return rows.map(row => {
    if (!row || typeof row !== 'object') throw new Error('Invalid entry');
    const category = String(row.category || '').toUpperCase();
    const subgroup = String(row.subgroup || '').toUpperCase();
    const days = Array.isArray(row.days) ? [...new Set(row.days)] : [];
    const start = row.start, end = row.end;
    if (!GROUPS.test(category) || !/^[A-Z]?$/.test(subgroup) || !days.length || !days.every(d => DAYS.has(d)) || typeof start !== 'string' || typeof end !== 'string' || !TIME.test(start) || !TIME.test(end) || start >= end) throw new Error('Invalid training entry');
    return {category, subgroup, days: days.sort((a,b)=>a-b), start, end, location: String(row.location || '').trim().slice(0,200), coachId: Number.isSafeInteger(row.coachId) && row.coachId > 0 ? row.coachId : null, isPublic: row.isPublic === true};
  });
}
function publicTrainingSchedule(rows) {
  return normalizeTrainingSchedule(rows).filter(row => row.isPublic).map(({category, subgroup, days, start, end}) => ({category, subgroup, days, start, end}));
}
module.exports = {normalizeTrainingSchedule, publicTrainingSchedule};
