import rateLimit from 'express-rate-limit';

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

// General API rate limiter (raised to support normal chat usage)
export const apiLimiter = rateLimit({
  windowMs: parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
  max: parsePositiveInt(process.env.RATE_LIMIT_MAX_REQUESTS, 600),
  message: { message: 'Too many requests from this IP, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Strict rate limiter for auth endpoints
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // 10 failed attempts per window
  message: { message: 'Too many authentication attempts, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
});

// Password reset rate limiter
export const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // 5 requests per hour
  message: { message: 'Too many password reset attempts, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Message sending rate limiter (HTTP)
export const messageLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 30, // 30 messages per minute
  message: { message: 'You are sending messages too quickly, please slow down' },
  standardHeaders: true,
  legacyHeaders: false,
  skipFailedRequests: true,
});

// Sliding-window rate limiter for Socket.io events (per user)
export const createSocketRateLimiter = ({ windowMs = 60 * 1000, max = 30 } = {}) => {
  const buckets = new Map(); // userId -> number[] timestamps

  return {
    allow(userId) {
      const key = String(userId);
      const now = Date.now();
      const cutoff = now - windowMs;
      const timestamps = (buckets.get(key) || []).filter((ts) => ts > cutoff);

      if (timestamps.length >= max) {
        buckets.set(key, timestamps);
        return false;
      }

      timestamps.push(now);
      buckets.set(key, timestamps);
      return true;
    },
    clear(userId) {
      buckets.delete(String(userId));
    },
  };
};
