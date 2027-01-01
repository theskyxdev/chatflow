import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

// Auth endpoints whose 401s represent invalid credentials/tokens rather than an expired session
const AUTH_ENDPOINTS_EXCLUDED_FROM_REFRESH = [
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/logout',
  '/auth/oauth/exchange',
];

const isExcludedAuthRequest = (url = '') => {
  return AUTH_ENDPOINTS_EXCLUDED_FROM_REFRESH.some((path) => url.includes(path));
};

// Create axios instance
const api = axios.create({
  baseURL: `${API_URL}/api`,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Single-flight refresh promise shared by concurrent callers (axios & socket)
let refreshPromise = null;
let onTokenRefreshed = null;
let onAuthFailure = null;

export const setTokenRefreshListener = (callback) => {
  onTokenRefreshed = callback;
};

export const setAuthFailureListener = (callback) => {
  onAuthFailure = callback;
};

export const refreshAccessToken = () => {
  if (refreshPromise) return refreshPromise;

  const refreshToken = localStorage.getItem('refreshToken');
  if (!refreshToken) {
    return Promise.reject(new Error('No refresh token'));
  }

  refreshPromise = axios
    .post(`${API_URL}/api/auth/refresh`, { refreshToken })
    .then(({ data }) => {
      if (!data?.accessToken) {
        throw new Error('No access token returned');
      }
      localStorage.setItem('accessToken', data.accessToken);
      onTokenRefreshed?.(data.accessToken);
      return data.accessToken;
    })
    .finally(() => {
      refreshPromise = null;
    });

  return refreshPromise;
};

// Request interceptor - add auth token
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('accessToken');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor - handle token refresh only for protected endpoints
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    if (
      !originalRequest ||
      error.response?.status !== 401 ||
      originalRequest._retry ||
      isExcludedAuthRequest(originalRequest.url)
    ) {
      return Promise.reject(error);
    }

    originalRequest._retry = true;

    try {
      const newAccessToken = await refreshAccessToken();

      // Retry original request with new token
      originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
      return api(originalRequest);
    } catch (refreshError) {
      // Refresh failed - clear tokens and let React Router redirect cleanly
      localStorage.removeItem('accessToken');
      localStorage.removeItem('refreshToken');
      if (onAuthFailure) {
        onAuthFailure();
      }
      return Promise.reject(refreshError);
    }
  }
);

export { API_URL, isExcludedAuthRequest };
export default api;
