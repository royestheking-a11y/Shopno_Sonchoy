const mongoose = require('mongoose');

const monthlyClosingSchema = new mongoose.Schema({
  month: { type: Number, required: true },
  year: { type: Number, required: true },
  totalDeposits: { type: Number, default: 0 },
  totalLoans: { type: Number, default: 0 },
  penaltiesApplied: { type: Number, default: 0 },
  penaltyTotal: { type: Number, default: 0 },
  interestTotal: { type: Number, default: 0 },
  profit: { type: Number, default: 0 },
  executedAt: { type: Date, default: Date.now },
  // empty when the system closed the month by itself
  executedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
});

// A month can only be closed once, even if two servers try together.
monthlyClosingSchema.index({ year: 1, month: 1 }, { unique: true });

module.exports = mongoose.model('MonthlyClosing', monthlyClosingSchema);
