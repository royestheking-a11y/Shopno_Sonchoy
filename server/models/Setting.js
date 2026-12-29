const mongoose = require('mongoose');

const settingSchema = new mongoose.Schema({
  globalInterestRate: { type: Number, default: 5 }, // monthly % given to new loans
  autoClosingFrom: { type: String }, // YYYY-MM: first month closed automatically
  monthlyDepositAmount: { type: Number, default: 1000 }
}, { timestamps: true });

module.exports = mongoose.model('Setting', settingSchema);
