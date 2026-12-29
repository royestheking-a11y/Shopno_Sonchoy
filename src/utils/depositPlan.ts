// Keep in step with server/utils/depositPlan.js
export const PLAN_START = '2026-12';
export const monthlyAmount = (monthStr: string) => (monthStr >= '2027-01' ? 2000 : 1000);
