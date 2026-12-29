const mongoose = require('mongoose');

const settingSchema = new mongoose.Schema({
  globalInterestRate: { type: Number, default: 5 }, // monthly % given to new loans
  autoClosingFrom: { type: String }, // YYYY-MM: first month closed automatically
  depositPlanApplied: { type: Boolean } // older deposits were laid out for the 2027 monthly amount
}, { timestamps: true });

module.exports = mongoose.model('Setting', settingSchema);
