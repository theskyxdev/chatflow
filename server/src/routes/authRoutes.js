import express from 'express';
import passport from '../config/passport.js';
import {
  register,
  login,
  logout,
  refreshToken,
  forgotPassword,
  resetPassword,
  oauthSuccess,
  oauthFailure,
  exchangeOAuthCode,
  getAuthProviders,
} from '../controllers/authController.js';
import {
  registerValidator,
  loginValidator,
  forgotPasswordValidator,
  resetPasswordValidator,
} from '../middleware/validators.js';
import { authenticate } from '../middleware/auth.js';
import { authLimiter, passwordResetLimiter } from '../middleware/rateLimiter.js';
import {
  isGoogleOAuthConfigured,
  isGitHubOAuthConfigured,
} from '../config/env.js';

const router = express.Router();

const requireOAuthProvider = (providerName, isConfigured) => (req, res, next) => {
  if (!isConfigured()) {
    return res.status(503).json({
      message: `${providerName} OAuth is not configured on the server`,
    });
  }
  next();
};

// Regular auth routes
router.post('/register', authLimiter, registerValidator, register);
router.post('/login', authLimiter, loginValidator, login);
router.post('/logout', authenticate, logout);
router.post('/refresh', refreshToken);
router.post('/forgot-password', passwordResetLimiter, forgotPasswordValidator, forgotPassword);
router.post('/reset-password/:token', resetPasswordValidator, resetPassword);

// OAuth discovery and one-time code exchange
router.get('/providers', getAuthProviders);
router.post('/oauth/exchange', authLimiter, exchangeOAuthCode);

// Google OAuth routes (guarded when unconfigured)
router.get(
  '/google',
  requireOAuthProvider('Google', isGoogleOAuthConfigured),
  passport.authenticate('google', { scope: ['profile', 'email'] })
);

router.get(
  '/google/callback',
  requireOAuthProvider('Google', isGoogleOAuthConfigured),
  passport.authenticate('google', {
    failureRedirect: '/api/auth/oauth/failure',
    session: false,
  }),
  oauthSuccess
);

// GitHub OAuth routes (guarded when unconfigured)
router.get(
  '/github',
  requireOAuthProvider('GitHub', isGitHubOAuthConfigured),
  passport.authenticate('github', { scope: ['user:email'] })
);

router.get(
  '/github/callback',
  requireOAuthProvider('GitHub', isGitHubOAuthConfigured),
  passport.authenticate('github', {
    failureRedirect: '/api/auth/oauth/failure',
    session: false,
  }),
  oauthSuccess
);

// OAuth failure route
router.get('/oauth/failure', oauthFailure);

export default router;
