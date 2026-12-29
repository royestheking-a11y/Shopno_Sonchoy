const Deposit = require('../models/Deposit');
const Setting = require('../models/Setting');
const { inTransaction, round2 } = require('./db');
const { lockUser } = require('./money');

// Months follow Bangladesh time (UTC+6, no daylight saving), wherever the server runs.
const BD_OFFSET = 6 * 60 * 60 * 1000;
const bdTime = (year, month, day) => new Date(Date.UTC(year, month - 1, day) - BD_OFFSET);
const currentMonthStr = (now = new Date()) => new Date(new Date(now).getTime() + BD_OFFSET).toISOString().slice(0, 7);

// Money received from December 2026 on pays for December 2026 first, never for an older month.
const PLAN_START = '2026-12';
const PLAN_START_DATE = bdTime(2026, 12, 1);

// The monthly deposit is ৳1,000 up to December 2026 and ৳2,000 from January 2027.
// Keep in step with src/utils/depositPlan.ts
const monthlyAmount = (monthStr) => (monthStr >= '2027-01' ? 2000 : 1000);

const nextMonthStr = (monthStr) => {
  const [year, month] = monthStr.split('-').map(Number);
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
};

// Spread an amount over months from `month` on, filling each one up to its monthly deposit.
// `paid` maps month -> amount already there, and is updated.
const fillMonths = (amount, month, paid) => {
  const parts = [];
  for (let remaining = amount; remaining > 0; month = nextMonthStr(month)) {
    const part = Math.min(remaining, round2(monthlyAmount(month) - (paid.get(month) || 0)));
    if (part <= 0) continue;
    parts.push({ forMonth: month, amount: part });
    paid.set(month, round2((paid.get(month) || 0) + part));
    remaining = round2(remaining - part);
  }
  return parts;
};

// Split a new deposit into months, filling the member's unpaid months in order.
// A rejected or corrected deposit leaves its month unpaid.
const splitIntoMonths = async (userId, amount, firstMonth, session, date = new Date()) => {
  const previous = await Deposit.find({ userId, forMonth: { $exists: true, $ne: null } }).sort({ forMonth: 1 }).session(session);
  const paid = new Map();
  for (const d of previous) {
    if (['pending', 'approved'].includes(d.status)) paid.set(d.forMonth, round2((paid.get(d.forMonth) || 0) + d.amount));
  }
  let start = previous[0]?.forMonth || firstMonth;
  if (date >= PLAN_START_DATE && start < PLAN_START) start = PLAN_START;
  return fillMonths(amount, start, paid);
};

/**
 * Runs once. Deposits entered before this plan were split into ৳1,000 months. Lay out again,
 * from December 2026, all money received since then and all money paid ahead for later months.
 * Amounts per member, balances and cash do not change; only the month each part is for.
 */
const applyDepositPlan = async () => {
  if (await Setting.exists({ depositPlanApplied: true })) return;
  const moved = await inTransaction(async (session) => {
    const setting = await Setting.findOne().session(session) || new Setting();
    if (setting.depositPlanApplied) return 0;

    const live = { status: { $in: ['pending', 'approved'] } };
    const deposits = await Deposit.find({
      ...live,
      $or: [{ date: { $gte: PLAN_START_DATE } }, { forMonth: { $gte: PLAN_START } }]
    }).sort({ date: 1, forMonth: 1, _id: 1 }).session(session);

    const byUser = new Map();
    for (const d of deposits) {
      const id = d.userId.toString();
      byUser.set(id, [...(byUser.get(id) || []), d]);
    }

    for (const [userId, own] of byUser) {
      const user = await lockUser(userId, session).catch(err => { if (err.status === 404) return null; throw err; });
      if (!user) continue; // deposits of a deleted member
      // Someone who joined later starts in the month they joined, or paid first.
      const joined = currentMonthStr(user.createdAt || PLAN_START_DATE);
      const firstPaid = currentMonthStr(own[0].date);
      let start = joined < firstPaid ? joined : firstPaid;
      if (start < PLAN_START) start = PLAN_START;

      const paid = new Map();
      for (const deposit of own) {
        const [first, ...rest] = fillMonths(deposit.amount, start, paid);
        if (!first) continue;
        const { _id, __v, ...copy } = deposit.toObject();
        deposit.set(first);
        await deposit.save({ session });
        if (rest.length) await Deposit.insertMany(rest.map(part => ({ ...copy, ...part })), { session });
      }

      // Older closings also counted advance months from the same deposits. Drop them so no money
      // counts twice, unless an old deposit does not say which month it is for.
      if (user.advanceMonths > 0 && !await Deposit.exists({ userId, ...live, forMonth: null }).session(session)) {
        user.advanceMonths = 0;
        await user.save({ session });
      }
    }

    setting.depositPlanApplied = true;
    await setting.save({ session });
    return byUser.size;
  });
  if (moved) console.log(`Deposits of ${moved} members were laid out again from ${PLAN_START}`);
};

module.exports = { bdTime, currentMonthStr, monthlyAmount, splitIntoMonths, applyDepositPlan };
