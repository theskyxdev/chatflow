import crypto from 'crypto';
import User from '../models/User.js';
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  generatePasswordResetToken,
  verifyPasswordResetToken,
} from '../utils/jwt.js';
import { sendPasswordResetEmail, sendWelcomeEmail } from '../utils/email.js';
import {
  isGoogleOAuthConfigured,
  isGitHubOAuthConfigured,
} from '../config/env.js';

// Short-lived one-time codes so OAuth tokens never appear in redirect URLs
const OAUTH_CODE_TTL_MS = 60 * 1000;
const oauthCodes = new Map();

const pruneExpiredOAuthCodes = () => {
  const now = Date.now();
  for (const [code, entry] of oauthCodes.entries()) {
    if (entry.expiresAt <= now) {
      oauthCodes.delete(code);
    }
  }
};

// Register new user
export const register = async (req, res) => {
  try {
    const { name, username, email, password } = req.body;

    // Check if user already exists
    const existingUser = await User.findOne({
      $or: [{ email: email.toLowerCase() }, { username: username.toLowerCase() }],
    });

    if (existingUser) {
      if (existingUser.email === email.toLowerCase()) {
        return res.status(400).json({ message: 'Email already registered' });
      }
      return res.status(400).json({ message: 'Username already taken' });
    }

    // Create user
    const user = await User.create({
      name,
      username: username.toLowerCase(),
      email: email.toLowerCase(),
      passwordHash: password,
    });

    // Generate tokens
    const accessToken = generateAccessToken(user._id);
    const refreshToken = generateRefreshToken(user._id);

    // Save refresh token (prunes expired tokens and caps count)
    user.addRefreshToken(refreshToken);
    await user.save();

    // Send welcome email (non-blocking)
    sendWelcomeEmail(user.email, user.name).catch(err => 
      console.error('Failed to send welcome email:', err)
    );

    res.status(201).json({
      message: 'Registration successful',
      user: user.toJSON(),
      accessToken,
      refreshToken,
    });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ message: 'Server error during registration' });
  }
};

// Login user
export const login = async (req, res) => {
  try {
    const { identifier, password } = req.body;

    // Find user by email or username
    const user = await User.findByEmailOrUsername(identifier);

    if (!user) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    // Check password
    const isPasswordValid = await user.comparePassword(password);

    if (!isPasswordValid) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    // Generate tokens
    const accessToken = generateAccessToken(user._id);
    const refreshToken = generateRefreshToken(user._id);

    // Save refresh token (prunes expired tokens and caps count)
    user.addRefreshToken(refreshToken);
    await user.save();

    res.json({
      message: 'Login successful',
      user: user.toJSON(),
      accessToken,
      refreshToken,
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Server error during login' });
  }
};

// Logout user
export const logout = async (req, res) => {
  try {
    const { refreshToken } = req.body;

    if (refreshToken) {
      // Remove refresh token from database
      await User.updateOne(
        { _id: req.userId },
        { $pull: { refreshTokens: { token: refreshToken } } }
      );
    }

    res.json({ message: 'Logout successful' });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({ message: 'Server error during logout' });
  }
};

// Refresh access token
export const refreshToken = async (req, res) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(401).json({ message: 'Refresh token required' });
    }

    // Verify refresh token
    const decoded = verifyRefreshToken(refreshToken);

    if (!decoded) {
      return res.status(401).json({ message: 'Invalid refresh token' });
    }

    // Check if token exists in database
    const user = await User.findOne({
      _id: decoded.userId,
      'refreshTokens.token': refreshToken,
    });

    if (!user) {
      return res.status(401).json({ message: 'Invalid refresh token' });
    }

    // Prune expired refresh tokens in code (no TTL index on User)
    const tokensChanged = user.pruneRefreshTokens();
    if (tokensChanged) {
      await user.save();
    }

    const tokenStillValid = user.refreshTokens.some((entry) => entry.token === refreshToken);
    if (!tokenStillValid) {
      return res.status(401).json({ message: 'Invalid refresh token' });
    }

    // Generate new access token
    const accessToken = generateAccessToken(user._id);

    res.json({
      accessToken,
    });
  } catch (error) {
    console.error('Refresh token error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Forgot password
export const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    const user = await User.findOne({ email: email.toLowerCase() });

    // Don't reveal if user exists
    if (!user) {
      return res.json({
        message: 'If an account exists with this email, a password reset link has been sent',
      });
    }

    // Generate reset token
    const resetToken = generatePasswordResetToken(user._id);

    // Save token to database
    user.resetPasswordToken = resetToken;
    user.resetPasswordExpires = Date.now() + 3600000; // 1 hour
    await user.save();

    // Send reset email
    await sendPasswordResetEmail(user.email, resetToken, user.name);

    res.json({
      message: 'If an account exists with this email, a password reset link has been sent',
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({ message: 'Failed to process password reset request' });
  }
};

// Reset password
export const resetPassword = async (req, res) => {
  try {
    const { token } = req.params;
    const { password } = req.body;

    // Verify token
    const decoded = verifyPasswordResetToken(token);

    if (!decoded) {
      return res.status(400).json({ message: 'Invalid or expired reset token' });
    }

    // Find user
    const user = await User.findOne({
      _id: decoded.userId,
      resetPasswordToken: token,
      resetPasswordExpires: { $gt: Date.now() },
    });

    if (!user) {
      return res.status(400).json({ message: 'Invalid or expired reset token' });
    }

    // Update password
    user.passwordHash = password;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpires = undefined;
    
    // Invalidate all refresh tokens for security
    user.refreshTokens = [];
    
    await user.save();

    res.json({ message: 'Password reset successful' });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ message: 'Failed to reset password' });
  }
};

