import User from '../models/User.js';
import { uploadToCloudinary, deleteFromCloudinary } from '../config/cloudinary.js';
import { isCloudinaryConfigured } from '../config/env.js';
import { escapeRegex } from '../utils/regex.js';
import fs from 'fs/promises';

// Get current user
export const getCurrentUser = async (req, res) => {
  try {
    res.json({ user: req.user });
  } catch (error) {
    console.error('Get current user error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Get user by ID (never expose email or OAuth IDs for other users)
export const getUserById = async (req, res) => {
  try {
    const { id } = req.params;
    const isSelf = String(id) === String(req.userId);

    const projection = isSelf
      ? '-passwordHash -refreshTokens -resetPasswordToken -resetPasswordExpires -oauthProviders.providerId'
      : 'name username avatarUrl bio isOnline lastSeen createdAt';

    const user = await User.findById(id).select(projection);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json({ user });
  } catch (error) {
    console.error('Get user by ID error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Update user profile
export const updateProfile = async (req, res) => {
  try {
    const { name, username, bio } = req.body;
    const user = await User.findById(req.userId);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Check if username is taken by another user
    if (username && username !== user.username) {
      const existingUser = await User.findOne({ username: username.toLowerCase() });
      if (existingUser) {
        return res.status(400).json({ message: 'Username already taken' });
      }
      user.username = username.toLowerCase();
    }

    if (name) user.name = name;
    if (bio !== undefined) user.bio = bio;

    await user.save();

    res.json({
      message: 'Profile updated successfully',
      user: user.toJSON(),
    });
  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Upload avatar
export const uploadAvatar = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No file uploaded' });
    }

    if (!isCloudinaryConfigured()) {
      await fs.unlink(req.file.path).catch((err) =>
        console.error('Failed to delete local file:', err)
      );
      return res.status(503).json({
        message: 'Avatar uploads are disabled because Cloudinary is not configured',
      });
    }

    const user = await User.findById(req.userId);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Delete old avatar from Cloudinary if exists
    if (user.avatarUrl && user.avatarUrl.includes('cloudinary')) {
      const publicIdMatch = user.avatarUrl.match(/\/([^\/]+)\.[^.]+$/);
      if (publicIdMatch) {
        const publicId = `chatflow/avatars/${publicIdMatch[1]}`;
        await deleteFromCloudinary(publicId).catch(err => 
          console.error('Failed to delete old avatar:', err)
        );
      }
    }

    // Upload to Cloudinary
    const result = await uploadToCloudinary(req.file);

    // Update user avatar URL
    user.avatarUrl = result.url;
    await user.save();

    // Delete local file
    await fs.unlink(req.file.path).catch(err => 
      console.error('Failed to delete local file:', err)
    );

    res.json({
      message: 'Avatar uploaded successfully',
      avatarUrl: user.avatarUrl,
    });
  } catch (error) {
    console.error('Upload avatar error:', error);
    
    // Clean up local file on error
    if (req.file) {
      await fs.unlink(req.file.path).catch(err => 
        console.error('Failed to delete local file:', err)
      );
    }
    
    res.status(500).json({ message: 'Failed to upload avatar' });
  }
};

// Change password
export const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const user = await User.findById(req.userId);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Check if user has a password (OAuth users might not)
    if (!user.passwordHash) {
      return res.status(400).json({ 
        message: 'Cannot change password for OAuth accounts' 
      });
    }

    // Verify current password
    const isPasswordValid = await user.comparePassword(currentPassword);

    if (!isPasswordValid) {
      return res.status(400).json({ message: 'Current password is incorrect' });
    }

    // Update password
    user.passwordHash = newPassword;
    
    // Invalidate all refresh tokens for security
    user.refreshTokens = [];
    
    await user.save();

    res.json({ message: 'Password changed successfully' });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Rank candidate users for predictive search (exact > prefix > word prefix > substring > fuzzy subsequence)
const isSubsequence = (needle, haystack) => {
  let i = 0;
  let j = 0;
  while (i < needle.length && j < haystack.length) {
    if (needle[i] === haystack[j]) i += 1;
    j += 1;
  }
  return i === needle.length;
};

const scoreUserMatch = (user, rawQuery) => {
  const q = rawQuery.toLowerCase();
  const username = (user.username || '').toLowerCase();
  const name = (user.name || '').toLowerCase();

  if (username === q) return 0;
  if (username.startsWith(q)) return 1;
  if (name.startsWith(q)) return 2;
  if (name.split(/\s+/).some((word) => word.startsWith(q))) return 3;
  if (username.includes(q) || name.includes(q)) return 4;
  if (q.length >= 2 && (isSubsequence(q, username) || isSubsequence(q, name))) return 5;
  return 99;
};

// Search users (predictive search across username and name with relevance ranking)
export const searchUsers = async (req, res) => {
  try {
    const { q } = req.query;
    const currentUserId = req.userId;

    const cleaned = (q || '').trim().replace(/^@+/, '');
    if (cleaned.length === 0) {
      return res.json({ users: [] });
    }

    const safeQuery = escapeRegex(cleaned);
    const directMatches = await User.find(
      {
        _id: { $ne: currentUserId },
        $or: [
          { username: { $regex: safeQuery, $options: 'i' } },
          { name: { $regex: safeQuery, $options: 'i' } },
        ],
      },
      '_id name username avatarUrl isOnline'
    )
      .limit(50)
      .lean();

    let candidates = directMatches;

    // Add light fuzzy subsequence suggestions when direct matches are sparse
    if (directMatches.length < 10 && cleaned.length >= 2 && cleaned.length <= 20) {
      const existingIds = directMatches.map((u) => u._id);
      const escapedChars = cleaned.split('').map(escapeRegex).join('.*');
      const fuzzyMatches = await User.find(
        {
          _id: { $ne: currentUserId, $nin: existingIds },
          $or: [
            { username: { $regex: escapedChars, $options: 'i' } },
            { name: { $regex: escapedChars, $options: 'i' } },
          ],
        },
        '_id name username avatarUrl isOnline'
      )
        .limit(20)
        .lean();

      candidates = [...directMatches, ...fuzzyMatches];
    }

    const ranked = candidates
      .map((user) => ({ user, score: scoreUserMatch(user, cleaned) }))
      .filter((entry) => entry.score < 99)
      .sort((a, b) => {
        if (a.score !== b.score) return a.score - b.score;
        if (Boolean(a.user.isOnline) !== Boolean(b.user.isOnline)) {
          return a.user.isOnline ? -1 : 1;
        }
        return (a.user.username || '').localeCompare(b.user.username || '');
      })
      .slice(0, 10)
      .map((entry) => entry.user);

    res.json({ users: ranked });
  } catch (error) {
    console.error('Search users error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Get all users (for search/discovery)
export const getAllUsers = async (req, res) => {
  try {
    const users = await User.find(
      { _id: { $ne: req.userId } },
      '_id name username avatarUrl isOnline'
    )
      .sort({ isOnline: -1, username: 1 })
      .limit(50)
      .lean();

    res.json({ users });
  } catch (error) {
    console.error('Get all users error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// Get online users
export const getOnlineUsers = async (req, res) => {
  try {
    const users = await User.find(
      { isOnline: true, _id: { $ne: req.userId } },
      'name username avatarUrl bio'
    ).limit(50);

    res.json({ users });
  } catch (error) {
    console.error('Get online users error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};
