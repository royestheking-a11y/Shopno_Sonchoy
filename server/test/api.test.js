// Runs the real API against a throwaway database, which is ERASED.
const uri = process.env.TEST_MONGODB_URI;
if (!uri || !/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri)) {
  throw new Error('Set TEST_MONGODB_URI to a local MongoDB replica set. Its database will be erased.');
}
process.env.JWT_SECRET = 'test-secret';
// Never send real emails or push messages from tests, even if server/.env has keys.
for (const name of ['EMAILJS_SERVICE_ID', 'EMAILJS_PUBLIC_KEY', 'EMAILJS_PRIVATE_KEY', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY']) {
  process.env[name] = '';
}

const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { server } = require('../index');
const [User, Loan, LoanRepayment, Deposit, Ledger, MasterWallet, Transaction, Notification] =
  ['User', 'Loan', 'LoanRepayment', 'Deposit', 'Ledger', 'MasterWallet', 'Transaction', 'Notification'].map(m => require(`../models/${m}`));

console.log = () => {};
console.error = () => {};

let base, admin, member, other;

const call = async (user, method, path, body) => {
  const headers = { 'Content-Type': 'application/json' };
  if (user) headers.Authorization = `Bearer ${jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET)}`;
  const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const cash = async () => (await MasterWallet.findOne())?.balance ?? 0;
const fresh = (user) => User.findById(user._id);
const newLoan = async (amount = 1000, rate = 5) => {
  const { body } = await call(member, 'POST', '/loans', { amount });
  const res = await call(admin, 'PUT', `/loans/${body._id}/status`, { status: 'approved', interestRate: rate });
  assert.equal(res.status, 200);
  await Loan.updateOne({ _id: body._id }, { approvalDate: new Date('2019-12-20') }); // so 2020 closings apply
  return res.body;
};
const joined = (user, date) => User.collection.updateOne({ _id: user._id }, { $set: { createdAt: new Date(date) } });

before(async () => {
  await mongoose.connect(uri);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
beforeEach(async () => {
  for (const model of Object.values(mongoose.models)) await model.deleteMany({});
  const make = (memberId, role) => User.create({ memberId, role, name: memberId, email: `${memberId}@example.com`, password: 'secret1' });
  [admin, member, other] = [await make('admin', 'admin'), await make('member', 'member'), await make('other', 'member')];
  // Deposits made today fill months from December 2026 on, whatever today's date is.
  await User.collection.updateMany({}, { $set: { createdAt: new Date('2026-12-01') } });
});
after(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  server.closeAllConnections();
  server.close();
});

// ---------- Security ----------

test('only an admin can create accounts', async () => {
  const account = { memberId: 'new', name: 'New', email: 'new@example.com', password: 'secret1', role: 'admin' };
  assert.equal((await call(null, 'POST', '/auth/register', account)).status, 401);
  assert.equal((await call(member, 'POST', '/auth/register', account)).status, 403);
  assert.equal((await call(admin, 'POST', '/auth/register', { ...account, role: 'member' })).status, 201);
});

test('login works and never returns or stores the plain password', async () => {
  await User.collection.updateOne({ _id: member._id }, { $set: { rawPassword: 'secret1' } });
  const res = await call(null, 'POST', '/auth/login', { email: 'member@example.com', password: 'secret1' });
  assert.equal(res.status, 200);
  assert.ok(res.body.token);
  assert.equal(res.body.user.name, 'member');
  const list = await call(admin, 'GET', '/users');
  for (const user of [res.body.user, ...list.body]) {
    for (const field of ['password', 'rawPassword', 'passkeys']) assert.ok(!(field in user), field);
  }
  await User.deleteRawPasswords();
  assert.equal(await User.collection.countDocuments({ rawPassword: { $exists: true } }), 0);
});

test('a member cannot change their role or balance, but can edit their profile', async () => {
  const res = await call(member, 'PUT', `/users/${member._id}`, { role: 'admin', balance: 9999, passkeys: [], phone: '017' });
  assert.equal(res.status, 200);
  const user = await fresh(member);
  assert.deepEqual([user.role, user.balance, user.phone], ['member', 0, '017']);
});

test("a member cannot see or edit another member's profile", async () => {
  assert.equal((await call(member, 'GET', `/users/${other._id}`)).status, 403);
  assert.equal((await call(member, 'PUT', `/users/${other._id}`, { phone: '1' })).status, 403);
  assert.equal((await call(member, 'GET', `/users/${member._id}`)).status, 200);
  assert.equal((await call(admin, 'GET', `/users/${member._id}`)).status, 200);
});

test('a member cannot approve their own loan or set its rate', async () => {
  const { body } = await call(member, 'POST', '/loans', { amount: 5000, status: 'approved', interestRate: 0, userId: other._id });
  assert.deepEqual([body.status, body.interestRate, body.userId], ['pending', 5, member._id.toString()]);
});

test("repayments must be positive and on the member's own loan", async () => {
  const loan = await newLoan();
  await User.updateOne({ _id: member._id }, { balance: 500 });
  for (const amount of [-100, 0, 'abc', null, { $gt: 0 }]) {
    assert.equal((await call(member, 'POST', `/loans/${loan._id}/repay`, { amount, method: 'Wallet Balance' })).status, 400);
  }
  assert.equal((await call(other, 'POST', `/loans/${loan._id}/repay`, { amount: 100, method: 'Wallet Balance' })).status, 403);
  assert.equal((await fresh(member)).balance, 500);
});

test('push and test-email routes are restricted', async () => {
  assert.equal((await call(null, 'POST', '/notifications/send', {})).status, 401);
  assert.equal((await call(member, 'POST', '/notifications/send', {})).status, 403);
  assert.equal((await call(null, 'POST', '/notifications/subscribe', {})).status, 401);
  assert.equal((await call(null, 'GET', '/test-email')).status, 401);
});

test('expenses must be positive and members cannot create them', async () => {
  assert.equal((await call(admin, 'POST', '/masterwallets/withdraw', { amount: -5, reason: 'x' })).status, 400);
  assert.equal((await call(member, 'POST', '/transactions', { amount: 5, method: 'x', type: 'admin_withdrawal' })).status, 400);
  assert.equal((await call(admin, 'POST', '/masterwallets/withdraw', { amount: 5, reason: 'x' })).body.balance, -5);
});

// ---------- Money ----------

test('approving a deposit twice at the same time only counts once', async () => {
  const { body } = await call(member, 'POST', '/deposits', { amount: 1000, method: 'bKash', reference: 'T1' });
  const approve = () => call(admin, 'PUT', `/deposits/${body[0]._id}/status`, { status: 'approved' });
  const results = await Promise.all([approve(), approve(), approve()]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400, 400]);
  assert.equal((await fresh(member)).balance, 1000);
  assert.equal(await cash(), 1000);
  assert.equal(await Ledger.countDocuments(), 1);
});

test('approving different deposits at the same time loses nothing', async () => {
  const { body } = await call(member, 'POST', '/deposits', { amount: 5000, method: 'bKash' });
  assert.deepEqual(body.map(d => d.amount), [1000, 2000, 2000]);
  await MasterWallet.create({ balance: 0 });
  const results = await Promise.all(body.map(d => call(admin, 'PUT', `/deposits/${d._id}/status`, { status: 'approved' })));
  assert.deepEqual(results.map(r => r.status), [200, 200, 200]);
  assert.equal((await fresh(member)).balance, 5000);
  assert.equal(await cash(), 5000);
});

test('if one step of an approval fails, nothing is saved', async (t) => {
  const { body } = await call(member, 'POST', '/deposits', { amount: 1000, method: 'bKash' });
  const save = t.mock.method(Ledger.prototype, 'save', async () => { throw new Error('ledger down'); });
  const url = `/deposits/${body[0]._id}/status`;
  assert.equal((await call(admin, 'PUT', url, { status: 'approved' })).status, 500);
  assert.equal((await Deposit.findById(body[0]._id)).status, 'pending');
  assert.equal((await fresh(member)).balance, 0);
  assert.equal(await cash(), 0);
  save.mock.restore();
  assert.equal((await call(admin, 'PUT', url, { status: 'approved' })).status, 200);
  assert.equal(await cash(), 1000);
});

test('two simultaneous requests create only one pending request', async () => {
  for (const path of ['/deposits', '/loans']) {
    const send = () => call(member, 'POST', path, { amount: 1000, method: 'bKash' });
    const results = await Promise.all([send(), send()]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 400], path);
  }
});

test('a rejected deposit does not use up its month', async () => {
  const first = (await call(member, 'POST', '/deposits', { amount: 5000, method: 'bKash' })).body;
  const decide = (d, status) => call(admin, 'PUT', `/deposits/${d._id}/status`, { status });
  await decide(first[0], 'approved');
  await decide(first[1], 'rejected');
  await decide(first[2], 'approved');
  const next = (await call(member, 'POST', '/deposits', { amount: 4000, method: 'bKash' })).body;
  assert.equal(next[0].forMonth, first[1].forMonth); // the rejected month is offered again
  assert.ok(next[1].forMonth > first[2].forMonth);
  assert.equal(new Set([first[0], first[2], ...next].map(d => d.forMonth)).size, 4);
});

test('admin direct deposit updates balance, cash and ledger', async () => {
  const res = await call(admin, 'POST', '/deposits/admin-bypass', { userId: member._id, amount: 2500, date: '2026-03-05' });
  assert.deepEqual(res.body.map(d => [d.forMonth, d.amount]), [['2026-03', 1000], ['2026-04', 1000], ['2026-05', 500]]);
  assert.equal((await fresh(member)).balance, 2500);
  assert.equal(await cash(), 2500);
});

test('loan and bKash repayment: no charge at the start, reference kept, loan closed', async () => {
  const loan = await newLoan(1000, 5);
  assert.equal((await fresh(member)).loanBalance, 1000);
  assert.equal(await cash(), -1000);

  const pay = async (amount) => {
    const res = await call(member, 'POST', `/loans/${loan._id}/repay`, { amount, method: 'bKash - T9', reference: 'T9' });
    assert.equal(res.body.reference, 'T9');
    return call(admin, 'PUT', `/loans/repayments/${res.body._id}/status`, { status: 'approved' });
  };
  await call(admin, 'POST', '/monthlyclosings', { month: 1, year: 2020 }); // adds 50
  assert.equal((await pay(300)).body.profitPaid, 50); // interest first
  assert.equal((await fresh(member)).loanBalance, 750);
  assert.equal((await call(member, 'POST', `/loans/${loan._id}/repay`, { amount: 751, method: 'bKash' })).status, 400);
  assert.equal((await pay(750)).body.profitPaid, 0);
  assert.equal((await fresh(member)).loanBalance, 0);
  assert.equal((await Loan.findById(loan._id)).status, 'repaid');
  assert.equal(await cash(), 50);
  assert.equal((await call(admin, 'GET', '/loans/system-profit')).body.totalProfit, 50);
});

test('an admin can approve a loan at 0% interest', async () => {
  await newLoan(1000, 0);
  assert.equal((await call(member, 'GET', `/users/${member._id}`)).body.loanBalance, 1000);
});

test('repaying from the wallet does not add cash to the master wallet', async () => {
  await call(admin, 'POST', '/deposits/admin-bypass', { userId: member._id, amount: 1000 });
  const loan = await newLoan(1000, 5);
  assert.equal(await cash(), 0);
  const res = await call(member, 'POST', `/loans/${loan._id}/repay`, { amount: 600, method: 'Wallet Balance' });
  assert.equal(res.body.status, 'approved');
  const user = await fresh(member);
  assert.deepEqual([user.balance, user.loanBalance, await cash()], [400, 400, 0]);
});

test('5% is added every month to what is owed, and penalties do not add cash', async () => {
  const loan = await newLoan(10000, 5);
  for (const user of [member, other]) await joined(user, '2019-06-01');
  const before = await cash();
  const close = (month) => call(admin, 'POST', '/monthlyclosings', { month, year: 2020 });
  const results = await Promise.all([close(1), close(1)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
  assert.equal(results.find(r => r.status === 200).body.profit, 600); // 500 + two 50 penalties

  // Opening the profile used to wipe the interest.
  assert.equal((await call(member, 'GET', `/users/${member._id}`)).body.loanBalance, 10500);
  assert.equal((await fresh(member)).balance, -50);
  assert.equal(await cash(), before);

  await close(2);
  const [shown] = (await call(member, 'GET', '/loans')).body;
  assert.deepEqual([shown.outstanding, shown.interestDue, shown.principalDue], [11025, 1025, 10000]);
  const { body } = await call(member, 'POST', `/loans/${loan._id}/repay`, { amount: 11025, method: 'bKash' });
  assert.equal((await call(admin, 'PUT', `/loans/repayments/${body._id}/status`, { status: 'approved' })).body.profitPaid, 1025);
  assert.equal((await Loan.findById(loan._id)).status, 'repaid');
});

test('loans approved under the older rule keep their single charge', async () => {
  const loan = await Loan.create({ userId: member._id, amount: 1000, interestRate: 5, status: 'approved' });
  await LoanRepayment.create({ loanId: loan._id, userId: member._id, amount: 300, method: 'old', status: 'approved' });
  await call(admin, 'POST', '/monthlyclosings', { month: 1, year: 2020 });
  const [shown] = (await call(member, 'GET', '/loans')).body;
  assert.deepEqual([shown.interestPaid, shown.interestDue, shown.outstanding], [50, 0, 750]);
});

test('new loans use the rate from settings', async () => {
  await call(admin, 'PUT', '/settings', { globalInterestRate: 3 });
  assert.equal((await call(member, 'POST', '/loans', { amount: 1000 })).body.interestRate, 3);
});

test('a withdrawal cannot take more than the member has', async () => {
  const request = async () => (await call(member, 'POST', '/transactions', { amount: 300, method: 'bKash', type: 'withdraw' })).body._id;
  const id = await request();
  assert.equal((await call(admin, 'PUT', `/transactions/${id}/status`, { status: 'approved' })).status, 400);
  assert.equal((await Transaction.findById(id)).status, 'pending');
  await User.updateOne({ _id: member._id }, { balance: 300 });
  assert.equal((await call(admin, 'PUT', `/transactions/${id}/status`, { status: 'approved' })).status, 200);
  assert.deepEqual([(await fresh(member)).balance, await cash()], [0, -300]);
});

test('approvals create private notifications', async () => {
  const { body } = await call(member, 'POST', '/deposits', { amount: 500, method: 'bKash' });
  await call(admin, 'PUT', `/deposits/${body[0]._id}/status`, { status: 'rejected' });
  assert.equal(await Notification.countDocuments({ forAdmin: true }), 1);
  assert.equal(await Notification.countDocuments({ userId: member._id }), 1);
});

// ---------- Deposit correction ----------

const addDeposit = (user, amount) => call(admin, 'POST', '/deposits/admin-bypass', { userId: user._id, amount });
const correct = (user, currentTotal, correctTotal, as = admin, reason = 'Wrong entry') =>
  call(as, 'POST', '/deposits/correct', { userId: user._id, currentTotal, correctTotal, reason });
const total = async (user) => (await Deposit.find({ userId: user._id, status: 'approved' })).reduce((s, d) => s + d.amount, 0);

test('two swapped entries can be corrected', async () => {
  await addDeposit(member, 17000);
  await addDeposit(other, 7000);
  assert.equal((await correct(member, 17000, 7000)).status, 200);
  assert.equal((await correct(other, 7000, 17000)).status, 200);

  assert.deepEqual([(await fresh(member)).balance, await total(member)], [7000, 7000]);
  assert.deepEqual([(await fresh(other)).balance, await total(other)], [17000, 17000]);
  assert.equal(await cash(), 24000);
  const months = (await Deposit.find({ userId: other._id, status: 'approved' })).map(d => d.forMonth);
  assert.equal(new Set(months).size, 9); // December at 1000, then eight months at 2000
  const log = await Ledger.find({ type: 'deposit_correction' });
  assert.equal(log.length, 2);
  assert.match(log[0].description, /from ৳17000 to ৳7000 by admin: Wrong entry/);

  // The next deposit continues after the 4 months that remain.
  const next = (await addDeposit(member, 1000)).body[0].forMonth;
  const kept = (await Deposit.find({ userId: member._id, status: 'approved' })).map(d => d.forMonth).sort();
  assert.equal(kept.length, 5);
  assert.equal(kept.at(-1), next);
});

test('a correction can cut part of a month, or go to zero', async () => {
  await addDeposit(member, 2000);
  await correct(member, 2000, 1400);
  assert.deepEqual([(await fresh(member)).balance, await total(member), await cash()], [1400, 1400, 1400]);
  await correct(member, 1400, 0);
  assert.deepEqual([(await fresh(member)).balance, await total(member), await cash()], [0, 0, 0]);
});

test('corrections are admin only, checked, and applied once', async () => {
  await addDeposit(member, 3000);
  assert.equal((await correct(member, 3000, 9000, member)).status, 403);
  assert.equal((await correct(member, 3000, 1000, admin, ' ')).status, 400);
  for (const bad of [-1, null, '', 'x']) assert.equal((await correct(member, 3000, bad)).status, 400);
  assert.equal((await correct(member, 2000, 1000)).status, 409);
  const results = await Promise.all([correct(member, 3000, 1000), correct(member, 3000, 1000)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.deepEqual([(await fresh(member)).balance, await cash()], [1000, 1000]);
});

test('a correction warns when a closing already counted the wrong entry', async () => {
  await addDeposit(member, 3000);
  await User.updateOne({ _id: member._id }, { advanceMonths: 2 });
  await call(admin, 'POST', '/monthlyclosings', { month: 1, year: 2020 });
  assert.equal((await correct(member, 3000, 1000)).body.advanceNeedsCheck, true);
});

// ---------- Automatic monthly closing ----------

const { runDueClosings } = require('../utils/monthlyClosing');
const Setting = require('../models/Setting');
const paid = (user, forMonth, date, extra = {}) =>
  Deposit.create({ userId: user._id, amount: 1000, method: 'bKash', forMonth, date: new Date(date), status: 'approved', ...extra });
const fines = async (user) => (await Ledger.find({ type: 'penalty', referenceId: user._id })).map(l => l.description.match(/\d{4}-\d{2}/)[0]).sort();

test('late members are fined automatically; on-time and advance payers are not', async () => {
  await Setting.create({ autoClosingFrom: '2020-01' });
  const late = await User.create({ memberId: 'late', name: 'late', email: 'late@example.com', password: 'secret1' });
  for (const user of [member, other, late]) await joined(user, '2019-06-01');

  // member pays January to April on 5 January
  for (const m of ['2020-01', '2020-02', '2020-03', '2020-04']) await paid(member, m, '2020-01-05');
  // other pays on the 10th at 11 pm Bangladesh time; February is sent in time but still waiting for an admin
  await paid(other, '2020-01', '2020-01-10T17:00:00Z');
  await paid(other, '2020-02', '2020-02-03', { status: 'pending' });
  // late pays January on the 11th (Bangladesh time) and never pays February
  await paid(late, '2020-01', '2020-01-10T18:30:00Z');

  await runDueClosings(null, new Date('2020-01-31T17:00:00Z')); // still January in Bangladesh
  assert.deepEqual(await fines(late), []);
  await runDueClosings(null, new Date('2020-01-31T18:30:00Z')); // 1 February
  assert.deepEqual(await fines(late), ['2020-01']);

  // The server was down for a while: February and March are caught up, and only once.
  await Promise.allSettled([1, 2].map(() => runDueClosings(null, new Date('2020-04-02'))));
  await runDueClosings(null, new Date('2020-04-02'));
  assert.deepEqual(await fines(late), ['2020-01', '2020-02', '2020-03']);
  assert.deepEqual(await fines(other), ['2020-03']);
  assert.deepEqual(await fines(member), []);
  assert.equal((await fresh(late)).balance, -150);
  assert.equal(await cash(), 0);
  assert.equal(await Notification.countDocuments({ userId: late._id }), 3);
});

test('switching it on never fines months from before, nor members who joined later', async () => {
  await joined(member, '2019-06-01');
  await joined(other, '2020-05-20');
  await runDueClosings(null, new Date('2020-05-15'));
  assert.equal(await Ledger.countDocuments(), 0);
  await runDueClosings(null, new Date('2020-06-02'));
  assert.deepEqual(await fines(member), ['2020-05']);
  assert.deepEqual(await fines(other), []);
});

test('a loan taken after the month ended gets no interest for that month', async () => {
  const loan = await newLoan(1000, 5);
  await Loan.updateOne({ _id: loan._id }, { approvalDate: new Date('2020-02-02') });
  await Setting.create({ autoClosingFrom: '2020-01' });
  await runDueClosings(null, new Date('2020-02-05'));
  assert.equal((await fresh(member)).loanBalance, 1000);
  await runDueClosings(null, new Date('2020-03-01'));
  assert.equal((await fresh(member)).loanBalance, 1050);
});

test('a month that has not ended cannot be closed, and a reset does not cause fines', async () => {
  const now = new Date();
  assert.equal((await call(admin, 'POST', '/monthlyclosings', { month: now.getMonth() + 1, year: now.getFullYear() })).status, 400);
  await Setting.create({ autoClosingFrom: '2020-01' });
  await joined(member, '2019-06-01');
  await call(admin, 'POST', '/settings/reset-transactions');
  await runDueClosings(null);
  assert.equal(await Ledger.countDocuments(), 0);
});

// ---------- 2,000 a month from January 2027 ----------

const { applyDepositPlan } = require('../utils/depositPlan');
const layout = async (user) => {
  const months = {};
  for (const d of await Deposit.find({ userId: user._id, status: { $in: ['approved', 'pending'] } }).sort({ forMonth: 1 })) {
    months[d.forMonth] = (months[d.forMonth] || 0) + d.amount;
  }
  return months;
};
const JAN_TO_JUL = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(m => [`2027-0${m}`, 2000]));

test('15,000 paid in December covers December and seven months of 2027', async () => {
  await joined(member, '2026-06-01');
  await paid(member, '2026-08', '2026-08-05'); // unpaid September to November are not filled
  await call(admin, 'POST', '/deposits/admin-bypass', { userId: member._id, amount: 15000, date: '2026-12-20' });
  assert.deepEqual(await layout(member), { '2026-08': 1000, '2026-12': 1000, ...JAN_TO_JUL });

  await joined(other, '2026-06-01');
  await runDueClosings(null, new Date('2026-12-29')); // switched on in December
  await runDueClosings(null, new Date('2027-09-02'));
  assert.deepEqual(await fines(member), ['2027-08']);
  assert.equal((await fines(other))[0], '2027-01'); // December 2026 is never fined
  assert.equal((await Ledger.findOne({ type: 'penalty' })).debitAmount, 50);
});

test('a half-paid month is topped up first, and is late until it is full', async () => {
  const pay = (amount, date) => call(admin, 'POST', '/deposits/admin-bypass', { userId: member._id, amount, date });
  await pay(10000, '2026-12-20'); // December, January to April, and half of May
  assert.equal((await layout(member))['2027-05'], 1000);
  await pay(3000, '2027-05-05');
  assert.deepEqual([(await layout(member))['2027-05'], (await layout(member))['2027-06']], [2000, 2000]);
  await pay(1000, '2027-07-05');
  await Setting.create({ autoClosingFrom: '2027-01' });
  await runDueClosings(null, new Date('2027-08-02'));
  assert.deepEqual(await fines(member), ['2027-07']);
});

test('deposits already split into 1,000 months are laid out again, once, without changing money', async () => {
  await joined(member, '2026-06-01');
  await joined(other, '2026-06-01');
  // Entered in December by the old version: 15,000 as 1,000 a month, starting at an unpaid October
  for (const m of ['2026-10', '2026-11', '2026-12']) await paid(member, m, '2026-12-20');
  for (let m = 1; m <= 12; m++) await paid(member, `2027-${String(m).padStart(2, '0')}`, '2026-12-20');
  await User.updateOne({ _id: member._id }, { balance: 15000, advanceMonths: 14 });
  // Older history stays; money paid ahead in November counts for later months. Odd amounts are split.
  await paid(other, '2026-11', '2026-11-05');
  await paid(other, '2026-12', '2026-11-05', { amount: 1000 });
  await paid(other, '2027-01', '2026-11-05', { amount: 1500 });
  await paid(other, '2027-02', '2026-12-06', { amount: 1500, status: 'pending' });
  await paid(other, '2027-03', '2026-12-06', { status: 'rejected' });

  await Promise.allSettled([applyDepositPlan(), applyDepositPlan()]);
  await applyDepositPlan();
  assert.deepEqual(await layout(member), { '2026-12': 1000, ...JAN_TO_JUL });
  assert.deepEqual(await layout(other), { '2026-11': 1000, '2026-12': 1000, '2027-01': 2000, '2027-02': 1000 });
  assert.equal(await Deposit.countDocuments({ userId: other._id, status: 'pending' }), 2);
  assert.deepEqual([(await fresh(member)).balance, (await fresh(member)).advanceMonths], [15000, 0]);
  assert.equal(await Ledger.countDocuments(), 0);
});

// ---------- Fingerprint ----------

test('turning on fingerprint login needs the password', async () => {
  const start = (user, password) => call(user, 'POST', '/webauthn/generate-registration-options', { password });
  assert.equal((await start(null, 'secret1')).status, 401);
  assert.equal((await start(member, 'wrong')).status, 400);
  const ok = await start(member, 'secret1');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.authenticatorSelection.userVerification, 'required');
});