// OAuth success callback — redirects with a short-lived one-time code (never tokens)
export const oauthSuccess = async (req, res) => {
  try {
    const user = req.user;

    // Generate tokens
    const accessToken = generateAccessToken(user._id);
    const refreshToken = generateRefreshToken(user._id);

    // Save refresh token (prunes expired tokens and caps count)
    user.addRefreshToken(refreshToken);
    await user.save();

    pruneExpiredOAuthCodes();
    const code = crypto.randomBytes(32).toString('hex');
    oauthCodes.set(code, {
      accessToken,
      refreshToken,
      user: user.toJSON(),
      expiresAt: Date.now() + OAUTH_CODE_TTL_MS,
    });

    // Redirect to client with one-time exchange code
    const clientUrl = process.env.CLIENT_URL.replace(/\/+$/, '');
    res.redirect(`${clientUrl}/auth/callback?code=${encodeURIComponent(code)}`);
  } catch (error) {
    console.error('OAuth success error:', error);
    const clientUrl = (process.env.CLIENT_URL || '').replace(/\/+$/, '');
    res.redirect(`${clientUrl}/login?error=oauth_failed`);
  }
};

// Exchange a one-time OAuth code for tokens & user
export const exchangeOAuthCode = (req, res) => {
  pruneExpiredOAuthCodes();
  const { code } = req.body || {};

  if (!code || typeof code !== 'string') {
    return res.status(400).json({ message: 'OAuth code is required' });
  }

  const entry = oauthCodes.get(code);
  if (!entry || entry.expiresAt <= Date.now()) {
    oauthCodes.delete(code);
    return res.status(400).json({ message: 'Invalid or expired OAuth code' });
  }

  // Consume code immediately so it cannot be replayed
  oauthCodes.delete(code);

  res.json({
    accessToken: entry.accessToken,
    refreshToken: entry.refreshToken,
    user: entry.user,
  });
};

// Return which OAuth providers are configured on the server
export const getAuthProviders = (req, res) => {
  res.json({
    google: isGoogleOAuthConfigured(),
    github: isGitHubOAuthConfigured(),
  });
};

// OAuth failure callback
export const oauthFailure = (req, res) => {
  const clientUrl = (process.env.CLIENT_URL || '').replace(/\/+$/, '');
  res.redirect(`${clientUrl}/login?error=oauth_failed`);
};
