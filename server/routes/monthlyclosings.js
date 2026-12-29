const express = require('express');
const router = express.Router();
const MonthlyClosing = require('../models/MonthlyClosing');
const { verifyToken, verifyAdmin } = require('../middleware/auth');
const { HttpError, sendError } = require('../utils/db');
const { closeMonth, announce } = require('../utils/monthlyClosing');

router.get('/', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const closings = await MonthlyClosing.find().sort({ year: -1, month: -1 });
    res.json(closings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Months are closed automatically. This closes one finished month by hand.
router.post('/', verifyToken, verifyAdmin, async (req, res) => {
  try {
    const { month, year } = req.body;
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) {
      throw new HttpError(400, 'A valid month and year are required');
    }
    const result = await closeMonth(year, month, req.user.id);
    await announce(result, req.app.get('io'));
    res.json(result.closing);
  } catch (err) {
    sendError(res, err);
  }
});

module.exports = router;
