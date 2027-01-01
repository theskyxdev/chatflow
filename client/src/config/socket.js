import { io } from 'socket.io-client';
import { refreshAccessToken } from './api';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';

let socket = null;
let socketToken = null;
let hasConnectedOnce = false;
let isRefreshingForSocket = false;
let authFailureHandler = null;
const reconnectListeners = new Set();
const socketStateListeners = new Set();

const notifySocketState = () => {
  for (const listener of socketStateListeners) {
    listener(socket);
  }
};

export const setSocketAuthFailureHandler = (handler) => {
  authFailureHandler = handler;
};

export const onSocketReconnect = (listener) => {
  reconnectListeners.add(listener);
  return () => reconnectListeners.delete(listener);
};

export const subscribeSocket = (listener) => {
  socketStateListeners.add(listener);
  return () => socketStateListeners.delete(listener);
};

export const initializeSocket = (token) => {
  const effectiveToken = token || localStorage.getItem('accessToken');

  if (socket && socketToken === effectiveToken) {
    if (!socket.connected) {
      socket.connect();
    }
    return socket;
  }

  // Tear down existing socket if token/user changed
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }

  socketToken = effectiveToken;
  hasConnectedOnce = false;
  isRefreshingForSocket = false;

  socket = io(SOCKET_URL, {
    // Always pull the latest access token on every connect/reconnect attempt
    auth: (cb) => {
      cb({ token: localStorage.getItem('accessToken') || socketToken });
    },
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    reconnectionAttempts: 10,
  });

  socket.on('connect', () => {
    const isReconnect = hasConnectedOnce;
    hasConnectedOnce = true;
    socketToken = localStorage.getItem('accessToken') || socketToken;
    isRefreshingForSocket = false;

    if (isReconnect) {
      for (const listener of reconnectListeners) {
        listener();
      }
    }
  });

  socket.on('connect_error', async (error) => {
    const message = error?.message || '';
    console.error('Socket connection error:', message);

    if (message.includes('Authentication error') && !isRefreshingForSocket) {
      isRefreshingForSocket = true;
      try {
        const newToken = await refreshAccessToken();
        socketToken = newToken;
        if (socket && !socket.connected) {
          socket.connect();
        }
      } catch (refreshErr) {
        console.error('Socket token refresh failed:', refreshErr.message);
        disconnectSocket();
        authFailureHandler?.();
      } finally {
        isRefreshingForSocket = false;
      }
    }
  });

  notifySocketState();
  return socket;
};

export const getSocket = () => socket;

export const disconnectSocket = () => {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
  socketToken = null;
  hasConnectedOnce = false;
  isRefreshingForSocket = false;
  notifySocketState();
};

export default { initializeSocket, getSocket, disconnectSocket };
