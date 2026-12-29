const express = require('express');
const router = express.Router();
const webpush = require('web-push');
const Subscription = require('../models/Subscription');
const { verifyToken, verifyAdmin } = require('../middleware/auth');

// Push needs a VAPID key pair (run `node generate-keys.js`). Without one it is switched off.
const publicVapidKey = process.env.VAPID_PUBLIC_KEY;
const privateVapidKey = process.env.VAPID_PRIVATE_KEY;
const pushEnabled = Boolean(publicVapidKey && privateVapidKey);

if (pushEnabled) {
  webpush.setVapidDetails('mailto:admin@shopnosonchoy.com', publicVapidKey, privateVapidKey);
} else {
  console.warn('Push notifications are off: VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not set.');
}

const requirePush = (req, res, next) => {
  if (!pushEnabled) return res.status(503).json({ error: 'Push notifications are not configured.' });
  next();
};

// Get Public Key (used by frontend to subscribe)
router.get('/vapidPublicKey', requirePush, (req, res) => {
  res.json({ publicKey: publicVapidKey });
});

// Subscribe Route
router.post('/subscribe', verifyToken, async (req, res) => {
  try {
    const { subscription } = req.body;
    const userId = req.user.id;

    if (typeof subscription?.endpoint !== 'string') {
      return res.status(400).json({ error: 'A valid subscription object is required.' });
    }

    // Save or update subscription
    await Subscription.findOneAndUpdate(
      { userId, 'subscription.endpoint': subscription.endpoint },
      { userId, subscription },
      { upsert: true, new: true }
    );

    res.status(201).json({ message: 'Subscription saved successfully.' });
  } catch (error) {
    console.error('Subscription Error:', error);
    res.status(500).json({ error: 'Failed to save subscription.' });
  }
});

// Send Notification Route (admin only)
router.post('/send', verifyToken, verifyAdmin, requirePush, async (req, res) => {
  try {
    const { title, body, userId } = req.body;
    
    let query = {};
    // If userId provided, send only to them, otherwise broadcast to all
    if (userId && userId !== 'all') {
      query.userId = userId;
    }

    const subscriptions = await Subscription.find(query);

    const payload = JSON.stringify({
      title: title || 'New Notification',
      body: body || 'You have a new message.',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png'
    });

    const sendPromises = subscriptions.map(sub => {
      return webpush.sendNotification(sub.subscription, payload)
        .catch(err => {
          console.error('Error sending push to endpoint:', sub.subscription.endpoint, err);
          // If the endpoint is gone/unsubscribed, remove it from DB
          if (err.statusCode === 404 || err.statusCode === 410) {
            return Subscription.deleteOne({ _id: sub._id });
          }
        });
    });

    await Promise.all(sendPromises);

    res.status(200).json({ message: `Notifications sent to ${subscriptions.length} devices.` });
  } catch (error) {
    console.error('Send Notification Error:', error);
    res.status(500).json({ error: 'Failed to send notifications.' });
  }
});

module.exports = router;
