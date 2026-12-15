/**
 * RapidRescue WebSocket Service Implementation
 *
 * Provides real-time bidirectional communication with FastAPI /ws/patient endpoint.
 * Dispatches driver assignment, location telemetry, and emergency status transitions.
 */

import { Config } from '@/config/env';
import {
  WebSocketEventType,
  WebSocketMessage,
} from '@/types/socket.types';

export type SocketListener<T = unknown> = (message: WebSocketMessage<T>) => void;

export interface IWebSocketService {
  connect(emergencyId: string, token?: string): void;
  disconnect(): void;
  isConnected(): boolean;
  subscribe<T = unknown>(event: WebSocketEventType, listener: SocketListener<T>): () => void;
  sendMessage<T = unknown>(event: WebSocketEventType, payload: T): void;
}

export class WebSocketService implements IWebSocketService {
  private socket: WebSocket | null = null;
  private connected: boolean = false;
  private listeners: Map<WebSocketEventType, Set<SocketListener<any>>> = new Map();
  private emergencyId: string | null = null;
  private token: string | null = null;
  private reconnectAttempts: number = 0;
  private maxReconnectAttempts: number = 6;
  private reconnectTimer: any = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private shouldReconnect: boolean = true;
  private baseReconnectDelayMs: number = 1000;
  private maxReconnectDelayMs: number = 15000;

  connect(emergencyId: string, token?: string): void {
    if (!emergencyId) return;

    // If already connected to this emergencyId, keep existing connection
    if (
      this.socket &&
      this.emergencyId === emergencyId &&
      (this.socket.readyState === WebSocket.OPEN ||
        this.socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    this.disconnect();

    this.emergencyId = emergencyId;
    this.token = token || null;
    this.shouldReconnect = true;
    this.reconnectAttempts = 0;

    this.initSocket();
  }

  private initSocket(): void {
    if (!this.emergencyId) return;

    try {
      const cleanBase = Config.wsBaseUrl.replace(/\/+$/, '');
      const url = `${cleanBase}/patient?emergency_id=${encodeURIComponent(this.emergencyId)}${
        this.token ? `&token=${encodeURIComponent(this.token)}` : ''
      }`;

      this.socket = new WebSocket(url);

      this.socket.onopen = () => {
        this.connected = true;
        this.reconnectAttempts = 0;
        this.startHeartbeat();
        this.notifyListeners('CONNECTION_ACK', {
          emergencyId: this.emergencyId,
          status: 'CONNECTED',
        });
      };

      this.socket.onmessage = (event) => {
        try {
          const raw = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
          if (!raw || typeof raw !== 'object') return;

          const eventType = (raw.type || raw.event) as WebSocketEventType;
          const payload = raw.data ?? raw.payload ?? raw;

          if (eventType) {
            this.notifyListeners(eventType, payload);
          }
        } catch (err) {
          console.warn('[WebSocket] Error parsing incoming message:', err);
        }
      };

      this.socket.onerror = (err) => {
        console.warn('[WebSocket] Connection error:', err);
      };

      this.socket.onclose = (event) => {
        this.connected = false;
        this.stopHeartbeat();
        this.socket = null;

        // Code 1008 is policy violation (e.g. invalid token), don't loop reconnect
        if (event.code === 1008 || event.code === 4001 || event.code === 4003) {
          this.shouldReconnect = false;
          return;
        }

        if (this.shouldReconnect) {
          this.scheduleReconnect();
        }
      };
    } catch (err) {
      console.warn('[WebSocket] Init failed:', err);
      if (this.shouldReconnect) {
        this.scheduleReconnect();
      }
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();

    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.warn('[WebSocket] Max reconnect attempts reached.');
      return;
    }

    const baseDelay = Math.min(
      this.baseReconnectDelayMs * Math.pow(1.5, this.reconnectAttempts),
      this.maxReconnectDelayMs
    );
    const delay = Math.round(baseDelay * (0.75 + Math.random() * 0.5));
    this.reconnectAttempts += 1;

    this.reconnectTimer = setTimeout(() => {
      if (this.shouldReconnect) {
        this.initSocket();
      }
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        try {
          this.socket.send('PING');
        } catch {
          // Safe send
        }
      }
    }, 25000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private notifyListeners(event: WebSocketEventType, payload: unknown): void {
    const timestamp = new Date().toISOString();
    const message: WebSocketMessage<unknown> = {
      event,
      emergencyId: this.emergencyId || '',
      payload,
      timestamp,
    };

    // Notify specific event listeners
    const specificSet = this.listeners.get(event);
    if (specificSet) {
      specificSet.forEach((listener) => {
        try {
          listener(message);
        } catch (err) {
          console.error(`[WebSocket] Listener error on event "${event}":`, err);
        }
      });
    }

    // Notify wildcard '*' listeners
    const wildcardSet = this.listeners.get('*');
    if (wildcardSet) {
      wildcardSet.forEach((listener) => {
        try {
          listener(message);
        } catch (err) {
          console.error(`[WebSocket] Wildcard listener error on event "${event}":`, err);
        }
      });
    }
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.clearReconnectTimer();
    this.stopHeartbeat();

    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // Safe close
      }
      this.socket = null;
    }
    this.connected = false;
    this.emergencyId = null;
    this.token = null;
  }

  isConnected(): boolean {
    return this.connected && this.socket !== null && this.socket.readyState === WebSocket.OPEN;
  }

  subscribe<T = unknown>(
    event: WebSocketEventType,
    listener: SocketListener<T>
  ): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(listener as SocketListener<any>);

    return () => {
      const set = this.listeners.get(event);
      if (set) {
        set.delete(listener as SocketListener<any>);
        if (set.size === 0) {
          this.listeners.delete(event);
        }
      }
    };
  }

  sendMessage<T = unknown>(event: WebSocketEventType, payload: T): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      const message = JSON.stringify({
        type: event,
        event,
        data: payload,
      });
      this.socket.send(message);
    }
  }
}

export const webSocketService: IWebSocketService = new WebSocketService();
export default webSocketService;
